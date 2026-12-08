import test from 'node:test'
import assert from 'node:assert/strict'
import { listTasks, updateTask } from './tasks.mjs'
const meta = async () => ({ pipelines: ['10','11'].map((id,i)=>({id,name:i?'Customer Service':'New Leads',fields:[{api_name:'Lead_Classification',data_type:'picklist',pick_list_values:[{actual_value:'-None-'},{actual_value:'Completed Purchase'},{actual_value:'Cancelled'}]}]})) })
const users = async () => [{id:'50',name:'Agent',email:'agent@example.com'},{id:'51',name:'Other',email:'other@example.com'}]
const raw = {id:'20',Layout:{id:'10'},Contact_Name:{id:'30',name:'Client'},Owner:{id:'50',name:'Agent'},Deal_Name:'Sellers - Client',Evaluation_date_and_hour:'2026-12-08T09:00:00-05:00',Modified_Time:'version1',Lead_Classification:null}
test('evaluation day mixes pipelines, handles Layout, contacts, pagination and excludes next midnight', async()=>{
 const request=async path=>{
  if(path.startsWith('Contacts?')) return {data:[{id:'30',Full_Name:'Client',Email:'client@example.com'}]}
  const q=new URLSearchParams(path.split('?')[1]); assert.match(q.get('criteria'),/2026-12-08T05:00:00/)
  return q.get('page')==='1'?{data:[raw,{...raw,id:'21',Layout:{id:'11'}}],info:{more_records:true}}:{data:[{...raw,id:'22',Evaluation_date_and_hour:'2026-12-09T00:00:00-05:00'}]}
 }
 const r=await listTasks('2026-12-08','',{email:'william@dharma.com'},request,meta,users)
 assert.equal(r.deals.length,2);assert.deepEqual(r.deals.map(d=>d.pipeline),['New Leads','Customer Service']);assert.equal(r.deals[0].email,'client@example.com');assert.equal(r.deals[0].classification,'');assert.equal(r.deals[0].options.length,2)
})
test('defaults to signed-in agent and validates date and selected owner',async()=>{
 const request=async path=>path.startsWith('Contacts?')?{data:[]}:{data:[raw,{...raw,id:'21',Owner:{id:'51'}}]}
 const r=await listTasks('2026-12-08',null,{email:'AGENT@example.com'},request,meta,users)
 assert.equal(r.ownerId,'50');assert.equal(r.deals.length,1)
 await assert.rejects(listTasks('2026-02-30','',{email:'william@dharma.com'},request,meta,users),/valid evaluation/)
 await assert.rejects(listTasks('2026-12-08','999',{email:'william@dharma.com'},request,meta,users),/active Bigin/)
})
test('classification writes only selected field and supports clearing with verified readback',async()=>{
 for(const value of ['Completed Purchase','']) {
  let written
  const request=async (path,method,body)=>{
   if(method==='PUT'){written=body;return {data:[{code:'SUCCESS'}]}}
   return {data:[written?{...raw,Lead_Classification:value||null,Modified_Time:'version2'}:raw]}
  }
  const r=await updateTask({id:'20',version:'version1',classification:value,Stage:'PAID'},request,meta,{email:'admin@dharma.com'},users)
  assert.deepEqual(written,{data:[{id:'20',Lead_Classification:value||null}],trigger:[]});assert.equal(r.classification,value);assert.equal(r.version,'version2')
 }
})
test('rejects stale versions, invalid options, unsupported pipelines and readback mismatch',async()=>{
 let writes=0
 const request=async(path,method)=>{if(method==='PUT'){writes++;return {data:[{code:'SUCCESS'}]}}return {data:[raw]}}
 await assert.rejects(updateTask({id:'20',version:'old',classification:''},request,meta,{email:'admin@dharma.com'},users),/changed/)
 await assert.rejects(updateTask({id:'20',version:'version1',classification:'Invented'},request,meta,{email:'admin@dharma.com'},users),/available/)
 await assert.rejects(updateTask({id:'20',version:'version1',classification:''},async()=>({data:[{...raw,Layout:{id:'999'}}]}),meta,{email:'admin@dharma.com'},users),/unavailable/)
 assert.equal(writes,0)
 await assert.rejects(updateTask({id:'20',version:'version1',classification:'Completed Purchase'},request,meta,{email:'admin@dharma.com'},users),/verified/)
})

 test('staff cannot expand scope using another owner or all agents; unknown users see nothing', async () => {
  const staff = async () => [{id:'50',name:'Brayam Zuluaga',email:'bzuluaga@dharmanutritionclinic.com'},{id:'51',name:'Yaneth Rodriguez',email:'yrodriguez@dharmanutritionclinic.com'}]
  const request = async path => path.startsWith('Contacts?') ? {data:[]} : {data:[raw,{...raw,id:'21',Owner:{id:'51'}}]}
  for (const owner of [null,'','51']) {
   const r = await listTasks('2026-12-08',owner,{email:'BRAYAM@dharma.com'},request,meta,staff)
   assert.equal(r.ownerId,'50'); assert.equal(r.deals.length,1); assert.equal(r.agents.length,1); assert.equal(r.canViewAll,false)
  }
  const r = await listTasks('2026-12-08','',{email:'unknown@dharma.com'},async()=>{throw new Error('Must not query deals')},meta,staff)
  assert.deepEqual(r.deals,[]); assert.deepEqual(r.agents,[])
  for(const email of ['william','laura','kathering','gabriela','alice']) {
   const all = await listTasks('2026-12-08',null,{email:email+'@dharma.com'},request,meta,staff)
   assert.equal(all.deals.length,2);assert.equal(all.canViewAll,true)
  }
 })
 test('classification updates reject other owners and missing identity before writing', async () => {
  let writes=0
  const request=async(path,method)=>{if(method==='PUT') {writes++;return {data:[{code:'SUCCESS'}]}}return {data:[raw]}}
  for(const actor of [undefined,{email:'other@example.com'}]) await assert.rejects(updateTask({id:'20',version:'version1',classification:''},request,meta,actor,users),/only update your own/)
  assert.equal(writes,0)
  const saved=await updateTask({id:'20',version:'version1',classification:''},request,meta,{email:'agent@example.com'},users)
  assert.equal(saved.classification,'');assert.equal(writes,1)
 })

import {readFile,writeFile} from 'node:fs/promises'
import {biginRequest as r} from '../server/submissions.mjs'
const root='output/yaneth-brayam-transfer/'
const plan=JSON.parse(await readFile(root+'plan.json'))
const {source,target}=plan
const before=[]
for(const row of plan.planned){
 const d=(await r('Pipelines/'+row.deal.id)).data?.[0]
 if(!d||d.Owner?.id!==source.id)throw Error('Deal owner changed: '+row.deal.id)
 const events=[]
 for(const old of row.events){
  const e=(await r('Events/'+old.id)).data?.[0]
  if(!e||e.Owner?.id!==source.id||e.$event_cancelled||e.Related_To?.id!==old.Related_To?.id||Date.parse(e.Start_DateTime)!==Date.parse(old.Start_DateTime)||Date.parse(e.Start_DateTime)<=Date.now())throw Error('Appointment changed: '+old.id)
  if(e.$meeting_details||e.Online_Meeting||/zoho\s*meeting|online\s*meeting/i.test(e.Venue||''))throw Error('Online meeting cannot be safely reassigned')
  events.push(e)
 }
 if(!(Date.parse(d.Evaluation_date_and_hour)>Date.now())&&!events.length)throw Error('Deal no longer upcoming: '+d.id)
 if(Date.parse(d.Evaluation_date_and_hour)!==Date.parse(row.deal.Evaluation_date_and_hour))throw Error('Evaluation changed: '+d.id)
 before.push({deal:d,events})
}
await writeFile(root+'before-apply.json',JSON.stringify({source,target,before},null,2))
const deals=before.map(x=>x.deal)
const events=[...new Map(before.flatMap(x=>x.events).map(e=>[e.id,e])).values()]
const report={startedAt:new Date().toISOString(),deals:[],events:[],notes:[]}
const checkpoint=()=>writeFile(root+'result.json',JSON.stringify(report,null,2))
for(const [module,rows,key] of [['Pipelines',deals,'deals'],['Events',events,'events']]){
 for(const old of rows){
  const live=(await r(module+'/'+old.id)).data?.[0]
  if(live?.Owner?.id!==source.id||live.Modified_Time!==old.Modified_Time)throw Error('Record changed before transfer: '+old.id)
  const result=await r(module,'PUT',{data:[{id:old.id,Owner:{id:target.id}}],trigger:[]})
  if(result.data?.[0]?.code!=='SUCCESS')throw Error('Transfer rejected: '+old.id)
  const fresh=(await r(module+'/'+old.id)).data?.[0]
  if(fresh?.Owner?.id!==target.id)throw Error('Owner verification failed: '+old.id)
  const preserve=module==='Events'?['Start_DateTime','End_DateTime','Related_To','Description','Venue','Participants','Event_Title']:['Evaluation_date_and_hour','Stage','Contact_Name','Lead_Classification','Deal_Name']
  for(const field of preserve)if(JSON.stringify(old[field])!==JSON.stringify(fresh[field]))throw Error('Unexpected change to '+field+' on '+old.id)
  report[key].push({id:old.id,status:'verified',from:source.id,to:target.id})
  await checkpoint()
  console.log(module+' '+old.id+' transferred and verified')
 }
}
for(const old of deals){
 const time=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',dateStyle:'long',timeStyle:'long'}).format(new Date())
 const result=await r('Pipelines/'+old.id+'/Notes','POST',{data:[{Note_Title:'Ownership transfer: Yaneth to Brayam',Note_Content:`Upcoming deal ownership transferred from ${source.name} to ${target.name}.\nDate and time: ${time}\nUpcoming associated events transferred: ${before.find(x=>x.deal.id===old.id).events.map(e=>e.id).join(', ')||'None found'}\nSource: user-requested bulk transfer via Codex chat.\nHistorical deals and past events excluded.`}],trigger:[]})
 report.notes.push({id:old.id,status:result.data?.[0]?.code==='SUCCESS'?'created':'failed'})
 await checkpoint()
}
report.completedAt=new Date().toISOString()
await checkpoint()
console.log(JSON.stringify({deals:report.deals.length,events:report.events.length,notes:report.notes.filter(n=>n.status==='created').length,withoutEvents:before.filter(x=>!x.events.length).length}))

import { biginRequest as request } from '../server/submissions.mjs'
import { getBiginUsers } from '../server/teams.mjs'
import { dealMeetings } from '../server/meeting-links.mjs'
import { mkdir,writeFile } from 'node:fs/promises'
const users=await getBiginUsers()
const source=users.filter(u=>/^yaneth\b/i.test(u.name)),target=users.filter(u=>/^brayam\b/i.test(u.name))
if(source.length!==1||target.length!==1) throw Error('Ambiguous staff identities')
const now=new Date().toISOString().replace('.000Z','+00:00').replace(/\.\d{3}Z$/,'+00:00')
const deals=[]
for(let page=1;;page++) {
 const r=await request('Pipelines/search?'+new URLSearchParams({criteria:`(Owner:equals:${source[0].id})`,per_page:'200',page:String(page)}))
 deals.push(...r.data||[])
 if(!r.info?.more_records)break
 if(page>=10)throw Error('Search incomplete')
}
const eventRows=[]
for(let page=1;;page++) {
 const r=await request('Events/search?'+new URLSearchParams({criteria:`((Owner:equals:${source[0].id})and(Start_DateTime:greater_than:${now}))`,per_page:'200',page:String(page)}))
 eventRows.push(...r.data||[])
 if(!r.info?.more_records)break
 if(page>=10)throw Error('Event search incomplete')
}
const linked=new Set(eventRows.filter(e=>['Deals','Pipelines'].includes(e.$related_module||e.$se_module)).map(e=>e.Related_To?.id))
const candidates=deals.filter(d=>Date.parse(d.Evaluation_date_and_hour)>Date.now()||linked.has(d.id))
const planned=[]
for(const d of candidates){
 const meetings=await dealMeetings(d.id,request)
 const upcoming=meetings.filter(e=>!e.$event_cancelled&&Date.parse(e.Start_DateTime)>Date.now())
 const full=[]
 for(const e of upcoming)full.push((await request('Events/'+e.id)).data[0])
 planned.push({deal:d,events:full})
}
await mkdir('output/yaneth-brayam-transfer',{recursive:true})
await writeFile('output/yaneth-brayam-transfer/plan.json',JSON.stringify({checkedAt:now,source:source[0],target:target[0],planned},null,2))
console.log(JSON.stringify({source:source[0].name,target:target[0].name,totalOwnedDeals:deals.length,upcomingDeals:planned.length,events:planned.flatMap(p=>p.events).length,onlineEvents:planned.flatMap(p=>p.events).filter(e=>e.$meeting_details||e.Online_Meeting||/zoho\s*meeting|online\s*meeting/i.test(e.Venue||'')).length,stages:planned.reduce((a,p)=>(a[p.deal.Stage]=(a[p.deal.Stage]||0)+1,a),{}),appointments:planned.map(p=>({id:p.deal.id,date:p.deal.Evaluation_date_and_hour,events:p.events.map(e=>({id:e.id,start:e.Start_DateTime,owner:e.Owner?.name,online:!!e.$meeting_details}))}))}))
process.exit(0)

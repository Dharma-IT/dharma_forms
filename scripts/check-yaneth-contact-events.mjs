import {readFile,writeFile} from 'node:fs/promises'
import {biginRequest as r} from '../server/submissions.mjs'
const file='output/yaneth-brayam-transfer/plan.json'
const p=JSON.parse(await readFile(file))
for(const row of p.planned.filter(x=>!x.events.length)){
 const c=row.deal.Contact_Name?.id
 const candidates=[]
 if(c)for(let page=1;;page++){
  const result=await r(`Contacts/${c}/Events?`+new URLSearchParams({page:String(page),per_page:'200',fields:'Event_Title,Start_DateTime,End_DateTime,Related_To,Owner'}))
  candidates.push(...(result.data||[]).filter(e=>Date.parse(e.Start_DateTime)>Date.now()&&Date.parse(e.Start_DateTime)===Date.parse(row.deal.Evaluation_date_and_hour)))
  if(!result.info?.more_records)break
 }
 for(const e of candidates){
  const full=(await r('Events/'+e.id)).data?.[0]
  if(full?.Owner?.id===p.source.id&&!full.$event_cancelled&&full.Related_To?.id===c)row.events.push(full)
 }
 console.log(JSON.stringify({deal:row.deal.id,name:row.deal.Deal_Name,stage:row.deal.Stage,date:row.deal.Evaluation_date_and_hour,foundContactEvents:row.events.length}))
}
await writeFile(file,JSON.stringify(p,null,2))
console.log(JSON.stringify({deals:p.planned.length,events:p.planned.flatMap(x=>x.events).length,online:p.planned.flatMap(x=>x.events).filter(e=>e.$meeting_details||e.Online_Meeting||/zoho\s*meeting|online\s*meeting/i.test(e.Venue||'')).length,hasLinks:p.planned.flatMap(x=>x.events).filter(e=>/https?:\/\//i.test(e.Description||'')).length,checkedAt:p.checkedAt}))

import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { getMembers } from '../server/teams.mjs'
import { biginRequest } from '../server/submissions.mjs'
import { listCalendarBlocks, easternInstant } from '../server/calendar-blocks.mjs'
import { officeHours } from '../server/out-of-office.mjs'
const root = new URL('../output/sales-cs-hours-sync/', import.meta.url)
await mkdir(root, { recursive: true })
const members = (await getMembers()).filter(m => ['sellers', 'customer-service'].includes(m.team) || m.id === '7692472000003063043')
const people = [...new Map(members.map(m => [m.id, m])).values()]
const dayFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' })
const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
if (!process.argv.includes('--apply')) {
 const blocks = await listCalendarBlocks(biginRequest, async () => people)
 const plan = []
 for (const b of blocks) {
  if (b.title !== 'Out of office' || Date.parse(b.end) <= Date.now() || clock.format(new Date(b.start)) !== '00:00') continue
  const day = dayFormat.format(new Date(b.start))
  const weekday = new Date(day + 'T12:00:00Z').getUTCDay()
  if (weekday === 0) continue
  const oldOpen = weekday === 5 || weekday === 6 ? '09:40' : '10:40'
  const member = people.find(m => m.id === b.ownerId)
  const desired = easternInstant(day + 'T' + officeHours(member, day)[0])
  if (Date.parse(desired) === Date.parse(b.end)) continue
  if (clock.format(new Date(b.end)) !== oldOpen || dayFormat.format(new Date(b.end)) !== day) continue
  plan.push({ ...b, name: member.name, desiredEnd: desired })
 }
 await writeFile(new URL('plan.json', root), JSON.stringify({ created: new Date().toISOString(), people, plan }, null, 2))
 console.log(JSON.stringify({ members: people.map(m => ({ name:m.name, team:m.team })), changes:plan.length, from:plan.map(b=>b.start).sort()[0], through:plan.map(b=>b.start).sort().at(-1), byPerson: Object.fromEntries(people.map(m=>[m.name,plan.filter(b=>b.ownerId===m.id).length])) }))
} else {
 const {plan} = JSON.parse(await readFile(new URL('plan.json', root)))
 const live = await listCalendarBlocks(biginRequest, async () => people)
 for (const b of plan) {
  const current = live.find(x=>x.id===b.id)
  if (!current || current.ownerId!==b.ownerId || Date.parse(current.start)!==Date.parse(b.start) || ![Date.parse(b.end),Date.parse(b.desiredEnd)].includes(Date.parse(current.end))) throw new Error('Block changed: '+b.id)
 }
 for(let i=0;i<plan.length;i+=100) {
  const batch=plan.slice(i,i+100).filter(b=>Date.parse(live.find(x=>x.id===b.id).end)!==Date.parse(b.desiredEnd))
  if(!batch.length) continue
  const result=await biginRequest('Events','PUT',{data:batch.map(b=>({id:b.id,Start_DateTime:b.start,End_DateTime:b.desiredEnd})),trigger:[]})
  await writeFile(new URL(`batch-${i}.json`,root),JSON.stringify(result,null,2))
  if(result.data?.length!==batch.length || result.data.some(r=>r.code!=='SUCCESS')) throw new Error('Batch needs review at '+i)
  console.log('Updated '+Math.min(i+100,plan.length)+'/'+plan.length)
 }
 const saved=await listCalendarBlocks(biginRequest,async()=>people)
 const failures=plan.filter(b=>{const s=saved.find(x=>x.id===b.id);return !s || s.ownerId!==b.ownerId || Date.parse(s.start)!==Date.parse(b.start)||Date.parse(s.end)!==Date.parse(b.desiredEnd)})
 await writeFile(new URL('verification.json',root),JSON.stringify({checked:plan.length,failures},null,2))
 if(failures.length) throw new Error('Verification failed for '+failures.length+' blocks')
 console.log('Verified '+plan.length+' updated blocks in Bigin.')
}
process.exit(0)

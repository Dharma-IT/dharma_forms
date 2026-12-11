import { mkdir, writeFile } from 'node:fs/promises'
import { getMembers } from './server/teams.mjs'
import { biginRequest } from './server/submissions.mjs'
import { listCalendarBlocks, changeCalendarBlock, blockInterval, isManagedCalendarBlock } from './server/calendar-blocks.mjs'

const people = [
  { ownerId: '7692472000002530168', name: 'Ana Sandoval', team: 'nutritionists', off: [['2026-12-25','09:00','20:30'],['2027-01-01','08:30','21:15']] },
  { ownerId: '7692472000002530238', name: 'Paula Alfonso', team: 'nutritionists', off: [['2026-12-25','09:00','20:30'],['2027-01-01','09:00','20:45']] },
  { ownerId: '7692472000002530199', name: 'Brayam Zuluaga', team: 'customer-service', off: [['2026-12-25','09:15','20:00'],['2027-01-01','08:30','19:15']] },
]
const members = await getMembers()
const users = (await biginRequest('users?type=ActiveUsers')).users
for (const p of people) {
  if (!members.some(m => m.id === p.ownerId && m.team === p.team && m.name === p.name) || !users.some(u => u.id === p.ownerId && u.full_name === p.name)) throw new Error('Owner validation failed')
}
const plans = people.flatMap(p => [
  { ...p, label: 'December 24 after 1 PM', mode: 'times', start: '2026-12-24T13:00', end: '2026-12-25T00:00' },
  ...p.off.map(([date,start,end]) => ({ ...p, label: 'OFF', mode: 'times', start: `${date}T${start}`, end: `${date}T${end}` })),
])
for (let day = '2026-12-26'; day <= '2027-01-03'; day = new Date(Date.parse(day+'T12:00:00Z')+86400000).toISOString().slice(0,10)) {
  plans.push({ ...people[1], label: 'CLOSED', mode: 'times', start: `${day}T07:00`, end: `${day}T19:15` })
}
const directory = '.team-settings/holiday-blocks-2026-2027'
await mkdir(directory, { recursive: true })
let blocks = await listCalendarBlocks(undefined, async () => members.filter(m => people.some(p => p.ownerId === m.id)))
const recent = await biginRequest('Events?' + new URLSearchParams({ fields: 'Event_Title,Owner,Start_DateTime,End_DateTime,Description', sort_by: 'Created_Time', sort_order: 'desc', per_page: '100' }))
const asBlock = e => ({ id: e.id, ownerId: e.Owner.id, start: e.Start_DateTime, end: e.End_DateTime, title: e.Event_Title })
blocks.push(...(recent.data || []).filter(isManagedCalendarBlock).map(asBlock))
await writeFile(`${directory}/before.json`, JSON.stringify(blocks, null, 2))
const covered = (plan, list) => {
  const interval = blockInterval(plan)
  let cursor = Date.parse(interval.start)
  for (const b of list.filter(b => b.ownerId === plan.ownerId).sort((a,b) => Date.parse(a.start)-Date.parse(b.start))) {
    if (Date.parse(b.start) > cursor) break
    cursor = Math.max(cursor, Date.parse(b.end))
  }
  return cursor >= Date.parse(interval.end)
}
const results = []
for (const plan of plans) {
  const existed = covered(plan, blocks)
  if (!existed) {
    let createdId
    const request = async (path, method, body) => {
      const result = await biginRequest(path, method, body)
      if (method === 'POST') {
        createdId = result.data?.[0]?.details?.id
        await writeFile(`${directory}/last-write.json`, JSON.stringify({ plan, result }, null, 2))
      }
      return result
    }
    const saved = await changeCalendarBlock(plan, false, request)
    if (createdId) {
      const event = (await biginRequest(`Events/${createdId}`)).data?.[0]
      if (!isManagedCalendarBlock(event) || event.Owner.id !== plan.ownerId) throw new Error('Created event verification failed')
      saved.push(asBlock(event))
    }
    blocks = [...blocks.filter(b => b.ownerId !== plan.ownerId), ...saved]
  }
  if (!covered(plan, blocks)) throw new Error(`Readback failed: ${plan.name} ${plan.start}`)
  results.push({ name: plan.name, label: plan.label, start: plan.start, end: plan.end, result: existed ? 'already covered' : 'saved and verified' })
  await writeFile(`${directory}/results.json`, JSON.stringify(results, null, 2))
  console.log(JSON.stringify(results.at(-1)))
}
const final = await listCalendarBlocks(undefined, async () => members.filter(m => people.some(p => p.ownerId === m.id)))
for (const id of new Set(blocks.filter(b => b.title === 'Dharma calendar block' && b.start < '2027-02-01' && b.end > '2026-12-01').map(b => b.id))) {
  const event = (await biginRequest(`Events/${id}`)).data?.[0]
  if (isManagedCalendarBlock(event)) final.push(asBlock(event))
}
await writeFile(`${directory}/after.json`, JSON.stringify(final, null, 2))
const missing = plans.filter(p => !covered(p, final))
if (missing.length) throw new Error('Final verification failed: ' + JSON.stringify(missing.map(p => ({ name: p.name, start: p.start, end: p.end }))))
console.log(JSON.stringify({ verified: plans.length, created: results.filter(r => r.result === 'saved and verified').length, alreadyCovered: results.filter(r => r.result === 'already covered').length }))

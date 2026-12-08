import test from 'node:test'
import assert from 'node:assert/strict'
import { planOutOfOffice, extendOutOfOffice, lunchTimes, officeHours, lunchHours } from './out-of-office.mjs'

test('Saturday lunches match Arles and Yaneth calendars and Alice replacement is scheduled', () => {
  assert.deepEqual(lunchHours({ id: '7692472000002530213' }, '2026-12-05'), ['13:20', '14:00'])
  assert.deepEqual(lunchHours({ id: '7692472000002527266' }, '2026-12-05'), ['12:00', '12:30'])
  assert.deepEqual(lunchHours({ id: '7692472000002530213' }, '2026-12-04'), ['16:00', '16:40'])
  const alice = planOutOfOffice([{ id: '7692472000003063043', team: 'agents' }], [], new Date('2026-12-04T00:00:00-05:00'))
  assert.equal(alice.length, 366 * 3)
  assert.ok(alice.some(e => e.Event_Title === 'Lunch' && e.Start_DateTime === '2026-12-04T19:00:00+00:00'))
})

test('seller and CS weekday hours apply to generated blocks in winter and summer', () => {
  for (const team of ['sellers', 'customer-service']) {
    const member = { team, id: '1' }
    for (const [day, hours] of [['2026-12-07', ['10:00', '19:00']], ['2026-12-04', ['09:00', '18:00']], ['2026-12-05', ['09:00', '15:00']], ['2027-07-02', ['09:00', '18:00']], ['2027-07-03', ['09:00', '15:00']], ['2026-12-06', ['10:40', '19:00']]]) {
      assert.deepEqual(officeHours(member, day), hours)
      const plan = planOutOfOffice([member], [], new Date(`${day}T00:00:00-04:00`))
      const format = value => new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value))
      const morning = plan.find(e => format(e.Start_DateTime) === '00:00')
      const evening = plan.find(e => format(e.Start_DateTime) === hours[1])
      assert.equal(format(morning.End_DateTime), hours[0])
      assert.ok(evening)
    }
  }
})

const members = [{ team: 'sellers', id: '1' }, { team: 'customer-service', id: '2' }, { team: 'nutritionists', id: '3' }, { team: 'agents', id: '4' }]
test('Ana and Paula weekly hours match the supplied Eastern calendar in winter and summer', () => {
  const ana = { team: 'nutritionists', id: '7692472000002530168' }
  const paula = { team: 'nutritionists', id: '7692472000002530238' }
  for (const monday of ['2026-11-30', '2027-06-07']) {
    const anaHours = [['12:00', '19:00'], ['12:00', '19:00'], ['12:00', '19:00'], ['12:00', '19:00'], ['12:00', '19:00'], ['10:00', '14:00']]
    const paulaHours = [['12:00', '19:00'], ['09:00', '16:00'], ['12:00', '19:00'], ['09:00', '16:00'], ['12:00', '19:00'], ['09:00', '12:00']]
    for (let i = 0; i < 6; i++) {
      const day = new Date(Date.parse(monday + 'T12:00:00Z') + i * 86400000).toISOString().slice(0, 10)
      assert.deepEqual(officeHours(ana, day), anaHours[i])
      assert.deepEqual(officeHours(paula, day), paulaHours[i])
    }
  }
})
test('Ana and Paula block midnight to noon and 7 PM to midnight; Paula also blocks lunch', () => {
  const people = [{ team: 'nutritionists', id: '7692472000002530168' }, { team: 'nutritionists', id: '7692472000002530238' }, { team: 'agents', id: '4' }]
  const plan = planOutOfOffice(people, [], new Date('2026-11-20T00:00:00-05:00'))
  assert.equal(plan.length, 366 * 5)
  const ana = plan.filter(e => e.Owner.id === people[0].id)
  assert.equal(ana.length, 366 * 2)
  assert.equal(ana[0].End_DateTime, '2026-11-20T17:00:00+00:00')
  const summer = ana.find(e => e.Start_DateTime === '2027-07-20T04:00:00+00:00')
  assert.equal(summer.End_DateTime, '2027-07-20T16:00:00+00:00')
  const lunch = plan.find(e => e.Owner.id === people[1].id && e.Event_Title === 'Lunch')
  assert.equal(lunch.Start_DateTime, '2026-11-20T18:30:00+00:00')
  assert.equal(lunch.End_DateTime, '2026-11-20T19:00:00+00:00')
})
test('daily lunches preserve the requested Eastern schedules over DST and exclude agent-only Zara', () => {
  const people = Object.keys(lunchTimes).map(id => ({ id, team: id === '7692472000002530238' ? 'nutritionists' : 'sellers' }))
  people.push({ id: '7692472000002530266', team: 'agents' })
  const existing = people.map(p => ({ ownerId: p.id, title: 'Out of office', start: '2027-11-20T19:00:00-05:00' }))
  const plan = planOutOfOffice(people, existing, new Date('2026-11-20T00:00:00-05:00'))
  assert.equal(plan.length, 9 * 366)
  assert.ok(plan.every(e => e.Event_Title === 'Lunch' && e.Owner.id !== '7692472000002530266'))
  const aliceWinter = plan.find(e => e.Owner.id === '7692472000002530221' && e.Start_DateTime.startsWith('2026-11-20'))
  const aliceSummer = plan.find(e => e.Owner.id === '7692472000002530221' && e.Start_DateTime.startsWith('2027-07-20'))
  assert.equal(aliceWinter.Start_DateTime, '2026-11-20T19:00:00+00:00')
  assert.equal(aliceSummer.Start_DateTime, '2027-07-20T18:00:00+00:00')
  const expectedDurations = { '7692472000002530238': 30, '7692472000002530221': 40, '7692472000002530213': 40, '7692472000002530199': 40, '7692472000002527291': 30, '7692472000002527266': 30, '7692472000002527203': 30, '7692472000002527252': 30 }
  expectedDurations['7692472000003063043'] = 40
  for (const event of plan) assert.equal((Date.parse(event.End_DateTime) - Date.parse(event.Start_DateTime)) / 60000, expectedDurations[event.Owner.id])
})
test('out-of-office policy covers Sellers and CS every day and keeps Eastern hours across DST', () => {
  const plan = planOutOfOffice(members, [], new Date('2026-11-19T00:00:00-05:00'))
  assert.equal(plan.length, 366 * 2 * 2)
  assert.equal(planOutOfOffice([...members, { ...members[0], team: 'customer-service' }], [], new Date('2026-11-19T00:00:00-05:00')).length, plan.length)
  assert.deepEqual([...new Set(plan.map(e => e.Owner.id))], ['1', '2'])
  const winter = plan.find(e => e.Owner.id === '1' && e.Start_DateTime === '2026-11-19T05:00:00+00:00')
  const summer = plan.find(e => e.Owner.id === '1' && e.Start_DateTime === '2027-03-15T04:00:00+00:00')
  assert.equal(winter.End_DateTime, '2026-11-19T15:00:00+00:00')
  assert.equal(summer.End_DateTime, '2027-03-15T14:00:00+00:00')
})
test('extension appends new dates without recreating removed blocks inside existing coverage', () => {
  const existing = ['1', '2'].map(ownerId => ({ ownerId, title: 'Out of office', start: '2027-11-19T19:00:00-05:00' }))
  assert.equal(planOutOfOffice(members, existing, new Date('2026-11-19T10:00:00-05:00')).length, 0)
  const plan = planOutOfOffice(members, existing, new Date('2026-11-20T10:00:00-05:00'))
  assert.equal(plan.length, 4)
  assert.deepEqual([...new Set(plan.map(e => e.Start_DateTime))], ['2027-11-20T05:00:00+00:00', '2027-11-20T20:00:00+00:00'])
})
test('extension skips past blocks and checks every Bigin batch result', async () => {
  const plan = planOutOfOffice([members[0]], [], new Date('2026-11-19T12:00:00-05:00'))
  assert.equal(plan[0].Start_DateTime, '2026-11-20T00:00:00+00:00')
  await assert.rejects(extendOutOfOffice(async (path, method) => method === 'POST' ? { data: [{ code: 'INVALID_DATA' }] } : { data: [] }, async () => [members[0]], new Date('2026-11-19T12:00:00-05:00')), /needs review/)
})

test('extension verifies saved instants and corrects Bigin DST adjustments', async () => {
  const existing = ['1', '2'].map(ownerId => ({ id: ownerId, Event_Title: 'Out of office', Description: 'Managed by Dharma Forms calendar blocking v1.', Owner: { id: ownerId }, Start_DateTime: '2027-11-19T19:00:00-05:00', End_DateTime: '2027-11-20T00:00:00-05:00' }))
  const saved = new Map()
  let corrections = 0
  const request = async (path, method, body) => {
    if (path.includes('/search?')) return { data: existing }
    if (method === 'POST') return { data: body.data.map((event, index) => {
      const id = String(index + 10)
      saved.set(id, { ...event, End_DateTime: new Date(Date.parse(event.End_DateTime) + (index === 0 ? 3600000 : 0)).toISOString() })
      return { code: 'SUCCESS', details: { id } }
    }) }
    if (method === 'PUT') {
      const event = body.data[0]
      saved.set(event.id, { ...saved.get(event.id), ...event }); corrections++
      return { data: [{ code: 'SUCCESS' }] }
    }
    return { data: [saved.get(path.split('/')[1])] }
  }
  assert.equal(await extendOutOfOffice(request, async () => members, new Date('2026-11-20T10:00:00-05:00')), 4)
  assert.equal(corrections, 1)
})

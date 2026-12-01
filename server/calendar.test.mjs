import test from 'node:test'
import assert from 'node:assert/strict'
import { getCalendar, cancelCalendarMeeting, rescheduleCalendarMeeting } from './calendar.mjs'

const staffEmails = ['wcarcamo', 'lsanchez', 'ksilva', 'gpayan', 'alice', 'bzuluaga', 'yrodriguez', 'cvargas', 'nutri']
const calendarUsers = staffEmails.map((name, index) => ({ id: String(index + 1), full_name: name, email: `${name}@dharmanutritionclinic.com` }))
const calendarMembers = async () => calendarUsers.map(user => ({ id: user.id, name: user.full_name, team: user.full_name === 'nutri' ? 'nutritionists' : 'sellers' }))
const calendarRequest = async path => path.startsWith('users?') ? { users: calendarUsers } : {
  data: calendarUsers.map(user => ({ id: `event-${user.id}`, Owner: { id: user.id }, Event_Title: 'Private appointment', Start_DateTime: '2026-11-30T14:00:00Z', End_DateTime: '2026-11-30T15:00:00Z' })),
}

test('LM, CC and Alice can view every agent and nutritionist calendar', async () => {
  for (const name of staffEmails.slice(0, 5)) {
    const result = await getCalendar('2026-11-30', { email: ` ${name.toUpperCase()}@dharmanutritionclinic.com ` }, calendarRequest, calendarMembers)
    assert.equal(result.people.length, calendarUsers.length)
    assert.equal(result.events.length, calendarUsers.length)
  }
})

test('calendar hides Carlos, Arles, Helen and Leonardo and their events even from admin', async () => {
  const hiddenIds = ['7692472000002527291', '7692472000002530213', '7692472000002527203', '7692472000002527252']
  const loadMembers = async () => [...await calendarMembers(), ...hiddenIds.flatMap(id => [
    { id, name: 'Hidden member', team: 'sellers' },
    { id, name: 'Hidden member', team: 'customer-service' },
  ])]
  const request = async path => path.startsWith('users?') ? calendarRequest(path) : {
    data: [...(await calendarRequest(path)).data, ...hiddenIds.map(id => ({ id: `hidden-${id}`, Owner: { id } }))],
  }
  const result = await getCalendar('2026-11-30', { email: 'admin@dharma.com' }, request, loadMembers)
  assert.equal(result.people.length, calendarUsers.length)
  assert.equal(result.events.length, calendarUsers.length)
  assert.ok(result.people.every(person => !hiddenIds.includes(person.id)))
  assert.ok(result.events.every(event => !hiddenIds.includes(event.ownerId)))
})

test('forms admin can view all calendars without a personal Bigin calendar', async () => {
  const result = await getCalendar('2026-11-30', { email: 'admin@dharma.com' }, calendarRequest, calendarMembers)
  assert.equal(result.people.length, calendarUsers.length)
  assert.equal(result.events.length, calendarUsers.length)
  assert.equal(result.ownPersonId, null)
})

test('Brayam, Yaneth, Carlos and other staff receive only their own calendar and event details', async () => {
  for (const user of calendarUsers.slice(5)) {
    const result = await getCalendar('2026-11-30', { email: user.email, user_metadata: { role: 'admin' } }, calendarRequest, calendarMembers)
    assert.deepEqual(result.people.map(person => person.id), [user.id])
    assert.deepEqual(result.events.map(event => event.ownerId), [user.id])
  }
})

test('missing and unmatched identities cannot read calendars', async () => {
  for (const actor of [undefined, {}, { email: 'unknown@example.com' }, { email: 'alice@other-domain.com' }]) {
    assert.deepEqual(await getCalendar('2026-11-30', actor, async path => {
      assert.ok(path.startsWith('users?'), 'must not load appointment details')
      return calendarRequest(path)
    }, calendarMembers), { people: [], events: [] })
  }
})

test('firstname forms logins map to Bigin owners and preserve full-view permissions', async () => {
  const names = ['william', 'laura', 'kathering', 'gabriela', 'alice', 'brayam', 'yaneth', 'carlos']
  for (const [index, name] of names.entries()) {
    const result = await getCalendar('2026-11-30', { email: `${name}@dharma.com` }, calendarRequest, calendarMembers)
    assert.equal(result.ownPersonId, String(index + 1))
    assert.equal(result.people.length, index < 5 ? calendarUsers.length : 1)
    assert.equal(result.events.length, index < 5 ? calendarUsers.length : 1)
  }
})

test('other firstname forms logins match only a unique Bigin first name', async () => {
  const result = await getCalendar('2026-11-30', { email: 'nutri@dharma.com' }, calendarRequest, calendarMembers)
  assert.equal(result.ownPersonId, '9')
  assert.deepEqual(result.people.map(person => person.id), ['9'])
  const ambiguousRequest = async path => path.startsWith('users?')
    ? { users: [...calendarUsers, { id: '99', full_name: 'nutri Other', email: 'other@example.com' }] }
    : calendarRequest(path)
  assert.deepEqual(await getCalendar('2026-11-30', { email: 'nutri@dharma.com' }, ambiguousRequest, calendarMembers), { people: [], events: [] })
})
test('Ana and Paula see only their own calendar, excluding other Nutri, Sellers and CS', async () => {
  const users = [
    { id: 'ana', full_name: 'Ana Sandoval', email: 'asandoval@dharmanutritionclinic.com' },
    { id: 'paula', full_name: 'Paula Alfonso', email: 'palfonso@dharmanutritionclinic.com' },
    { id: 'nutri', full_name: 'Other Nutri', email: 'nutri@example.com' },
    { id: 'seller', full_name: 'Seller', email: 'seller@example.com' },
    { id: 'cs', full_name: 'CS', email: 'cs@example.com' },
  ]
  const loadMembers = async () => users.map(user => ({ id: user.id, name: user.full_name,
    team: user.id === 'cs' ? 'customer-service' : ['paula', 'nutri'].includes(user.id) ? 'nutritionists' : 'sellers' }))
  const request = async path => path.startsWith('users?') ? { users } : {
    data: users.map(user => ({ id: `event-${user.id}`, Owner: { id: user.id }, Event_Title: 'Private appointment' })),
  }
  for (const [name, crmEmail, expected] of [
    ['ana', users[0].email, ['ana']],
    ['paula', users[1].email, ['paula']],
  ]) {
    for (const email of [`${name}@dharma.com`, crmEmail]) {
      const result = await getCalendar('2026-11-30', { email }, request, loadMembers)
      assert.equal(result.ownPersonId, name)
      assert.deepEqual(result.people.map(person => person.id), expected)
      assert.deepEqual(result.events.map(event => event.ownerId), expected)
    }
  }
})

const event = { id: '12', Owner: { id: '34' }, Modified_Time: 'v1', Event_Title: 'Consultation' }
const input = { id: '12', ownerId: '34', version: 'v1' }
const members = async () => [{ id: '34', team: 'sellers' }]
test('cancellation deletes only the verified meeting and requires CRM confirmation', async () => {
  const calls = []
  const request = async (path, method) => {
    calls.push([path, method])
    return method === 'DELETE' ? { data: [{ code: 'SUCCESS' }] } : { data: [event] }
  }
  assert.deepEqual(await cancelCalendarMeeting(input, request, members), { cancelled: true })
  assert.deepEqual(calls, [['Events/12', undefined], ['Events/12', 'DELETE']])
  await assert.rejects(cancelCalendarMeeting(input, async (path, method) => method === 'DELETE' ? { data: [{ code: 'FAILURE' }] } : { data: [event] }, members), /did not confirm/)
})
test('cancellation adds a note only to the linked deal after confirmed deletion', async () => {
  for (const module of ['Deals', 'Pipelines', 'Contacts']) {
    const calls = []
    const request = async (path, method, body) => {
      calls.push([path, method])
      if (!method) return { data: [{ ...event, Related_To: { id: '56' }, $related_module: module, Start_DateTime: '2026-12-04T16:00:00Z', End_DateTime: '2026-12-04T16:30:00Z' }] }
      if (method === 'POST') {
        assert.equal(path, 'Pipelines/56/Notes')
        assert.equal(body.data[0].Note_Title, 'Appointment cancelled')
        assert.match(body.data[0].Note_Content, /Appointment: Consultation/)
        assert.match(body.data[0].Note_Content, /Cancelled by: staff@example.com/)
        assert.match(body.data[0].Note_Content, /11:00:00 AM EST/)
        assert.match(body.data[0].Note_Content, /Cancelled at:/)
      }
      return { data: [{ code: 'SUCCESS' }] }
    }
    assert.deepEqual(await cancelCalendarMeeting(input, request, members, { email: 'staff@example.com' }), { cancelled: true })
    assert.equal(calls.length, module === 'Contacts' ? 2 : 3)
    assert.equal(calls[1][1], 'DELETE')
  }
})

test('note failures report successful cancellation with a warning; failed deletion never writes a note', async () => {
  for (const failDeletion of [true, false]) {
    const request = async (path, method) => {
      if (!method) return { data: [{ ...event, Related_To: { id: '56' }, $se_module: 'Deals' }] }
      if (method === 'DELETE') return { data: [{ code: failDeletion ? 'FAILURE' : 'SUCCESS' }] }
      assert.equal(failDeletion, false)
      throw new Error('Notes unavailable')
    }
    if (failDeletion) await assert.rejects(cancelCalendarMeeting(input, request, members), /did not confirm/)
    else {
      const result = await cancelCalendarMeeting(input, request, members)
      assert.equal(result.cancelled, true)
      assert.match(result.warning, /note could not be added/)
    }
  }
})

test('cancellation refuses stale, unrelated, recurring and managed block events before deletion', async () => {
  for (const change of [
    { Modified_Time: 'v2' }, { Owner: { id: '99' } }, { Recurring_Activity: { RRULE: 'FREQ=DAILY' } },
    { Event_Title: 'Lunch', Description: 'Managed by Dharma Forms calendar blocking v1.' },
  ]) {
    await assert.rejects(cancelCalendarMeeting(input, async (path, method) => {
      assert.notEqual(method, 'DELETE')
      return { data: [{ ...event, ...change }] }
    }, members))
  }
  await assert.rejects(cancelCalendarMeeting({ ...input, id: '../12' }, async () => assert.fail('Invalid ID reached CRM'), members))
})

test('rescheduling preserves the relationship and verifies the linked deal evaluation date', async () => {
  let record = { ...event, Related_To: { id: '56' }, $related_module: 'Deals' }
  let evaluation
  const writes = []
  const result = await rescheduleCalendarMeeting({ ...input, start: '2026-12-01T10:00', end: '2026-12-01T10:20' }, async (path, method, body) => {
    if (method === 'PUT') {
      writes.push([path, body.data[0]])
      if (path === 'Events/12') record = { ...record, ...body.data[0] }
      else evaluation = body.data[0].Evaluation_date_and_hour
      return { data: [{ code: 'SUCCESS' }] }
    }
    return { data: [path === 'Events/12' ? record : { Evaluation_date_and_hour: evaluation }] }
  }, members)
  assert.equal(result.rescheduled, true)
  assert.equal(result.warning, undefined)
  assert.deepEqual(writes, [
    ['Events/12', { id: '12', Start_DateTime: '2026-12-01T15:00:00+00:00', End_DateTime: '2026-12-01T15:20:00+00:00' }],
    ['Pipelines/56', { id: '56', Evaluation_date_and_hour: '2026-12-01T15:00:00+00:00' }],
  ])
})
test('rescheduling refuses stale, blocked, recurring and cancelled meetings before writes', async () => {
  for (const change of [{ Modified_Time: 'v2' }, { Owner: { id: '99' } }, { Recurring_Activity: {} }, { $event_cancelled: true }, { All_day: true }, { Event_Title: 'Lunch', Description: 'Managed by Dharma Forms calendar blocking v1.' }]) {
    await assert.rejects(rescheduleCalendarMeeting({ ...input, start: '2026-12-01T10:00', end: '2026-12-01T10:20' }, async (path, method) => {
      assert.notEqual(method, 'PUT')
      return { data: [{ ...event, ...change }] }
    }, members))
  }
  await assert.rejects(rescheduleCalendarMeeting({ ...input, start: '2026-12-01T10:00', end: '2026-12-01T09:00' }, async () => assert.fail('Invalid interval reached CRM'), members), /end must be after/)
})

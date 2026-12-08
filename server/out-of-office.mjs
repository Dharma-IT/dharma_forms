import { easternInstant, listCalendarBlocks } from './calendar-blocks.mjs'
import { getMembers } from './teams.mjs'
import { biginRequest } from './submissions.mjs'

const dayFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' })
const dayKey = value => dayFormat.format(new Date(value))
const nextDay = day => new Date(Date.parse(`${day}T12:00:00Z`) + 86400000).toISOString().slice(0, 10)

export const lunchTimes = {
  '7692472000002530238': ['13:30', '14:00'], // Paula Alfonso
  '7692472000002530221': ['14:00', '14:40'], // Alice Strelow
  '7692472000003063043': ['14:00', '14:40'], // Alice's replacement account
  '7692472000002530213': ['16:00', '16:40'], // Arles Martinez
  '7692472000002530199': ['13:00', '13:40'], // Brayam Zuluaga
  '7692472000002527291': ['14:00', '14:30'], // Carlos Vargas
  '7692472000002527266': ['15:00', '15:30'], // Yaneth Rodriguez
  '7692472000002527203': ['14:30', '15:00'], // Helen Gutierrez
  '7692472000002527252': ['13:30', '14:00'], // Leonardo Lozano
}
const nutritionistIds = new Set(['7692472000002530168', '7692472000002530238'])
const scheduledMember = member => ['sellers', 'customer-service'].includes(member.team) || (member.team === 'nutritionists' && nutritionistIds.has(member.id)) || member.id === '7692472000003063043'

export function lunchHours(member, day) {
  if (new Date(`${day}T12:00:00Z`).getUTCDay() === 6) {
    if (member.id === '7692472000002530213') return ['13:20', '14:00']
    if (member.id === '7692472000002527266') return ['12:00', '12:30']
  }
  return lunchTimes[member.id]
}

export function officeHours(member, day) {
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay()
  if (member.team === 'nutritionists') {
    if (member.id === '7692472000002530238') {
      if (weekday === 2 || weekday === 4) return ['09:00', '16:00']
      if (weekday === 6) return ['09:00', '12:00']
    }
    if (member.id === '7692472000002530168' && weekday === 6) return ['10:00', '14:00']
    return ['12:00', '19:00']
  }
  return weekday === 5 ? ['09:00', '18:00'] : weekday === 6 ? ['09:00', '15:00'] : weekday === 0 ? ['10:40', '19:00'] : ['10:00', '19:00']
}

// Extend the bookable year daily. Individual dates preserve New York wall time
// over DST, unlike Bigin's fixed-UTC recurring event expansion.
export function planOutOfOffice(members, existing, now = new Date()) {
  const today = dayKey(now)
  const horizon = new Date(`${today}T12:00:00Z`)
  horizon.setUTCFullYear(horizon.getUTCFullYear() + 1)
  const through = horizon.toISOString().slice(0, 10)
  const events = []
  const people = [...new Map(members.filter(scheduledMember).map(member => [member.id, member])).values()]
  for (const member of people) {
    const schedules = [{ title: 'Out of office' }]
    if (lunchTimes[member.id]) schedules.push({ title: 'Lunch', times: [lunchTimes[member.id]] })
    for (const schedule of schedules) {
      const own = existing.filter(b => b.ownerId === member.id && b.title === schedule.title)
      const latest = own.map(b => dayKey(b.start)).sort().at(-1)
      // Earlier missing dates are intentional exceptions; only extend coverage.
      for (let day = latest ? nextDay(latest) : today; day <= through; day = nextDay(day)) {
        const [open, close] = officeHours(member, day)
        const times = schedule.title === 'Out of office' ? [['00:00', open], [close, 'next-midnight']] : [lunchHours(member, day)]
        for (const [from, to] of times) {
          const start = `${day}T${from}`
          const end = to === 'next-midnight' ? `${nextDay(day)}T00:00` : `${day}T${to}`
          const startInstant = easternInstant(start)
          const endInstant = easternInstant(end)
          if (Date.parse(endInstant) <= +now) continue
          events.push({ Event_Title: schedule.title, Owner: { id: member.id }, Start_DateTime: startInstant, End_DateTime: endInstant, Description: 'Managed by Dharma Forms calendar blocking v1.', Participants: [] })
        }
      }
    }
  }
  return events
}

export async function extendOutOfOffice(request = biginRequest, loadMembers = getMembers, now = new Date()) {
  const members = (await loadMembers()).filter(scheduledMember)
  const existing = await listCalendarBlocks(request, async () => members)
  const events = planOutOfOffice(members, existing, now)
  let created = 0
  for (let offset = 0; offset < events.length; offset += 100) {
    const batch = events.slice(offset, offset + 100)
    const result = await request('Events', 'POST', { data: batch, trigger: [] })
    if (result.data?.length !== batch.length || result.data.some(row => row.code !== 'SUCCESS')) throw new Error('Out-of-office extension needs review: Bigin rejected one or more blocks.')
    // Bigin can adjust an end time on a DST transition during bulk insertion.
    // Check persisted instants rather than relying only on a SUCCESS response.
    for (let index = 0; index < batch.length; index++) {
      const id = result.data[index].details?.id
      if (!id) throw new Error('Bigin did not return an out-of-office block ID.')
      const expected = batch[index]
      let saved = (await request(`Events/${id}`)).data?.[0]
      const matches = event => event?.Owner?.id === expected.Owner.id && Date.parse(event.Start_DateTime) === Date.parse(expected.Start_DateTime) && Date.parse(event.End_DateTime) === Date.parse(expected.End_DateTime)
      if (!matches(saved)) {
        if (saved?.Owner?.id !== expected.Owner.id) throw new Error('Out-of-office block owner verification failed.')
        const correction = await request('Events', 'PUT', { data: [{ id, Start_DateTime: expected.Start_DateTime, End_DateTime: expected.End_DateTime }], trigger: [] })
        if (correction.data?.[0]?.code !== 'SUCCESS') throw new Error('Could not correct an out-of-office block time.')
        saved = (await request(`Events/${id}`)).data?.[0]
        if (!matches(saved)) throw new Error('Out-of-office block time verification failed.')
      }
    }
    created += batch.length
  }
  return created
}

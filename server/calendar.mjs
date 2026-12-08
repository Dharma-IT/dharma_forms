import { biginRequest } from './submissions.mjs'
import { getMembers, getBiginUsers } from './teams.mjs'
import { easternInstant, isManagedCalendarBlock } from './calendar-blocks.mjs'

export const fullCalendarViewers = new Set([
  'admin@dharma.com',
  'wcarcamo@dharmanutritionclinic.com',
  'lsanchez@dharmanutritionclinic.com',
  'ksilva@dharmanutritionclinic.com',
  'gpayan@dharmanutritionclinic.com',
  'alice@dharmanutritionclinic.com',
])

const hiddenCalendarOwners = new Set([
  '7692472000002527291', // Carlos Vargas
  '7692472000002530213', // Arles Martinez
  '7692472000002527203', // Helen Gutierrez
  '7692472000002527252', // Leonardo Lozano
])

// Forms sign-ins use a different domain and naming convention than Bigin.
export const formsEmails = {
  'william@dharma.com': 'wcarcamo@dharmanutritionclinic.com',
  'laura@dharma.com': 'lsanchez@dharmanutritionclinic.com',
  'kathering@dharma.com': 'ksilva@dharmanutritionclinic.com',
  'gabriela@dharma.com': 'gpayan@dharmanutritionclinic.com',
  'alice@dharma.com': 'alice@dharmanutritionclinic.com',
  'brayam@dharma.com': 'bzuluaga@dharmanutritionclinic.com',
  'yaneth@dharma.com': 'yrodriguez@dharmanutritionclinic.com',
  'carlos@dharma.com': 'cvargas@dharmanutritionclinic.com',
  'ana@dharma.com': 'asandoval@dharmanutritionclinic.com',
  'paula@dharma.com': 'palfonso@dharmanutritionclinic.com',
}

export async function getCalendar(date, actor, request = biginRequest, loadMembers = getMembers) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
    throw new Error('Select a valid calendar date.')
  }
  const signInEmail = actor?.email?.trim().toLowerCase()
  const email = formsEmails[signInEmail] || signInEmail
  if (!email) return { people: [], events: [] }
  const [members, users] = await Promise.all([loadMembers(), getBiginUsers(request)])
  let ownUsers = users.filter(user => user.email.trim().toLowerCase() === email)
  if (!ownUsers.length && signInEmail.endsWith('@dharma.com') && !formsEmails[signInEmail]) {
    const firstName = signInEmail.split('@')[0]
    const matches = users.filter(user => user.name.trim().split(/\s+/)[0].toLowerCase() === firstName)
    if (matches.length === 1) ownUsers = matches
  }
  const ownIds = new Set(ownUsers.map(user => user.id))
  const people = members.filter(member => !hiddenCalendarOwners.has(member.id) && ['sellers', 'customer-service', 'nutritionists'].includes(member.team) &&
    (fullCalendarViewers.has(email) || ownIds.has(member.id)))
  const unique = [...new Set(people.map(member => member.id))].map(id => {
    const member = people.find(person => person.id === id)
    return { id, name: member.name, email: users.find(user => user.id === id)?.email || '', teams: people.filter(person => person.id === id).map(person => person.team) }
  })
  if (!unique.length) return { people: [], events: [] }
  const day = Date.parse(`${date}T00:00:00Z`)
  const start = new Date(day - 86400000).toISOString().replace('.000Z', '+00:00')
  const end = new Date(day + 2 * 86400000).toISOString().replace('.000Z', '+00:00')
  const criteria = `((Start_DateTime:less_than:${end})and(End_DateTime:greater_than:${start}))`
  const events = []
  for (let page = 1; ; page++) {
    const result = await request(`Events/search?${new URLSearchParams({ criteria, page: String(page), per_page: '200' })}`)
    for (const event of result.data || []) {
      if (unique.some(person => person.id === event.Owner?.id) && !event.$event_cancelled) {
        events.push({
          id: event.id, title: event.Event_Title, start: event.Start_DateTime, end: event.End_DateTime,
          ownerId: event.Owner.id, allDay: Boolean(event.All_day),
          editableBlock: isManagedCalendarBlock(event),
          location: event.Venue || '', description: event.Description || '',
          relatedTo: event.Related_To?.name || '', relatedId: event.Related_To?.id || '', relatedModule: event.$se_module || event.$related_module || '', version: event.Modified_Time || '',
          participants: (event.Participants || []).map(person => ({
            name: person.name || '', email: person.Email || '', status: person.status || '',
          })),
        })
      }
    }
    if (!result.info?.more_records) break
  }
  return { people: unique, events, ownPersonId: unique.find(person => ownIds.has(person.id))?.id || null }
}

export async function cancelCalendarMeeting(input, request = biginRequest, loadMembers = getMembers, actor) {
  if (typeof input.id !== 'string' || !/^\d+$/.test(input.id)) throw new Error('Select a valid meeting.')
  const event = (await request(`Events/${input.id}`)).data?.[0]
  if (!event) throw new Error('This meeting no longer exists. Refresh the calendar.')
  const members = await loadMembers()
  if (!members.some(member => ['sellers', 'customer-service', 'nutritionists'].includes(member.team) && member.id === event.Owner?.id)) throw new Error('This meeting is outside the team calendar.')
  if (isManagedCalendarBlock(event)) throw new Error('Use the block editor to remove calendar blocks.')
  if (event.Recurring_Activity || event.$recurrence_id) throw new Error('Cancel recurring meetings directly in Bigin to choose the correct occurrence.')
  if (!input.version || input.version !== event.Modified_Time || input.ownerId !== event.Owner?.id) throw new Error('This meeting changed. Refresh the calendar before cancelling.')
  if (event.$event_cancelled) return { cancelled: true }
  const result = await request(`Events/${input.id}`, 'DELETE')
  if (result.data?.[0]?.code !== 'SUCCESS') throw new Error('Bigin did not confirm cancellation. Refresh the calendar before retrying.')
  const module = event.$related_module || event.$se_module
  if (event.Related_To?.id && ['Deals', 'Pipelines'].includes(module)) {
    try {
      const format = value => Number.isFinite(Date.parse(value))
        ? new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', dateStyle: 'full', timeStyle: 'long' }).format(new Date(value))
        : 'Not recorded'
      const note = await request(`Pipelines/${event.Related_To.id}/Notes`, 'POST', { data: [{
        Note_Title: 'Appointment cancelled',
        Note_Content: [
          `Appointment: ${event.Event_Title || 'Untitled appointment'}`,
          `Appointment ID: ${event.id}`,
          `Scheduled start: ${format(event.Start_DateTime)}`,
          `Scheduled end: ${format(event.End_DateTime)}`,
          `Host: ${event.Owner?.name || event.Owner?.id || 'Not recorded'}`,
          `Cancelled at: ${format(new Date().toISOString())}`,
          `Cancelled by: ${actor?.email || 'Not recorded'}`,
          'The appointment was deleted from Bigin through the Dharma Forms calendar. The contact and deal were kept.',
        ].join('\n'),
      }] })
      if (note.data?.[0]?.code !== 'SUCCESS') throw new Error('Note not confirmed')
    } catch {
      return { cancelled: true, warning: 'The appointment was cancelled, but its note could not be added to the linked deal. Add a cancellation note in Bigin manually. Do not repeat the cancellation.' }
    }
  }
  return { cancelled: true }
}

export async function rescheduleCalendarMeeting(input, request = biginRequest, loadMembers = getMembers) {
  if (typeof input.id !== 'string' || !/^\d+$/.test(input.id)) throw new Error('Select a valid meeting.')
  const start = easternInstant(input.start)
  const end = easternInstant(input.end)
  if (Date.parse(end) <= Date.parse(start)) throw new Error('Meeting end must be after its start.')
  const event = (await request(`Events/${input.id}`)).data?.[0]
  if (!event || event.$event_cancelled) throw new Error('This meeting is no longer active. Refresh the calendar.')
  const members = await loadMembers()
  if (!members.some(member => ['sellers', 'customer-service', 'nutritionists'].includes(member.team) && member.id === event.Owner?.id)) throw new Error('This meeting is outside the team calendar.')
  if (isManagedCalendarBlock(event)) throw new Error('Use the block editor to change calendar blocks.')
  if (event.All_day || event.Recurring_Activity || event.$recurrence_id) throw new Error('Reschedule all-day or recurring meetings directly in Bigin.')
  if (!input.version || input.version !== event.Modified_Time || input.ownerId !== event.Owner?.id) throw new Error('This meeting changed. Refresh before rescheduling.')
  const result = await request(`Events/${input.id}`, 'PUT', { data: [{ id: input.id, Start_DateTime: start, End_DateTime: end }], trigger: [] })
  if (result.data?.[0]?.code !== 'SUCCESS') throw new Error('Bigin did not confirm rescheduling. Refresh before retrying.')
  const saved = (await request(`Events/${input.id}`)).data?.[0]
  if (Date.parse(saved?.Start_DateTime) !== Date.parse(start) || Date.parse(saved?.End_DateTime) !== Date.parse(end)) throw new Error('Bigin saved different meeting times. Refresh before retrying.')
  let warning
  if (saved.Related_To?.id && ['Deals', 'Pipelines'].includes(saved.$related_module || saved.$se_module)) {
    try {
      const dealId = saved.Related_To.id
      const update = await request(`Pipelines/${dealId}`, 'PUT', { data: [{ id: dealId, Evaluation_date_and_hour: saved.Start_DateTime }], trigger: [] })
      if (update.data?.[0]?.code !== 'SUCCESS') throw new Error('Date update was not confirmed.')
      const deal = (await request(`Pipelines/${dealId}`)).data?.[0]
      if (Date.parse(deal?.Evaluation_date_and_hour) !== Date.parse(start)) throw new Error('Date readback differs.')
    } catch { warning = 'Meeting rescheduled, but Evaluation date and hour in Bigin could not be verified. Refresh and save the same time again to retry.' }
  }
  return { rescheduled: true, warning }
}

import { fullCalendarViewers, formsEmails } from './calendar.mjs'
import { biginRequest, getFormMetadata } from './submissions.mjs'
import { getBiginUsers } from './teams.mjs'
import { easternInstant } from './calendar-blocks.mjs'

function taskAccess(actor, agents) {
  const login = actor?.email?.trim().toLowerCase() || ''
  const email = formsEmails[login] || login
  let own = agents.filter(u => u.email?.trim().toLowerCase() === email && email)
  if (!own.length && login.endsWith('@dharma.com') && !formsEmails[login]) {
    const matches = agents.filter(u => u.name?.trim().split(/\s+/)[0].toLowerCase() === login.split('@')[0])
    if (matches.length === 1) own = matches
  }
  return { canViewAll: fullCalendarViewers.has(email), own }
}

function classificationField(pipeline) {
  const field = pipeline?.fields.find(f => f.api_name === 'Lead_Classification' && f.data_type === 'picklist')
  if (!field) throw new Error('Lead Classification dropdown is unavailable in this pipeline.')
  return field
}
const options = field => (field.pick_list_values || []).filter(v => v.actual_value && v.actual_value !== '-None-').map(v => ({ value: v.actual_value, label: v.display_value || v.actual_value }))
const clean = value => !value || value === '-None-' ? '' : value

export async function listTasks(date, ownerId, actor, request = biginRequest, metadata = getFormMetadata, users = getBiginUsers) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) throw new Error('Choose a valid evaluation date.')
  const [meta, agents] = await Promise.all([metadata(request), users(request)])
  const access = taskAccess(actor, agents)
  const visibleAgents = access.canViewAll ? agents : access.own
  const selectedOwner = access.canViewAll ? ownerId || '' : access.own[0]?.id || ''
  if (access.canViewAll && selectedOwner && !agents.some(u => u.id === selectedOwner)) throw new Error('Choose an active Bigin agent.')
  if (!access.canViewAll && !access.own.length) return { date, ownerId: '', agents: [], deals: [], canViewAll: false }
  const next = new Date(`${date}T12:00:00Z`); next.setUTCDate(next.getUTCDate() + 1)
  const start = easternInstant(`${date}T00:00`), end = easternInstant(`${next.toISOString().slice(0,10)}T00:00`)
  const criteria = `(Evaluation_date_and_hour:between:${start},${end})`
  const deals = []
  for (let page = 1; ; page++) {
    const result = await request(`Pipelines/search?${new URLSearchParams({ criteria, fields: 'Deal_Name,Contact_Name,Email,Owner,Agent_Lead_Management,Pipeline,Evaluation_date_and_hour,Lead_Classification,Modified_Time', per_page: '200', page: String(page) })}`)
    for (const d of result.data || []) {
      const pipeline = meta.pipelines.find(p => p.id === (d.Pipeline?.id || d.Layout?.id))
      const evaluation = Date.parse(d.Evaluation_date_and_hour)
      if (!pipeline || evaluation < Date.parse(start) || evaluation >= Date.parse(end) || !Number.isFinite(evaluation) || (selectedOwner && d.Owner?.id !== selectedOwner)) continue
      deals.push({ id: d.id, name: d.Contact_Name?.name || d.Deal_Name, dealName: d.Deal_Name, email: d.Email || '', contactId: d.Contact_Name?.id, evaluationTime: d.Evaluation_date_and_hour, pipeline: pipeline.name, owner: d.Owner?.name || '', bookedBy: typeof d.Agent_Lead_Management === 'object' ? d.Agent_Lead_Management?.name || '' : String(d.Agent_Lead_Management || ''), classification: clean(d.Lead_Classification), options: options(classificationField(pipeline)), version: d.Modified_Time })
    }
    if (!result.info?.more_records) break
    if (page >= 10) throw new Error('Too many deals for this evaluation day. The list cannot be loaded completely.')
  }
  const ids = [...new Set(deals.map(d => d.contactId).filter(Boolean))]
  const contacts = new Map()
  for (let i=0; i<ids.length; i+=100) {
    const result = await request(`Contacts?${new URLSearchParams({ ids: ids.slice(i,i+100).join(','), fields: 'Full_Name,First_Name,Last_Name,Email' })}`)
    for (const c of result.data || []) contacts.set(c.id,c)
  }
  for (const d of deals) { const c=contacts.get(d.contactId); if(c) { d.email=c.Email || d.email; d.name=c.Full_Name || [c.First_Name,c.Last_Name].filter(Boolean).join(' ') || d.name } }
  return { date, ownerId: selectedOwner, agents: visibleAgents, canViewAll: access.canViewAll, deals: deals.sort((a,b)=>Date.parse(a.evaluationTime)-Date.parse(b.evaluationTime)) }
}

export async function updateTask(input, request = biginRequest, metadata = getFormMetadata, actor, users = getBiginUsers) {
  if (typeof input.id !== 'string' || !/^\d+$/.test(input.id)) throw new Error('Choose a valid deal.')
  const [result, meta] = await Promise.all([request(`Pipelines/${input.id}`), metadata(request)])
  const current = result.data?.[0]
  const access = taskAccess(actor, await users(request))
  if (!access.canViewAll && !access.own.some(u => u.id === current?.Owner?.id)) throw new Error('You can only update your own deals.')
  const pipeline = meta.pipelines.find(p=>p.id === (current?.Pipeline?.id || current?.Layout?.id))
  const field = classificationField(pipeline)
  if (!current || typeof input.version !== 'string' || input.version !== current.Modified_Time) throw new Error('This deal changed. Fetch the list again before saving.')
  if (typeof input.classification !== 'string' || (input.classification !== '' && !options(field).some(o=>o.value === input.classification))) throw new Error('Choose an available Lead Classification or blank.')
  const saved = await request('Pipelines', 'PUT', { data: [{ id: input.id, [field.api_name]: input.classification || null }], trigger: [] })
  if (saved.data?.[0]?.code !== 'SUCCESS') throw new Error('Bigin could not save Lead Classification.')
  const fresh = (await request(`Pipelines/${input.id}`)).data?.[0]
  if (!fresh || clean(fresh[field.api_name]) !== input.classification) throw new Error('The saved value could not be verified. Fetch the list again before retrying.')
  return { classification: clean(fresh[field.api_name]), version: fresh.Modified_Time }
}

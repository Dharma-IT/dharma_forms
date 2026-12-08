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

const noShow = value => /^no[\s-]*show$/i.test(value || '')
const noShowTitle = 'Dharma Forms: marked No Show'
const easternDate = value => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(value))
async function noShowSince(id, request) {
  const dates = []
  for (let page = 1; ; page++) {
    const result = await request(`Pipelines/${id}/Notes?${new URLSearchParams({page:String(page),per_page:'200'})}`)
    for (const note of result.data || []) if (note.Note_Title === noShowTitle && Number.isFinite(Date.parse(note.Note_Content))) dates.push(note.Note_Content)
    if (!result.info?.more_records) break
    if (page >= 10) throw new Error('No Show history is too large to load completely.')
  }
  return dates.sort((a,b)=>Date.parse(b)-Date.parse(a))[0]
}

export async function listTasks(date, ownerId, actor, request = biginRequest, metadata = getFormMetadata, users = getBiginUsers, view = 'general', now = new Date()) {
  if (!['general', 'no-show'].includes(view)) throw new Error('Choose a valid task view.')
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) throw new Error('Choose a valid evaluation date.')
  const [meta, agents] = await Promise.all([metadata(request), users(request)])
  const access = taskAccess(actor, agents)
  const visibleAgents = access.canViewAll ? agents : access.own
  const selectedOwner = access.canViewAll ? ownerId || '' : access.own[0]?.id || ''
  if (access.canViewAll && selectedOwner && !agents.some(u => u.id === selectedOwner)) throw new Error('Choose an active Bigin agent.')
  if (!access.canViewAll && !access.own.length) return { date, ownerId: '', agents: [], deals: [], canViewAll: false }
  const next = new Date(`${date}T12:00:00Z`); next.setUTCDate(next.getUTCDate() + 1)
  const start = easternInstant(`${date}T00:00`), end = easternInstant(`${next.toISOString().slice(0,10)}T00:00`)
  const noShowValues = [...new Set(meta.pipelines.flatMap(p => options(classificationField(p)).filter(o => noShow(o.value) || noShow(o.label)).map(o => o.value)))]
  if (view === 'no-show' && !noShowValues.length) return { date, ownerId: selectedOwner, agents: visibleAgents, canViewAll: access.canViewAll, deals: [] }
  const clauses = noShowValues.map(value => `(Lead_Classification:equals:${value})`)
  const criteria = view === 'no-show' ? clauses.reduce((a,b)=>`(${a}or${b})`) : `(Evaluation_date_and_hour:between:${start},${end})`
  const deals = []
  for (let page = 1; ; page++) {
    const result = await request(`Pipelines/search?${new URLSearchParams({ criteria, fields: 'Deal_Name,Contact_Name,Email,Owner,Agent_Lead_Management,Pipeline,Evaluation_date_and_hour,Lead_Classification,Modified_Time', per_page: '200', page: String(page) })}`)
    for (const d of result.data || []) {
      const pipeline = meta.pipelines.find(p => p.id === (d.Pipeline?.id || d.Layout?.id))
      const evaluation = Date.parse(d.Evaluation_date_and_hour)
      if (!pipeline || (selectedOwner && d.Owner?.id !== selectedOwner)) continue
      if (view === 'general' && (evaluation < Date.parse(start) || evaluation >= Date.parse(end) || !Number.isFinite(evaluation))) continue
      let markedAt
      if (view === 'no-show') {
        if (!noShowValues.includes(d.Lead_Classification)) continue
        markedAt = await noShowSince(d.id, request)
        if (!markedAt || easternDate(markedAt) >= date || easternDate(markedAt) >= easternDate(now)) continue
      }
      deals.push({ markedAt, id: d.id, name: d.Contact_Name?.name || d.Deal_Name, dealName: d.Deal_Name, email: d.Email || '', contactId: d.Contact_Name?.id, evaluationTime: d.Evaluation_date_and_hour, pipeline: pipeline.name, owner: d.Owner?.name || '', bookedBy: typeof d.Agent_Lead_Management === 'object' ? d.Agent_Lead_Management?.name || '' : String(d.Agent_Lead_Management || ''), classification: clean(d.Lead_Classification), options: options(classificationField(pipeline)), version: d.Modified_Time })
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

export async function addClassificationAuditNote(before, after, actor, pipeline, request = biginRequest, now = new Date()) {
  if (clean(before.Lead_Classification) === clean(after.Lead_Classification)) return null
  try {
    if (!actor?.id || !actor?.email) throw new Error('Missing authenticated staff identity.')
    const format = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', dateStyle: 'long', timeStyle: 'long' })
    const timestamp = value => value && Number.isFinite(Date.parse(value)) ? format.format(new Date(value)) : 'Not available in Bigin'
    const response = await request(`Pipelines/${after.id}/Notes`, 'POST', { data: [{
      Note_Title: `Updated by: ${actor.email}`.slice(0,255),
      Note_Content: [
        'DEAL UPDATE AUDIT',
        `Deal: ${after.Deal_Name || before.Deal_Name || '(unnamed deal)'}`,
        `Deal ID: ${after.id}`,
        `Pipeline: ${pipeline}`,
        `Deal created: ${timestamp(after.Created_Time || before.Created_Time)}`,
        `Deal edited: ${timestamp(now.toISOString())}`,
        '', 'CHANGES',
        `Lead Classification: ${clean(before.Lead_Classification) || '(empty)'} -> ${clean(after.Lead_Classification) || '(empty)'}`,
        '', 'Source: Tasks app',
        `Signed-in account ID: ${actor.id}`,
      ].join('\n'),
    }] })
    if (response.data?.[0]?.code !== 'SUCCESS') throw new Error('Note creation was not confirmed.')
    return null
  } catch {
    return 'Lead Classification was saved, but the audit note could not be added to Bigin. Check the Notes permissions on the Bigin connection. Do not repeat the deal update.'
  }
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
  const auditWarning = await addClassificationAuditNote(current, fresh, actor, pipeline.name, request)
  if (noShow(input.classification) && (!noShow(current[field.api_name]) || !await noShowSince(input.id, request))) {
    const note = await request(`Pipelines/${input.id}/Notes`, 'POST', { data: [{ Note_Title: noShowTitle, Note_Content: new Date().toISOString() }], trigger: [] })
    if (note.data?.[0]?.code !== 'SUCCESS') throw new Error('Classification saved, but No Show follow-up tracking failed. Fetch the deal and save No Show again to retry.')
  }
  return { classification: clean(fresh[field.api_name]), version: fresh.Modified_Time, auditWarning }
}

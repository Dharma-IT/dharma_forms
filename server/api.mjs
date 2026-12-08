import { listTasks, updateTask } from './tasks.mjs'
import { createServer } from 'node:http'
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { createSubmission, getFormMetadata } from './submissions.mjs'
import { timingSafeEqual, createHash as hash } from 'node:crypto'
import { getMembers, getBiginUsers, changeMember, setMemberBlocked, assertBookableMembers } from './teams.mjs'
import { authenticate, publicAuthConfig } from './supabase.mjs'
import { reconcileBooking } from './automatic-meetings.mjs'
import { getCalendar, cancelCalendarMeeting, rescheduleCalendarMeeting } from './calendar.mjs'
import { listCalendarBlocks, changeCalendarBlock } from './calendar-blocks.mjs'
import { extendOutOfOffice } from './out-of-office.mjs'
import { getStageProducts, searchStageClients, getStageClient, getStageDeal, updateStageDeal, changeStageDealOwner, getDealCreationOptions, createStageDeal } from './stage.mjs'

const directory = new URL('../.bigin-submissions/', import.meta.url)
await mkdir(directory, { recursive: true })
// Exact frontend origins only; include the production Vercel URL in Render.
const allowedOrigins = new Set([
  'http://127.0.0.1:5173',
  'http://localhost:5173',
  'http://127.0.0.1:3001',
  ...(process.env.ALLOWED_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean),
])
const pending = new Set()
let failedPins = 0
let pinWindow = Date.now()
const server = createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'no-store')
  const reply = (status, body) => { res.statusCode = status; res.end(JSON.stringify(body)) }
  try {
    if (req.method === 'GET' && req.url === '/api/auth/config') return reply(200, publicAuthConfig())
    const user = await authenticate(req.headers.authorization)
    if (!user) return reply(401, { error: 'Sign in to continue.' })
    const url = new URL(req.url, 'http://localhost')
    if (req.method === 'GET' && url.pathname === '/api/tasks') return reply(200, await listTasks(url.searchParams.get('date'), url.searchParams.get('owner'), user, undefined, undefined, undefined, url.searchParams.get('view') || 'general'))
    const task = url.pathname.match(/^\/api\/tasks\/deals\/(\d+)$/)
    if (req.method === 'PATCH' && task) {
      if (req.headers.origin && !allowedOrigins.has(req.headers.origin)) return reply(403, { error: 'Origin not allowed' })
      if (!req.headers['content-type']?.startsWith('application/json')) return reply(415, { error: 'JSON required' })
      let raw = ''
      for await (const chunk of req) { raw += chunk; if (raw.length > 8000) return reply(413, { error: 'Request too large' }) }
      return reply(200, await updateTask({ ...JSON.parse(raw), id: task[1] }, undefined, undefined, user))
    }
    if (url.pathname.startsWith('/api/stage/')) {
      if (req.method === 'GET' && url.pathname === '/api/stage/creation-options') return reply(200, { pipelines: await getDealCreationOptions() })
      if (req.method === 'POST' && url.pathname === '/api/stage/deals') {
        if (req.headers.origin && !allowedOrigins.has(req.headers.origin)) return reply(403, { error: 'Origin not allowed' })
        if (!req.headers['content-type']?.startsWith('application/json')) return reply(415, { error: 'JSON required' })
        const key = req.headers['idempotency-key']
        if (typeof key !== 'string' || !/^[a-f0-9-]{36}$/.test(key)) return reply(400, { error: 'A valid creation key is required' })
        const lock = `deal:${user.id}:${key}`
        if (pending.has(lock)) return reply(409, { error: 'This deal is already being created. Please wait.' })
        let raw = ''
        for await (const chunk of req) { raw += chunk; if (raw.length > 8000) return reply(413, { error: 'Request too large' }) }
        const input = JSON.parse(raw)
        const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex')
        const file = new URL(`deal-${createHash('sha256').update(lock).digest('hex')}.json`, directory)
        pending.add(lock)
        try {
          let progress
          try { progress = JSON.parse(await readFile(file, 'utf8')) } catch (error) { if (error.code !== 'ENOENT') throw error; progress = { fingerprint } }
          if (progress.fingerprint !== fingerprint) return reply(409, { error: 'This creation key belongs to different details.' })
          const save = value => writeFile(file, JSON.stringify(value), { mode: 0o600 })
          return reply(200, { deal: await createStageDeal(input, progress, undefined, undefined, undefined, save) })
        } finally { pending.delete(lock) }
      }
      if (req.method === 'GET' && url.pathname === '/api/stage/users') return reply(200, { users: await getBiginUsers() })
      if (req.method === 'GET' && url.pathname === '/api/stage/products') return reply(200, { products: await getStageProducts() })
      if (req.method === 'GET' && url.pathname === '/api/stage/search') return reply(200, await searchStageClients(url.searchParams.get('q')))
      const client = url.pathname.match(/^\/api\/stage\/clients\/(\d+)$/)
      if (req.method === 'GET' && client) return reply(200, await getStageClient(client[1]))
      const ownerChange = url.pathname.match(/^\/api\/stage\/deals\/(\d+)\/owner$/)
      const deal = url.pathname.match(/^\/api\/stage\/deals\/(\d+)$/)
      if (req.method === 'GET' && deal) return reply(200, { deal: await getStageDeal(deal[1]) })
      if (req.method === 'PATCH' && (deal || ownerChange)) {
        if (req.headers.origin && !allowedOrigins.has(req.headers.origin)) return reply(403, { error: 'Origin not allowed' })
        if (!req.headers['content-type']?.startsWith('application/json')) return reply(415, { error: 'JSON required' })
        let raw = ''
        for await (const chunk of req) { raw += chunk; if (raw.length > 16000) return reply(413, { error: 'Request too large' }) }
        const input = { ...JSON.parse(raw), id: (ownerChange || deal)[1] }
        return reply(200, { deal: await (ownerChange ? changeStageDealOwner(input, undefined, undefined, undefined, user) : updateStageDeal(input, undefined, undefined, undefined, user)) })
      }
      return reply(404, { error: 'Not found' })
    }
    const bookingStatus = url.pathname.match(/^\/api\/bigin\/submissions\/([a-f0-9-]{36})\/meeting$/)
    if (req.method === 'GET' && bookingStatus) {
      const progress = JSON.parse(await readFile(new URL(`${bookingStatus[1]}.json`, directory), 'utf8'))
      return reply(200, { complete: Boolean(progress.meetingWatch?.complete), status: progress.meetingWatch?.status || 'Waiting for the confirmed booking in Bigin.' })
    }
    const cancelMeeting = url.pathname.match(/^\/api\/calendar\/meetings\/(\d+)$/)
    if (['DELETE', 'PATCH'].includes(req.method) && cancelMeeting) {
      if (req.headers.origin && !allowedOrigins.has(req.headers.origin)) return reply(403, { error: 'Origin not allowed' })
      if (!req.headers['content-type']?.startsWith('application/json')) return reply(415, { error: 'JSON required' })
      let raw = ''
      for await (const chunk of req) { raw += chunk; if (raw.length > 8000) return reply(413, { error: 'Request too large' }) }
      return reply(200, await (req.method === 'PATCH' ? rescheduleCalendarMeeting : cancelCalendarMeeting)({ ...JSON.parse(raw), id: cancelMeeting[1] }, undefined, undefined, user))
    }
    if (req.method === 'GET' && url.pathname.replace(/\/$/, '') === '/api/calendar') {
      return reply(200, await getCalendar(url.searchParams.get('date'), user))
    }
    if (req.method === 'GET' && req.url === '/api/teams') {
      const members = await getMembers()
      return reply(200, { members })
    }
    if (req.url?.startsWith('/api/manage-team')) {
      const managementPin = process.env.MANAGE_TEAM_PIN
      if (!managementPin || !/^\d{4,12}$/.test(managementPin)) return reply(503, { error: 'Team management is unavailable. Configure MANAGE_TEAM_PIN on the server.' })
      if (Date.now() - pinWindow > 60000) { failedPins = 0; pinWindow = Date.now() }
      if (failedPins >= 10) return reply(429, { error: 'Too many PIN attempts. Try again in a minute.' })
      const provided = hash('sha256').update(String(req.headers['x-management-pin'] || '')).digest()
      const expected = hash('sha256').update(managementPin).digest()
      if (!timingSafeEqual(provided, expected)) { failedPins++; return reply(401, { error: 'Incorrect PIN.' }) }
      if (req.method === 'GET' && req.url === '/api/manage-team') return reply(200, { members: await getMembers() })
      if (req.method === 'GET' && req.url === '/api/manage-team/users') return reply(200, { users: await getBiginUsers() })
      if (req.method === 'GET' && url.pathname === '/api/manage-team/calendar-blocks') {
        const ownerId = url.searchParams.get('ownerId')
        if (!ownerId || !/^\d+$/.test(ownerId)) return reply(400, { error: 'Select a calendar member.' })
        return reply(200, { blocks: await listCalendarBlocks(undefined, async () => (await getMembers()).filter(member => member.id === ownerId)) })
      }
      if (['POST', 'DELETE', 'PATCH'].includes(req.method) && req.url === '/api/manage-team/calendar-blocks') {
        if (req.headers.origin && !allowedOrigins.has(req.headers.origin)) return reply(403, { error: 'Origin not allowed' })
        if (!req.headers['content-type']?.startsWith('application/json')) return reply(415, { error: 'JSON required' })
        let raw = ''
        for await (const chunk of req) { raw += chunk; if (raw.length > 8000) return reply(413, { error: 'Request too large' }) }
        return reply(200, { blocks: await changeCalendarBlock(JSON.parse(raw), req.method === 'PATCH' ? 'update' : req.method === 'DELETE') })
      }
      if (['PUT', 'DELETE', 'PATCH'].includes(req.method) && req.url === '/api/manage-team') {
        if (req.headers.origin && !allowedOrigins.has(req.headers.origin)) return reply(403, { error: 'Origin not allowed' })
        if (!req.headers['content-type']?.startsWith('application/json')) return reply(415, { error: 'JSON required' })
        let raw = ''
        for await (const chunk of req) { raw += chunk; if (raw.length > 8000) return reply(413, { error: 'Request too large' }) }
        const input = JSON.parse(raw)
        return reply(200, { members: req.method === 'PATCH' ? await setMemberBlocked(input) : await changeMember(input, req.method === 'DELETE') })
      }
      return reply(404, { error: 'Not found' })
    }
    if (req.method === 'GET' && req.url === '/api/bigin/options') {
      const metadata = await getFormMetadata()
      return reply(200, { pipelines: metadata.pipelines.map(({ id, name, subPipelines, stages, fields }) => ({ id, name, subPipelines, stages, channels: fields.find(f => f.api_name === 'Channel')?.pick_list_values?.map(v => v.actual_value).filter(v => v !== '-None-') || [], sources: fields.find(f => f.api_name === 'Lead_Source' || f.field_label === 'Source')?.pick_list_values?.map(v => v.actual_value).filter(v => v !== '-None-') || [] })) })
    }
    if (req.method !== 'POST' || req.url !== '/api/bigin/submissions') return reply(404, {error:'Not found'})
    if (req.headers.origin && !allowedOrigins.has(req.headers.origin)) return reply(403,{error:'Origin not allowed'})
    if (!req.headers['content-type']?.startsWith('application/json')) return reply(415,{error:'JSON required'})
    const key = req.headers['idempotency-key']
    if (typeof key !== 'string' || !/^[a-f0-9-]{36}$/.test(key)) return reply(400,{error:'A valid submission key is required'})
    if (pending.has(key)) return reply(409,{error:'This submission is already processing. Please wait.'})
    let raw = ''
    for await (const chunk of req) { raw += chunk; if (raw.length > 16000) return reply(413,{error:'Request too large'}) }
    const details = JSON.parse(raw)
    // This booking form always creates deals at the evaluation scheduling stage.
    details.stage = 'Evaluation Scheduled'
    const members = await getMembers()
    assertBookableMembers(members, details)
    const fingerprint = createHash('sha256').update(JSON.stringify(details)).digest('hex')
    const file = new URL(`${key}.json`, directory)
    pending.add(key)
    try {
      let progress
      try { progress = JSON.parse(await readFile(file,'utf8')) } catch(error) { if(error.code !== 'ENOENT') throw error; progress = {fingerprint, meetingWatch: { ownerId: details.host, started: new Date().toISOString() }} }
      if(progress.fingerprint !== fingerprint) return reply(409,{error:'This submission key belongs to different details. Refresh before starting another booking.'})
      if(progress.dealId) return reply(200,{contactId:progress.contactId,dealId:progress.dealId,contactReused:progress.contactReused})
      if(progress.dealAttempted) return reply(409,{error:'A previous deal save may have completed. Check Bigin before starting another submission.'})
      const save = value => writeFile(file,JSON.stringify(value),{mode:0o600})
      const bookingAgent = members.find(member => member.team === 'agents' && member.id === details.agent)
      const result = await createSubmission(details,progress,undefined,undefined,save,bookingAgent.name)
      reply(200,result)
    } finally { pending.delete(key) }
  } catch(error) { reply(400,{error: error instanceof SyntaxError ? 'Invalid JSON request' : error.message}) }
})
const port = Number(process.env.PORT || 3001)
server.listen(port, '0.0.0.0', () => {
  console.log(`Bigin API listening on port ${port}`)
})
let extendingOutOfOffice = false
async function maintainOutOfOffice() {
  if (extendingOutOfOffice) return
  extendingOutOfOffice = true
  try { const created = await extendOutOfOffice(); if (created) console.log(`Extended out-of-office coverage: ${created} calendar blocks.`) }
  catch (error) { console.error('Could not extend out-of-office coverage:', error.message) }
  finally { extendingOutOfOffice = false }
}
// Production maintains the daily schedule; local previews do not write blocks.
if (process.env.RENDER) {
  void maintainOutOfOffice()
  setInterval(maintainOutOfOffice, 12 * 60 * 60 * 1000).unref()
}

let reconcilingMeetings = false
async function maintainBookingMeetings() {
  if (reconcilingMeetings) return
  reconcilingMeetings = true
  try {
    const receipts = []
    for (const name of await readdir(directory)) {
      if (!/^[a-f0-9-]{36}\.json$/.test(name) || pending.has(name.slice(0, -5))) continue
      try { receipts.push({ name, progress: JSON.parse(await readFile(new URL(name, directory), 'utf8')) }) }
      catch (error) { console.error('Could not read booking receipt:', error.message) }
    }
    for (const { name, progress } of receipts) {
      const key = name.slice(0, -5)
      if (pending.has(key)) continue
      pending.add(key)
      try {
        if (await reconcileBooking(progress, receipts.map(receipt => receipt.progress))) {
          await writeFile(new URL(name, directory), JSON.stringify(progress), { mode: 0o600 })
        }
      } catch (error) {
        console.error('Could not automatically connect booking:', error.message)
        if (progress.meetingWatch) {
          progress.meetingWatch.status = 'Appointment connection is delayed. Retrying automatically.'
          try { await writeFile(new URL(name, directory), JSON.stringify(progress), { mode: 0o600 }) }
          catch (saveError) { console.error('Could not save booking retry:', saveError.message) }
        }
      } finally { pending.delete(key) }
    }
  } finally { reconcilingMeetings = false }
}
// Runs independently of the browser, including after the booking tab closes.
void maintainBookingMeetings().catch(error => console.error('Booking reconciliation failed:', error.message))
setInterval(() => { void maintainBookingMeetings().catch(error => console.error('Booking reconciliation failed:', error.message)) }, 30000).unref()

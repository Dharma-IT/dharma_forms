import { useEffect, useRef, useState } from 'react'
import { tasksConstructionGate } from './tasks-access'
import { authenticatedFetch } from './auth'
import './Tasks.css'

const views = [
  { id: 'general', label: 'General View', description: 'An overview of agent tasks and follow-ups.' },
  { id: 'no-show', label: 'No Show', description: 'Follow-ups for clients who missed their appointment.' },
] as const

type TaskDeal = { id: string; name: string; dealName: string; email: string; evaluationTime: string; pipeline: string; owner: string; bookedBy: string; classification: string; options: { value: string; label: string }[]; version: string }
type TaskData = { canViewAll: boolean; deals: TaskDeal[]; agents: { id: string; name: string }[]; ownerId: string }
const easternDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const evaluationDate = (value: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(value))
async function taskApi(path: string, init?: RequestInit) {
  const response = await authenticatedFetch(`/api/tasks${path}`, init)
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'Unable to load tasks.')
  return data
}
function GeneralView({ view = 'general' }: { view?: 'general' | 'no-show' }) {
  const [date, setDate] = useState(easternDay)
  const [owner, setOwner] = useState<string | null>(null)
  const [data, setData] = useState<TaskData | null>(null)
  const [applied, setApplied] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState<string[]>([])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    const refresh = () => {
      setLoading(true); setError('')
      taskApi(`?${new URLSearchParams({ date: easternDay(), view })}`, { signal: controller.signal }).then(value => { if (!controller.signal.aborted) { setData(value); setOwner(value.ownerId); setApplied(value.date) } }).catch(reason => { if (!controller.signal.aborted) setError(reason.message) }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    }
    refresh()
    const onFocus = () => { if (view === 'no-show') refresh() }
    window.addEventListener('focus', onFocus)
    return () => { controller.abort(); window.removeEventListener('focus', onFocus) }
  }, [view])
  async function load() {
    setLoading(true); setError(''); setNotice(''); setData(current => current ? { ...current, deals: [] } : null); setApplied('')
    try { const value = await taskApi(`?${new URLSearchParams({ date, view, ...(owner === null ? {} : { owner }) })}`); setData(value); setOwner(value.ownerId); setApplied(date) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to load tasks.') }
    finally { setLoading(false) }
  }
  async function save(deal: TaskDeal, classification: string) {
    setSaving(current => [...current, deal.id]); setError(''); setNotice('')
    try {
      const value = await taskApi(`/deals/${deal.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version: deal.version, classification }) })
      setData(current => current ? { ...current, deals: current.deals.map(row => row.id === deal.id ? { ...row, ...value } : row).filter(row => view !== 'no-show' || /^no[\s-]*show$/i.test(row.classification)) } : null)
      setNotice(`Lead Classification saved for ${deal.name}: ${classification || 'blank'}.`)
      if (value.auditWarning) setError(value.auditWarning)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to save. Fetch the list to review Bigin before retrying.') }
    finally { setSaving(current => current.filter(id => id !== deal.id)) }
  }
  return <div className="tasks-general">
    {view === 'general' && <form className="tasks-filters" onSubmit={event => { event.preventDefault(); void load() }}>
      <label>Evaluation day (Eastern Time)<input type="date" required value={date} disabled={loading || saving.length > 0} onChange={event => setDate(event.target.value)} /></label>
      <label>Agent<select value={owner || ''} disabled={loading || saving.length > 0} onChange={event => setOwner(event.target.value)}>{data?.canViewAll && <option value="">All agents</option>}{data?.agents.map(agent => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</select></label>
      <button type="submit" disabled={loading || saving.length > 0}>{loading ? 'Loading?' : 'Fetch deals'}</button>
    </form>}
    {error && <p className="tasks-error" role="alert">{error}</p>}
    {notice && <p className="tasks-notice" role="status">{notice}</p>}
    <p className="tasks-results" role="status">{loading ? 'Loading evaluation deals...' : applied ? `${data?.deals.length || 0} deals for ${applied} / Eastern Time / New Leads and Customer Service` : view === 'no-show' ? 'Loading yesterday?s No Show evaluations...' : 'Choose a day and fetch deals.'}</p>
    {!loading && applied && !data?.deals.length && <div className="tasks-empty"><h3>No deals found</h3><p>No deals match this day and agent.</p></div>}
    {!!data?.deals.length && <div className="tasks-table-wrap"><table className="tasks-table"><thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Evaluation date &amp; time</th><th scope="col">Deal owner / Pipeline</th><th scope="col">Booked by</th><th scope="col">Lead Classification</th></tr></thead><tbody>{data.deals.map(deal => <tr key={deal.id}><td><strong>{deal.name}</strong><small>{deal.dealName}</small></td><td>{deal.email ? <a href={`mailto:${deal.email}`}>{deal.email}</a> : 'No email'}</td><td><time dateTime={deal.evaluationTime}>{evaluationDate(deal.evaluationTime)}</time></td><td>{deal.owner}<small>{deal.pipeline}</small></td><td>{deal.bookedBy || 'Not set'}</td><td><select aria-label={`Lead Classification for ${deal.dealName} (${deal.id})`} value={deal.classification} disabled={loading || saving.includes(deal.id)} onChange={event => void save(deal, event.target.value)}><option value="">Blank</option>{deal.classification && !deal.options.some(option => option.value === deal.classification) && <option value={deal.classification}>{deal.classification}</option>}{deal.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>{saving.includes(deal.id) && <small role="status">Saving...</small>}</td></tr>)}</tbody></table></div>}
    <p className="tasks-results">Classification changes save directly to Bigin. Select Blank to clear a value.</p>
  </div>
}

export default function Tasks() {
  const [unlocked, setUnlocked] = useState(false)
  return tasksConstructionGate.enabled && !unlocked
    ? <TasksConstructionGate onUnlock={() => setUnlocked(true)} />
    : <TasksWorkspace />
}

function TasksConstructionGate({ onUnlock }: { onUnlock: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  return <main className="tasks-construction-page"><dialog ref={dialog} className="tasks-construction-dialog" aria-labelledby="tasks-construction-title" aria-describedby="tasks-construction-description" onCancel={event => event.preventDefault()}>
    <div className="tasks-construction-symbol" aria-hidden="true"><svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10 36 22 9h4l12 27M16 24h16M12 32h24M7 39h34"/><path d="M20 16h8"/></svg></div>
    <span className="tasks-construction-eyebrow">TASKS / EARLY ACCESS</span><h1 id="tasks-construction-title">Under construction</h1><p id="tasks-construction-description">We're putting the finishing touches on Tasks. Enter the setup PIN to take a look inside.</p>
    <form onSubmit={event => { event.preventDefault(); if (pin === tasksConstructionGate.pin) { onUnlock() } else { setError('Incorrect PIN. Please try again.'); setPin(''); input.current?.focus() } }}>
      <label htmlFor="tasks-setup-pin">Setup PIN</label><input ref={input} id="tasks-setup-pin" type="password" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} required autoFocus autoComplete="off" value={pin} aria-invalid={!!error} aria-describedby={error ? 'tasks-pin-error' : undefined} onChange={event => { setPin(event.target.value.replace(/\D/g, '')); setError('') }} />
      {error && <p id="tasks-pin-error" className="tasks-error" role="alert">{error}</p>}
      <button type="submit">Enter Tasks <span aria-hidden="true">&rarr;</span></button>
    </form><a href="/">Back to booking page</a>
  </dialog></main>
}

function TasksWorkspace() {
  const [selected, setSelected] = useState<(typeof views)[number]['id']>('general')
  const view = views.find(item => item.id === selected)!
  return <main className="tasks-page">
    <header className="tasks-heading">
      <div className="tasks-hero-copy"><span className="tasks-hero-eyebrow"><i /> DHARMA WORKSPACE</span><h1>Tasks.<br /><em>Every follow-up matters.</em></h1><p>Your tasks, appointments, and next conversations. All in one place.</p><div className="tasks-hero-tags"><span>Daily task workspace</span><span>Eastern Time</span></div></div>
      <div className="tasks-hero-art" aria-hidden="true">
        <div className="tasks-orbit tasks-orbit-outer" /><div className="tasks-orbit tasks-orbit-inner" />
        <div className="tasks-checklist"><div className="tasks-checklist-top"><span>TODAY'S MOMENTUM</span><i /><i /><i /></div><div className="tasks-checklist-title">One step closer.</div><div className="tasks-illustrated-row"><span className="tasks-check tasks-check-one"><svg viewBox="0 0 24 24"><path d="m5 12 4 4 10-10" /></svg></span><span><b /><i /></span></div><div className="tasks-illustrated-row"><span className="tasks-check tasks-check-two"><svg viewBox="0 0 24 24"><path d="m5 12 4 4 10-10" /></svg></span><span><b /><i /></span></div><div className="tasks-illustrated-row"><span className="tasks-check tasks-check-three"><svg viewBox="0 0 24 24"><path d="m5 12 4 4 10-10" /></svg></span><span><b /><i /></span></div><div className="tasks-art-progress"><span /></div></div>
        <div className="tasks-float-badge tasks-badge-check"><svg viewBox="0 0 24 24" fill="none"><path d="m5 12 4 4 10-10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg></div><div className="tasks-float-badge tasks-badge-calendar"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="4" y="5" width="16" height="16" rx="3"/><path d="M8 3v4m8-4v4M4 11h16m-11 5 2 2 4-4"/></svg></div><span className="tasks-art-caption">A little progress, every day.</span>
      </div>
    </header>
    <div className="tasks-layout">
      <aside className="tasks-sidebar"><h2>Task views</h2><nav aria-label="Task views">{views.map(item => <button key={item.id} type="button" aria-current={selected === item.id ? 'page' : undefined} onClick={() => setSelected(item.id)}><span aria-hidden="true">{item.id === 'general' ? '01' : '02'}</span>{item.label}</button>)}</nav></aside>
      <section className="tasks-content" aria-labelledby="tasks-view-title">
        <header><span className="tasks-scope">New Leads + Customer Service</span><h2 id="tasks-view-title">{view.label}</h2><p>{view.description}</p></header>
        {selected === 'no-show' && <p>Automatically shows the previous day's evaluations classified No Show, using Saturday when yesterday is Sunday, in Eastern Time. Changes made directly in Bigin are included.</p>}<GeneralView key={selected} view={selected} />
      </section>
    </div>
  </main>
}

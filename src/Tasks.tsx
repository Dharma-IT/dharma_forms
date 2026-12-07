import { useState } from 'react'
import './Tasks.css'

const views = [
  { id: 'general', label: 'General View', description: 'An overview of agent tasks and follow-ups.' },
  { id: 'no-show', label: 'No Show', description: 'Follow-ups for clients who missed their appointment.' },
] as const

export default function Tasks() {
  const [selected, setSelected] = useState<(typeof views)[number]['id']>('general')
  const view = views.find(item => item.id === selected)!
  return <main className="tasks-page">
    <header className="tasks-heading"><span>DHARMA WORKSPACE</span><h1>Tasks</h1><p>A shared place to organize your team's follow-ups.</p></header>
    <div className="tasks-layout">
      <aside className="tasks-sidebar"><h2>Task views</h2><nav aria-label="Task views">{views.map(item => <button key={item.id} type="button" aria-current={selected === item.id ? 'page' : undefined} onClick={() => setSelected(item.id)}><span aria-hidden="true">{item.id === 'general' ? '01' : '02'}</span>{item.label}</button>)}</nav></aside>
      <section className="tasks-content" aria-labelledby="tasks-view-title">
        <header><span className="tasks-scope">All agents</span><h2 id="tasks-view-title">{view.label}</h2><p>{view.description}</p></header>
        <div className="tasks-empty"><span className="tasks-empty-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2h6v2M9 10h6M9 14h6M9 18h4"/></svg></span><h3>{selected === 'general' ? 'Your task overview starts here' : 'No-show follow-ups'}</h3><p>{selected === 'general' ? 'General View is ready. Agent task lists have not been connected yet.' : 'This view is ready. Missed appointment records have not been connected yet.'}</p></div>
      </section>
    </div>
  </main>
}

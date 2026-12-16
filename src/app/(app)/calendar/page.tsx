'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Check, Plus, RotateCcw, Save, Trash2 } from 'lucide-react'
import { createClient } from '@/lib/supabase'
import { RECURRENCE_LABEL, isInAppLink, nextOccurrence, taskState, type Recurrence, type Task } from '@/lib/calendar'
import { NAV_SECTIONS } from '@/lib/nav'
import { dateLabel, todayIso } from '@/lib/periods'
import { Badge, Button, Card, Empty, ErrorBanner, Field, Loading, PageHeader, inputCls } from '@/components/ui'

interface Person { id: string; name: string }
const SECTION_LABEL = Object.fromEntries(NAV_SECTIONS.map((s) => [s.key, s.label]))
const STATE_BADGE = { overdue: ['bad', 'Overdue'], due_soon: ['warn', 'Due soon'], upcoming: ['grey', 'Upcoming'], done: ['brand', 'Done'] } as const

export default function CalendarPage() {
  const supabase = useMemo(() => createClient(), [])
  const [tasks, setTasks] = useState<Task[] | null>(null)
  const [people, setPeople] = useState<Person[]>([])
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<Task | 'new' | null>(null)
  const [showDone, setShowDone] = useState(false)
  const [mine, setMine] = useState(false)
  const [me, setMe] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const today = todayIso()

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setMe(data.user?.id ?? null))
    supabase.from('users').select('id, full_name, email').eq('is_active', true)
      .then(({ data }) => setPeople((data ?? []).map((u) => ({ id: u.id, name: u.full_name ?? u.email }))))
  }, [supabase])
  useEffect(() => {
    supabase.from('compliance_tasks').select('*').order('due_date').then(({ data, error }) => {
      if (error) return setError(error.message)
      setTasks(data as Task[])
    })
  }, [supabase, reload])

  async function complete(t: Task) {
    const note = prompt(`Completed: ${t.title}\nNote (optional — what was done, where the evidence is):`)
    if (note === null) return
    const { error } = await supabase.from('compliance_tasks').update({ completed_at: new Date().toISOString(), completion_note: note.trim() || null }).eq('id', t.id)
    if (error) return setError(error.message)
    // A recurring task books its next occurrence.
    const next = nextOccurrence(t.due_date, t.recurrence)
    if (next) {
      const { error } = await supabase.from('compliance_tasks').insert({
        section: t.section, title: t.title, details: t.details, due_date: next, recurrence: t.recurrence, assigned_to: t.assigned_to, link: t.link,
      })
      if (error) setError(`Completed, but the next one (${dateLabel(next)}) wasn’t booked: ${error.message}`)
    }
    setReload((n) => n + 1)
  }
  async function undo(t: Task) {
    const { error } = await supabase.from('compliance_tasks').update({ completed_at: null, completion_note: null }).eq('id', t.id)
    if (error) return setError(error.message)
    setReload((n) => n + 1)
  }

  const shown = (tasks ?? []).filter((t) => (showDone || !t.completed_at) && (!mine || t.assigned_to === me))
  const byMonth = new Map<string, Task[]>()
  for (const t of shown) {
    const st = taskState(t, today)
    const k = st === 'overdue' ? 'Overdue' : st === 'done' ? `Done — ${t.due_date.slice(0, 7)}` : t.due_date.slice(0, 7)
    if (!byMonth.has(k)) byMonth.set(k, [])
    byMonth.get(k)!.push(t)
  }
  const monthTitle = (k: string) => (/^\d{4}-\d{2}$/.test(k) ? new Date(k + '-01T00:00:00Z').toLocaleDateString('en-AU', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : k)
  const nameOf = (id: string | null) => people.find((p) => p.id === id)?.name

  return (
    <div className="max-w-5xl">
      <PageHeader
        title="Compliance calendar"
        sub="Every recurring obligation in one list — ASIC/AFCA lodgements, the annual audit, PI renewal, policy reviews, IDR reporting, AML reviews. Completing a recurring task books the next one."
        actions={<Button onClick={() => setEditing('new')}><Plus size={14} /> Add task</Button>}
      />
      <ErrorBanner error={error} />
      {editing && <TaskForm task={editing === 'new' ? null : editing} people={people} onDone={() => { setEditing(null); setReload((n) => n + 1) }} onCancel={() => setEditing(null)} />}
      <div className="flex gap-4 text-sm mb-3">
        <label className="flex items-center gap-1"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Only mine</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Show completed</label>
      </div>
      {!tasks ? <Loading /> : shown.length === 0 ? <Card><Empty>No tasks{tasks.length ? ' to show' : ' yet — add the firm’s recurring obligations with “Add task”'}.</Empty></Card> : (
        <div className="space-y-4">
          {[...byMonth.entries()].map(([k, list]) => (
            <Card key={k} title={monthTitle(k)}>
              <ul className="divide-y divide-gray-100 -my-2">
                {list.map((t) => {
                  const st = taskState(t, today)
                  const [tone, label] = STATE_BADGE[st]
                  return (
                    <li key={t.id} className="py-2 flex flex-wrap items-start gap-3">
                      <div className="w-24 text-sm tabular-nums text-gray-700">{dateLabel(t.due_date)}</div>
                      <div className="flex-1 min-w-[14rem]">
                        <button className="text-left font-medium text-gray-800 hover:text-accent" onClick={() => setEditing(t)}>{t.title}</button>
                        <div className="text-xs text-gray-500 flex flex-wrap gap-x-2">
                          {t.section && <span>{SECTION_LABEL[t.section] ?? t.section}</span>}
                          {t.recurrence !== 'none' && <span>· {RECURRENCE_LABEL[t.recurrence]}</span>}
                          {nameOf(t.assigned_to) && <span>· {nameOf(t.assigned_to)}</span>}
                          {t.link && isInAppLink(t.link) && <Link className="text-accent underline" href={t.link}>Open</Link>}
                        </div>
                        {t.details && <p className="text-xs text-gray-600 mt-0.5 whitespace-pre-line">{t.details}</p>}
                        {t.completion_note && <p className="text-xs text-brand mt-0.5">Done: {t.completion_note}</p>}
                      </div>
                      <Badge tone={tone}>{label}</Badge>
                      {t.completed_at
                        ? <Button variant="secondary" onClick={() => undo(t)} title="Mark not done"><RotateCcw size={14} /></Button>
                        : <Button variant="secondary" onClick={() => complete(t)}><Check size={14} /> Done</Button>}
                    </li>
                  )
                })}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}

function TaskForm({ task, people, onDone, onCancel }: { task: Task | null; people: Person[]; onDone: () => void; onCancel: () => void }) {
  const supabase = useMemo(() => createClient(), [])
  const [f, setF] = useState({
    title: task?.title ?? '', details: task?.details ?? '', due_date: task?.due_date ?? todayIso(), recurrence: (task?.recurrence ?? 'annual') as Recurrence,
    section: task?.section ?? '', assigned_to: task?.assigned_to ?? '', link: task?.link ?? '',
  })
  const [error, setError] = useState<string | null>(null)
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }))

  async function save() {
    setError(null)
    if (!f.title.trim()) return setError('What needs doing?')
    if (f.link && !isInAppLink(f.link.trim())) return setError('The link must be a page in this app, e.g. /registers/complaints')
    const row = {
      title: f.title.trim(), details: f.details.trim() || null, due_date: f.due_date, recurrence: f.recurrence,
      section: f.section || null, assigned_to: f.assigned_to || null, link: f.link.trim() || null,
    }
    const { error } = task ? await supabase.from('compliance_tasks').update(row).eq('id', task.id) : await supabase.from('compliance_tasks').insert(row)
    if (error) return setError(error.message)
    onDone()
  }
  async function remove() {
    if (!task || !confirm('Delete this task? (Completing it keeps a record — delete only mistakes.)')) return
    const { error } = await supabase.from('compliance_tasks').delete().eq('id', task.id)
    if (error) return setError(error.message)
    onDone()
  }

  return (
    <Card className="mb-5" title={task ? 'Edit task' : 'New task'}>
      <ErrorBanner error={error} />
      <div className="grid md:grid-cols-3 gap-4">
        <div className="md:col-span-2"><Field label="Task"><input className={inputCls + ' w-full'} value={f.title} onChange={(e) => set('title', e.target.value)} /></Field></div>
        <Field label="Due"><input type="date" className={inputCls + ' w-full'} value={f.due_date} onChange={(e) => set('due_date', e.target.value)} /></Field>
        <Field label="Repeats">
          <select className={inputCls + ' w-full'} value={f.recurrence} onChange={(e) => set('recurrence', e.target.value as Recurrence)}>
            {Object.entries(RECURRENCE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <Field label="Area">
          <select className={inputCls + ' w-full'} value={f.section} onChange={(e) => set('section', e.target.value)}>
            <option value="">—</option>
            {NAV_SECTIONS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </Field>
        <Field label="Who">
          <select className={inputCls + ' w-full'} value={f.assigned_to} onChange={(e) => set('assigned_to', e.target.value)}>
            <option value="">Anyone</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        <div className="md:col-span-2"><Field label="Details"><textarea className={inputCls + ' w-full'} rows={2} value={f.details} onChange={(e) => set('details', e.target.value)} /></Field></div>
        <Field label="Where it's done (page in this app)"><input className={inputCls + ' w-full'} placeholder="/forms/audits" value={f.link} onChange={(e) => set('link', e.target.value)} /></Field>
      </div>
      <div className="mt-4 flex justify-between">
        <div>{task && <Button variant="danger" onClick={remove}><Trash2 size={14} /> Delete</Button>}</div>
        <div className="flex gap-2"><Button variant="secondary" onClick={onCancel}>Cancel</Button><Button onClick={save}><Save size={14} /> Save</Button></div>
      </div>
    </Card>
  )
}

'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { ArrowLeft, CheckCircle2, Printer, RotateCcw, Trash2 } from 'lucide-react'
import { createClient } from '@/lib/supabase'
import { formProgress, type Answers, type FieldAnswer, type FormField } from '@/lib/forms'
import { dateLabel } from '@/lib/periods'
import { useMe } from '@/lib/use-me'
import type { FormRun, FormTemplate } from '@/components/compliance/FormsHub'
import { Badge, Button, Card, ErrorBanner, Loading, Notice, PageHeader, inputCls } from '@/components/ui'

export default function FormRunPage() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const supabase = useMemo(() => createClient(), [])
  const me = useMe()
  const [run, setRun] = useState<(FormRun & { notes: string | null }) | null>(null)
  const [template, setTemplate] = useState<FormTemplate | null>(null)
  const [answers, setAnswers] = useState<Answers>({})
  const [error, setError] = useState<string | null>(null)
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'unsaved'>('saved')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    supabase.from('form_runs').select('*').eq('id', id).maybeSingle().then(async ({ data, error }) => {
      if (error) return setError(error.message)
      if (!data) return setError('Not found.')
      setRun(data)
      setAnswers(data.answers ?? {})
      const t = await supabase.from('form_templates').select('*').eq('id', data.template_id).maybeSingle()
      setTemplate(t.data as FormTemplate)
    })
  }, [supabase, id])

  const persist = useCallback(async (next: Answers) => {
    setSaveState('saving')
    const { error } = await supabase.from('form_runs').update({ answers: next }).eq('id', id)
    if (error) { setError(error.message); setSaveState('unsaved') } else setSaveState('saved')
  }, [supabase, id])

  function answer(fieldId: string, patch: Partial<FieldAnswer>) {
    setAnswers((prev) => {
      const next = { ...prev, [fieldId]: { ...prev[fieldId], ...patch, by: me?.name ?? undefined, at: new Date().toISOString() } }
      setSaveState('unsaved')
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => persist(next), 700)
      return next
    })
  }

  if (error && !run) return <ErrorBanner error={error} />
  if (!run) return <Loading />

  const def = run.definition
  const progress = formProgress(def, answers)
  const done = run.status === 'complete'
  const section = template?.section ?? 'procedures'

  async function complete() {
    if (progress.requiredMissing.length) return setError(`Still to answer: ${progress.requiredMissing.map((f) => f.label).join('; ')}`)
    if (timer.current) clearTimeout(timer.current)
    const { data, error } = await supabase.from('form_runs').update({ answers, status: 'complete' }).eq('id', id).select('*').single()
    if (error) return setError(error.message)
    setRun(data)
    setSaveState('saved')
  }
  async function reopen() {
    const { data, error } = await supabase.from('form_runs').update({ status: 'in_progress' }).eq('id', id).select('*').single()
    if (error) return setError(error.message)
    setRun(data)
  }
  async function remove() {
    if (!confirm('Delete this record?')) return
    const { error } = await supabase.from('form_runs').delete().eq('id', id)
    if (error) return setError(error.message)
    router.replace(`/forms/${section}`)
  }

  return (
    <div className="max-w-4xl">
      <Link href={`/forms/${section}`} className="inline-flex items-center gap-1 text-sm text-accent mb-3 print:hidden"><ArrowLeft size={14} /> {template?.title ?? 'Checklists'}</Link>
      <PageHeader
        title={run.title}
        sub={<>
          {template?.title}{run.definition && template?.version ? ` (v${template.version})` : ''} · started {dateLabel(run.started_at.slice(0, 10))}
          {done && run.completed_at && <> · completed {dateLabel(run.completed_at.slice(0, 10))}</>}
        </>}
        actions={
          <div className="flex gap-2 print:hidden">
            <Button variant="secondary" onClick={() => window.print()}><Printer size={14} /> Print</Button>
            {done
              ? <Button variant="secondary" onClick={reopen}><RotateCcw size={14} /> Reopen</Button>
              : <Button onClick={complete}><CheckCircle2 size={14} /> Mark complete</Button>}
            {me?.isAdmin && <Button variant="danger" onClick={remove}><Trash2 size={14} /></Button>}
          </div>
        }
      />
      <ErrorBanner error={error} />
      <div className="flex flex-wrap gap-3 items-center mb-4 text-sm print:hidden">
        <div className="flex-1 min-w-[12rem] h-2 bg-gray-200 rounded">
          <div className="h-2 bg-brand rounded" style={{ width: `${progress.total ? (100 * progress.answered) / progress.total : 0}%` }} />
        </div>
        <span>{progress.answered} of {progress.total} answered</span>
        {progress.exceptions.length > 0 && <Badge tone="warn">{progress.exceptions.length} answered “No”</Badge>}
        {!done && <span className="text-xs text-gray-500">{saveState === 'saving' ? 'Saving…' : saveState === 'unsaved' ? 'Unsaved' : 'All changes saved'}</span>}
      </div>
      {done && <div className="mb-4"><Notice>This record is complete. Reopen it to change an answer.</Notice></div>}
      {def.intro && <p className="text-sm text-gray-700 mb-4 whitespace-pre-line">{def.intro}</p>}
      <div className="space-y-4">
        {def.sections.map((s) => (
          <Card key={s.id} title={s.title}>
            {s.intro && <p className="text-sm text-gray-600 mb-3 whitespace-pre-line">{s.intro}</p>}
            <ul className="divide-y divide-gray-100 -my-2">
              {s.fields.map((f) => <FieldRow key={f.id} f={f} a={answers[f.id]} disabled={done} onChange={(p) => answer(f.id, p)} />)}
            </ul>
          </Card>
        ))}
      </div>
    </div>
  )
}

function FieldRow({ f, a, disabled, onChange }: { f: FormField; a: FieldAnswer | undefined; disabled: boolean; onChange: (p: Partial<FieldAnswer>) => void }) {
  const [showNote, setShowNote] = useState(!!a?.note)
  const v = a?.value
  const choice = (opts: { value: string; label: string }[]) => (
    <div className="flex gap-1">
      {opts.map((o) => (
        <button key={o.value} type="button" disabled={disabled} onClick={() => onChange({ value: v === o.value ? null : o.value })}
          className={'px-2.5 py-1 rounded border text-xs font-medium ' + (v === o.value
            ? o.value === 'no' ? 'bg-red-50 border-red-300 text-red-700' : 'bg-brand text-white border-brand'
            : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50')}>
          {o.label}
        </button>
      ))}
    </div>
  )
  let control: React.ReactNode
  switch (f.type) {
    case 'check':
      control = <input type="checkbox" className="h-4 w-4" disabled={disabled} checked={v === true} onChange={(e) => onChange({ value: e.target.checked })} />
      break
    case 'yesno': control = choice([{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]); break
    case 'yesno_na': control = choice([{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, { value: 'na', label: 'N/A' }]); break
    case 'choice': control = choice((f.options ?? []).map((o) => ({ value: o, label: o }))); break
    case 'longtext':
      control = <textarea className={inputCls + ' w-full'} rows={3} disabled={disabled} value={String(v ?? '')} onChange={(e) => onChange({ value: e.target.value })} />
      break
    default:
      control = <input className={inputCls + ' w-full max-w-xs'} type={f.type === 'date' ? 'date' : 'text'} disabled={disabled} value={String(v ?? '')} onChange={(e) => onChange({ value: e.target.value })} />
  }
  const wide = f.type === 'longtext'
  return (
    <li className="py-3">
      <div className={wide ? 'space-y-2' : 'flex flex-wrap gap-3 items-start'}>
        <div className="flex-1 min-w-[16rem] text-sm">
          <span className="text-gray-800">{f.label}{f.required && <span className="text-negative"> *</span>}</span>
          {f.help && <span className="block text-xs text-gray-500 mt-0.5">{f.help}</span>}
          {(f.responsible || f.timeframe) && <span className="block text-xs text-accent mt-0.5">{[f.responsible, f.timeframe].filter(Boolean).join(' · ')}</span>}
        </div>
        <div className={wide ? '' : 'flex items-center gap-2'}>
          {control}
          {!wide && !showNote && !disabled && <button type="button" className="text-xs text-accent print:hidden" onClick={() => setShowNote(true)}>+ note</button>}
        </div>
      </div>
      {(showNote || (disabled && a?.note)) && (
        <textarea className={inputCls + ' w-full mt-2 text-xs'} rows={2} placeholder="Notes / evidence" disabled={disabled}
          value={a?.note ?? ''} onChange={(e) => onChange({ note: e.target.value })} />
      )}
      {a?.at && a.by && <span className="block text-[11px] text-gray-400 mt-1">{a.by} · {new Date(a.at).toLocaleDateString('en-AU')}</span>}
    </li>
  )
}

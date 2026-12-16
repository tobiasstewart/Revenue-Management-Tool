'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { FilePlus, Pencil, Play } from 'lucide-react'
import { createClient } from '@/lib/supabase'
import { SECTION_INFO, type SectionKey } from '@/lib/documents'
import { FREQUENCY_LABEL, formProgress, nextDue, type FormDefinition, type Answers } from '@/lib/forms'
import { dateLabel, fyLabel, fyOf, todayIso } from '@/lib/periods'
import { useMe } from '@/lib/use-me'
import { Badge, Button, Card, Empty, ErrorBanner, Field, Loading, PageHeader, inputCls, tdCls, thCls } from '@/components/ui'

export interface FormTemplate {
  id: string; key: string; section: SectionKey; title: string; description: string | null
  kind: 'checklist' | 'assessment'; subject: 'firm' | 'adviser' | 'client' | 'other'
  frequency: string; version: string | null; definition: FormDefinition; is_active: boolean
}
export interface FormRun {
  id: string; template_id: string; title: string; adviser_id: string | null; household_id: string | null
  period_label: string | null; due_date: string | null; status: 'in_progress' | 'complete'
  answers: Answers; definition: FormDefinition; started_at: string; completed_at: string | null
}

const SECTION_FORMS_TITLE: Partial<Record<SectionKey, string>> = {
  audits: 'Audit checklists',
  aml: 'AML checklists',
  procedures: 'Checklists & assessments',
  cpd: 'CPD checklists',
  fsg: 'FSG checklists',
}
export const formsTitle = (s: SectionKey) => SECTION_FORMS_TITLE[s] ?? 'Checklists'

export function FormsHub({ section }: { section: SectionKey }) {
  const supabase = useMemo(() => createClient(), [])
  const me = useMe()
  const router = useRouter()
  const [templates, setTemplates] = useState<FormTemplate[] | null>(null)
  const [runs, setRuns] = useState<FormRun[]>([])
  const [advisers, setAdvisers] = useState<{ id: string; name: string }[]>([])
  const [error, setError] = useState<string | null>(null)
  const [starting, setStarting] = useState<FormTemplate | null>(null)
  const [showDone, setShowDone] = useState(false)
  const today = todayIso()

  useEffect(() => {
    supabase.from('form_templates').select('*').eq('section', section).order('title').then(async ({ data, error }) => {
      if (error) return setError(error.message)
      const t = (data ?? []) as FormTemplate[]
      setTemplates(t)
      if (t.length) {
        const r = await supabase.from('form_runs').select('id, template_id, title, adviser_id, household_id, period_label, due_date, status, answers, definition, started_at, completed_at')
          .in('template_id', t.map((x) => x.id)).order('started_at', { ascending: false })
        if (r.error) return setError(r.error.message)
        setRuns((r.data ?? []) as FormRun[])
      }
    })
    supabase.from('advisers').select('id, name').eq('is_active', true).order('name').then(({ data }) => setAdvisers(data ?? []))
  }, [supabase, section])

  async function newTemplate() {
    const title = prompt('Name of the checklist or assessment')?.trim()
    if (!title) return
    const key = `${section}-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`.slice(0, 60)
    const { data, error } = await supabase.from('form_templates').insert({
      key, section, title, kind: 'checklist', definition: { sections: [{ id: 's1', title: 'Items', fields: [] }] },
    }).select('id').single()
    if (error) return setError(error.message)
    router.push(`/forms/templates/${data.id}`)
  }

  const nameOf = (id: string | null) => advisers.find((a) => a.id === id)?.name
  const active = (templates ?? []).filter((t) => t.is_active)

  return (
    <div>
      <PageHeader
        title={formsTitle(section)}
        sub={`${SECTION_INFO[section].label}: the firm’s checklists and assessments, filled in here instead of in Word. Each completed one is kept as the record.`}
        actions={me?.isAdmin && <Button variant="secondary" onClick={newTemplate}><FilePlus size={14} /> New template</Button>}
      />
      <ErrorBanner error={error} />
      {!templates ? <Loading /> : active.length === 0 ? (
        <Card><Empty>No checklists set up here yet.{me?.isAdmin ? ' Use “New template” to add one.' : ''}</Empty></Card>
      ) : (
        <div className="grid md:grid-cols-2 gap-3 mb-6">
          {active.map((t) => {
            const mine = runs.filter((r) => r.template_id === t.id)
            const lastDone = mine.filter((r) => r.completed_at).map((r) => r.completed_at!.slice(0, 10)).sort().pop() ?? null
            const due = nextDue(t.frequency, lastDone, today)
            const open = mine.filter((r) => r.status === 'in_progress').length
            const count = t.definition.sections.reduce((n, s) => n + s.fields.length, 0)
            return (
              <div key={t.id} className="rounded-lg border border-gray-200 bg-white p-4 flex flex-col gap-2">
                <div className="flex items-start gap-2">
                  <div className="flex-1">
                    <div className="font-semibold text-gray-800">{t.title}</div>
                    {t.description && <p className="text-xs text-gray-600 mt-0.5">{t.description}</p>}
                  </div>
                  {me?.isAdmin && <Link href={`/forms/templates/${t.id}`} title="Edit template" className="text-gray-400 hover:text-accent"><Pencil size={14} /></Link>}
                </div>
                <div className="flex flex-wrap gap-2 text-xs text-gray-600 items-center">
                  <span>{count} item{count === 1 ? '' : 's'}</span>
                  <span>· {FREQUENCY_LABEL[t.frequency]}</span>
                  {t.version && <span>· v{t.version}</span>}
                  {lastDone && <span>· last completed {dateLabel(lastDone)}</span>}
                  {open > 0 && <Badge tone="blue">{open} in progress</Badge>}
                  {due && (due <= today ? <Badge tone="warn">Due{lastDone ? ` ${dateLabel(due)}` : ' — never completed'}</Badge> : <Badge tone="grey">Next due {dateLabel(due)}</Badge>)}
                </div>
                <div><Button onClick={() => setStarting(t)} disabled={count === 0}><Play size={14} /> Start</Button></div>
              </div>
            )
          })}
        </div>
      )}

      {starting && <StartRun template={starting} advisers={advisers} onClose={() => setStarting(null)} />}

      {runs.length > 0 && (
        <Card title="Records" actions={
          <label className="text-sm flex items-center gap-1"><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Show completed</label>
        }>
          <div className="overflow-x-auto -m-4">
            <table className="w-full">
              <thead><tr><th className={thCls}>Record</th><th className={thCls}>Template</th><th className={thCls}>Adviser</th><th className={thCls}>Progress</th><th className={thCls}>Status</th></tr></thead>
              <tbody>
                {runs.filter((r) => showDone || r.status === 'in_progress').map((r) => {
                  const p = formProgress(r.definition, r.answers)
                  return (
                    <tr key={r.id} className="hover:bg-row">
                      <td className={tdCls}><Link className="text-accent hover:underline" href={`/forms/run/${r.id}`}>{r.title}</Link></td>
                      <td className={tdCls}>{templates?.find((t) => t.id === r.template_id)?.title}</td>
                      <td className={tdCls}>{nameOf(r.adviser_id) ?? ''}</td>
                      <td className={tdCls + ' whitespace-nowrap'}>{p.answered}/{p.total}{p.exceptions.length > 0 && <> <Badge tone="warn">{p.exceptions.length} “No”</Badge></>}</td>
                      <td className={tdCls + ' whitespace-nowrap'}>{r.status === 'complete' ? <Badge tone="brand">Completed {dateLabel(r.completed_at?.slice(0, 10))}</Badge> : <Badge tone="blue">In progress</Badge>}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  )
}

function StartRun({ template, advisers, onClose }: { template: FormTemplate; advisers: { id: string; name: string }[]; onClose: () => void }) {
  const supabase = useMemo(() => createClient(), [])
  const router = useRouter()
  const today = todayIso()
  const defaultPeriod = template.frequency === 'annual' ? fyLabel(fyOf(today)) : template.frequency === 'per_event' ? '' : today.slice(0, 7)
  const [adviser, setAdviser] = useState('')
  const [period, setPeriod] = useState(defaultPeriod)
  const [title, setTitle] = useState('')
  const [error, setError] = useState<string | null>(null)
  const autoTitle = [template.title, template.subject === 'adviser' ? advisers.find((a) => a.id === adviser)?.name : null, period || dateLabel(today)].filter(Boolean).join(' — ')

  async function start() {
    if (template.subject === 'adviser' && !adviser) return setError('Choose the adviser')
    const { data, error } = await supabase.from('form_runs').insert({
      template_id: template.id,
      template_version: template.version,
      definition: template.definition,
      title: title.trim() || autoTitle,
      adviser_id: adviser || null,
      period_label: period || null,
    }).select('id').single()
    if (error) return setError(error.message)
    router.push(`/forms/run/${data.id}`)
  }

  return (
    <Card className="mb-6" title={`Start: ${template.title}`}>
      <ErrorBanner error={error} />
      <div className="grid md:grid-cols-3 gap-4">
        {template.subject === 'adviser' && (
          <Field label="Adviser">
            <select className={inputCls + ' w-full'} value={adviser} onChange={(e) => setAdviser(e.target.value)}>
              <option value="">Choose…</option>
              {advisers.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </Field>
        )}
        <Field label="Period / occasion" help="e.g. FY2026–27, a client name, a marketing piece">
          <input className={inputCls + ' w-full'} value={period} onChange={(e) => setPeriod(e.target.value)} />
        </Field>
        <Field label="Title"><input className={inputCls + ' w-full'} value={title} placeholder={autoTitle} onChange={(e) => setTitle(e.target.value)} /></Field>
      </div>
      <div className="mt-4 flex gap-2">
        <Button onClick={start}><Play size={14} /> Start</Button>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
      </div>
    </Card>
  )
}

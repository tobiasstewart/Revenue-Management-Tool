'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { ArrowLeft, Save, Trash2 } from 'lucide-react'
import { createClient } from '@/lib/supabase'
import { FREQUENCY_LABEL, formToText, parseFormText } from '@/lib/forms'
import { SECTION_INFO, SECTION_KEYS } from '@/lib/documents'
import type { FormTemplate } from '@/components/compliance/FormsHub'
import { Button, Card, ErrorBanner, Field, Loading, Notice, PageHeader, inputCls } from '@/components/ui'

export default function TemplateEditor() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const supabase = useMemo(() => createClient(), [])
  const [t, setT] = useState<FormTemplate | null>(null)
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [runs, setRuns] = useState(0)

  useEffect(() => {
    supabase.from('form_templates').select('*').eq('id', id).maybeSingle().then(({ data, error }) => {
      if (error || !data) return setError(error?.message ?? 'Not found.')
      setT(data as FormTemplate)
      setText(formToText((data as FormTemplate).definition, (data as FormTemplate).kind))
    })
    supabase.from('form_runs').select('id', { count: 'exact', head: true }).eq('template_id', id).then(({ count }) => setRuns(count ?? 0))
  }, [supabase, id])

  if (!t) return error ? <ErrorBanner error={error} /> : <Loading />
  const parsed = parseFormText(text, t.kind)
  const set = <K extends keyof FormTemplate>(k: K, v: FormTemplate[K]) => { setT({ ...t, [k]: v }); setSaved(false) }

  async function save() {
    setError(null)
    if (parsed.errors.length) return setError(parsed.errors.join(' · '))
    const { error } = await supabase.from('form_templates').update({
      title: t!.title.trim(), description: t!.description?.trim() || null, section: t!.section, kind: t!.kind,
      subject: t!.subject, frequency: t!.frequency, version: t!.version?.trim() || null, is_active: t!.is_active,
      definition: parsed.definition, updated_at: new Date().toISOString(),
    }).eq('id', id)
    if (error) return setError(error.message)
    setSaved(true)
  }
  async function remove() {
    if (runs > 0) return setError('This template has records — untick “In use” to retire it instead.')
    if (!confirm('Delete this template?')) return
    const { error } = await supabase.from('form_templates').delete().eq('id', id)
    if (error) return setError(error.message)
    router.replace(`/forms/${t!.section}`)
  }

  return (
    <div className="max-w-5xl">
      <Link href={`/forms/${t.section}`} className="inline-flex items-center gap-1 text-sm text-accent mb-3"><ArrowLeft size={14} /> Checklists</Link>
      <PageHeader title={`Template: ${t.title}`} sub="Records already started keep the wording they started with." actions={
        <>
          <Button variant="danger" onClick={remove}><Trash2 size={14} /> Delete</Button>
          <Button onClick={save}><Save size={14} /> Save</Button>
        </>
      } />
      <ErrorBanner error={error} />
      {saved && <div className="mb-3"><Notice>Saved.</Notice></div>}
      <Card title="Details" className="mb-4">
        <div className="grid md:grid-cols-3 gap-4">
          <div className="md:col-span-2"><Field label="Title"><input className={inputCls + ' w-full'} value={t.title} onChange={(e) => set('title', e.target.value)} /></Field></div>
          <Field label="Version"><input className={inputCls + ' w-full'} value={t.version ?? ''} onChange={(e) => set('version', e.target.value)} /></Field>
          <div className="md:col-span-3"><Field label="Description"><input className={inputCls + ' w-full'} value={t.description ?? ''} onChange={(e) => set('description', e.target.value)} /></Field></div>
          <Field label="Heading">
            <select className={inputCls + ' w-full'} value={t.section} onChange={(e) => set('section', e.target.value as FormTemplate['section'])}>
              {SECTION_KEYS.map((s) => <option key={s} value={s}>{SECTION_INFO[s].label}</option>)}
            </select>
          </Field>
          <Field label="Answers" help="Checklist: tick boxes. Assessment: Yes / No.">
            <select className={inputCls + ' w-full'} value={t.kind} onChange={(e) => set('kind', e.target.value as FormTemplate['kind'])}>
              <option value="checklist">Checklist</option><option value="assessment">Assessment</option>
            </select>
          </Field>
          <Field label="Each record is about">
            <select className={inputCls + ' w-full'} value={t.subject} onChange={(e) => set('subject', e.target.value as FormTemplate['subject'])}>
              <option value="firm">The firm</option><option value="adviser">One adviser</option><option value="client">One client</option><option value="other">Something else</option>
            </select>
          </Field>
          <Field label="How often">
            <select className={inputCls + ' w-full'} value={t.frequency} onChange={(e) => set('frequency', e.target.value)}>
              {Object.entries(FREQUENCY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <label className="flex items-center gap-2 text-sm self-end pb-2"><input type="checkbox" checked={t.is_active} onChange={(e) => set('is_active', e.target.checked)} /> In use</label>
        </div>
      </Card>
      <div className="grid lg:grid-cols-2 gap-4 items-start">
        <Card title="Items">
          <textarea className={inputCls + ' w-full font-mono text-xs'} rows={28} value={text} onChange={(e) => { setText(e.target.value); setSaved(false) }} />
          <p className="text-xs text-gray-500 mt-2 leading-relaxed">
            <code># Section</code> · <code>&gt; intro text</code> · <code>- Item</code> · <code>- Item *</code> (required) ·{' '}
            <code>- Item [yesno_na]</code> / <code>[text]</code> / <code>[longtext]</code> / <code>[date]</code> / <code>[number]</code> / <code>[money]</code> / <code>[check]</code> / <code>[yesno]</code> ·{' '}
            <code>- Item [choice: A / B / C]</code> · <code>? help for the item above</code> · <code>@ Who · when</code>
          </p>
          {parsed.errors.length > 0 && <ul className="mt-2 text-xs text-negative list-disc ml-4">{parsed.errors.map((e) => <li key={e}>{e}</li>)}</ul>}
        </Card>
        <Card title="Preview">
          <div className="space-y-4 text-sm">
            {parsed.definition.intro && <p className="text-gray-600 whitespace-pre-line">{parsed.definition.intro}</p>}
            {parsed.definition.sections.map((s) => (
              <div key={s.id}>
                <div className="font-semibold text-brand">{s.title}</div>
                {s.intro && <p className="text-xs text-gray-600 whitespace-pre-line">{s.intro}</p>}
                <ul className="mt-1 space-y-1">
                  {s.fields.map((f) => (
                    <li key={f.id} className="flex gap-2">
                      <span className="text-xs text-gray-400 w-16 shrink-0">{f.type}</span>
                      <span>{f.label}{f.required && <span className="text-negative"> *</span>}
                        {f.help && <span className="block text-xs text-gray-500">{f.help}</span>}
                        {(f.responsible || f.timeframe) && <span className="block text-xs text-accent">{[f.responsible, f.timeframe].filter(Boolean).join(' · ')}</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  )
}

'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowLeft, Save, ShieldAlert, Trash2 } from 'lucide-react'
import { createClient } from '@/lib/supabase'
import { fetchAll, errorMessage } from '@/lib/data'
import { createHousehold } from '@/lib/line-actions'
import { dateLabel, todayIso } from '@/lib/periods'
import { BREACHES, complaintDeadlines, refLabel, type RField, type RegisterConfig, type Row } from '@/lib/registers'
import type { Adviser, Household } from '@/lib/types'
import { HouseholdPicker } from '@/components/revenue/HouseholdPicker'
import { Badge, Button, Card, ErrorBanner, Field, Loading, Notice, PageHeader, inputCls } from '@/components/ui'
import { displayValue, formToRow, newRecordDefaults, registerPath, rowToForm, type FormValues } from './registerFields'

const TONE = { bad: 'bad', warn: 'warn', info: 'blue' } as const

export function RegisterForm({ cfg, id }: { cfg: RegisterConfig; id: string }) {
  const router = useRouter()
  const supabase = useMemo(() => createClient(), [])
  const isNew = id === 'new'
  const [row, setRow] = useState<Row | null>(isNew ? {} : null)
  const [values, setValues] = useState<FormValues>(() => newRecordDefaults(cfg))
  const [advisers, setAdvisers] = useState<Adviser[]>([])
  const [households, setHouseholds] = useState<Household[]>([])
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [savedAt, setSavedAt] = useState<string | null>(null)
  const needsHouseholds = cfg.fields.some((f) => f.type === 'household')

  useEffect(() => {
    supabase.from('advisers').select('*').order('name').then(({ data }) => setAdvisers(data ?? []))
    if (needsHouseholds) {
      fetchAll<Household>((a, b) => supabase.from('households').select('id, name, adviser_id, is_active, notes').order('name').range(a, b))
        .then(setHouseholds).catch((e) => setError(errorMessage(e)))
    }
    if (!isNew) {
      supabase.from(cfg.table).select('*').eq('id', id).maybeSingle().then(({ data, error }) => {
        if (error) return setError(error.message)
        if (!data) return setError('Not found — it may have been deleted, or you don’t have access.')
        setRow(data as Row)
        setValues(rowToForm(cfg, data as Row))
      })
    }
  }, [supabase, cfg, id, isNew, needsHouseholds])

  // The record as it would be saved, for alerts and conditional fields.
  const draft: Row = useMemo(() => {
    const { row: r } = formToRow(cfg, values)
    return { ...(row ?? {}), ...r, id: row?.id }
  }, [cfg, values, row])
  const alerts = cfg.alerts(draft, todayIso())

  const set = (k: string, v: string | boolean) => { setValues((p) => ({ ...p, [k]: v })); setSavedAt(null) }

  async function save() {
    setError(null)
    const { row: payload, errors } = formToRow(cfg, values)
    if (errors.length) return setError(errors.join(' · '))
    setSaving(true)
    const q = isNew
      ? supabase.from(cfg.table).insert(payload).select('*').single()
      : supabase.from(cfg.table).update(payload).eq('id', id).select('*').single()
    const { data, error } = await q
    setSaving(false)
    if (error) return setError(error.message)
    if (isNew) return router.replace(registerPath(cfg, (data as Row).id as string))
    setRow(data as Row)
    setValues(rowToForm(cfg, data as Row))
    setSavedAt(new Date().toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }))
  }

  async function remove() {
    if (!confirm(`Delete ${refLabel(cfg, row ?? {})}? Registers are a compliance record — only delete something entered by mistake.`)) return
    const { error } = await supabase.from(cfg.table).delete().eq('id', id)
    if (error) return setError(error.message)
    router.replace(registerPath(cfg))
  }

  async function recordAsBreach() {
    if (!row) return
    const { data, error } = await supabase.from(BREACHES.table).insert({
      complaint_id: row.id,
      adviser_id: row.adviser_id ?? null,
      household_id: row.household_id ?? null,
      aware_date: row.received_date ?? todayIso(),
      aware_source: 'External – Client complaint (IDR)',
      description: `From complaint C-${String(row.ref_no).padStart(4, '0')}: ${row.summary ?? ''}`,
      status: 'investigating',
    }).select('id').single()
    if (error) return setError(error.message)
    await supabase.from(cfg.table).update({ breach_assessed: true, breach_id: data.id }).eq('id', id)
    router.push(registerPath(BREACHES, data.id))
  }

  async function createHh(name: string, adviserId: string | null) {
    try {
      const h = await createHousehold(supabase, name, adviserId)
      setHouseholds((p) => [...p, h].sort((a, b) => a.name.localeCompare(b.name)))
      return h
    } catch (e) { setError(errorMessage(e)); return null }
  }

  if (!row && !error) return <Loading />

  const renderField = (f: RField) => {
    if (f.showIf && !f.showIf(draft)) return null
    const wide = f.type === 'longtext'
    const v = values[f.key]
    let input: React.ReactNode
    if (f.key === 'complaint_id') {
      return (
        <div key={f.key} className="text-sm">
          <span className="text-gray-700 font-medium">{f.label}</span>
          <div className="mt-1"><Link className="text-accent underline" href={`/registers/complaints/${String(draft.complaint_id)}`}>Open the complaint</Link></div>
        </div>
      )
    }
    if (f.readOnly) {
      const shown = displayValue(f, row?.[f.key] ?? (f.key === 'escalation_required' || f.key === 'edd_required' ? draft[f.key] : null), {
        adviserName: () => '', householdName: () => '',
      })
      input = <div className="py-1.5 text-sm font-medium">{shown || <span className="text-gray-400">Calculated when saved</span>}</div>
    } else if (f.type === 'longtext') {
      input = <textarea className={inputCls + ' w-full'} rows={3} value={String(v ?? '')} onChange={(e) => set(f.key, e.target.value)} />
    } else if (f.type === 'bool') {
      return (
        <label key={f.key} className="flex items-start gap-2 text-sm py-1">
          <input type="checkbox" className="mt-0.5" checked={!!v} onChange={(e) => set(f.key, e.target.checked)} />
          <span><span className="font-medium text-gray-700">{f.label}</span>{f.help && <span className="block text-xs text-gray-500">{f.help}</span>}</span>
        </label>
      )
    } else if (f.type === 'choice' || f.type === 'code') {
      input = (
        <select className={inputCls + ' w-full'} value={String(v ?? '')} onChange={(e) => set(f.key, e.target.value)}>
          <option value="">{f.required ? 'Choose…' : '—'}</option>
          {f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      )
    } else if (f.type === 'adviser') {
      input = (
        <select className={inputCls + ' w-full'} value={String(v ?? '')} onChange={(e) => set(f.key, e.target.value)}>
          <option value="">{f.required ? 'Choose…' : '— (none)'}</option>
          {advisers.map((a) => <option key={a.id} value={a.id}>{a.name}{a.is_active ? '' : ' (inactive)'}</option>)}
        </select>
      )
    } else if (f.type === 'household') {
      input = (
        <HouseholdPicker
          households={households}
          advisers={advisers}
          value={v ? String(v) : null}
          onChange={(hid) => set(f.key, hid ?? '')}
          onCreate={createHh}
        />
      )
    } else {
      input = (
        <input
          className={inputCls + ' w-full'}
          type={f.type === 'date' ? 'date' : 'text'}
          inputMode={['money', 'dollars', 'number'].includes(f.type) ? 'decimal' : undefined}
          value={String(v ?? '')}
          onChange={(e) => set(f.key, e.target.value)}
          placeholder={f.type === 'money' ? '$0.00' : undefined}
        />
      )
    }
    return (
      <div key={f.key} className={wide ? 'md:col-span-2' : undefined}>
        <Field label={f.label + (f.required ? ' *' : '')} help={f.help}>{input}</Field>
      </div>
    )
  }

  const received = typeof draft.received_date === 'string' ? draft.received_date : null

  return (
    <div className="max-w-5xl">
      <Link href={registerPath(cfg)} className="inline-flex items-center gap-1 text-sm text-accent mb-3"><ArrowLeft size={14} /> {cfg.title}</Link>
      <PageHeader
        title={isNew ? `New ${cfg.singular}` : `${refLabel(cfg, row ?? {})} · ${cfg.title.replace(/ register$/i, '')}`}
        sub={!isNew && row?.created_at ? `Recorded ${dateLabel(String(row.created_at).slice(0, 10))}${row.updated_at && row.updated_at !== row.created_at ? ` · last changed ${dateLabel(String(row.updated_at).slice(0, 10))}` : ''}` : undefined}
        actions={
          <>
            {cfg.table === 'complaints' && !isNew && !row?.breach_id && (
              <Button variant="secondary" onClick={recordAsBreach}><ShieldAlert size={14} /> Record as a breach</Button>
            )}
            {cfg.table === 'complaints' && row?.breach_id ? (
              <Link className="text-sm text-accent underline self-center" href={registerPath(BREACHES, String(row.breach_id))}>Linked breach</Link>
            ) : null}
            {!isNew && <Button variant="danger" onClick={remove}><Trash2 size={14} /> Delete</Button>}
            <Button onClick={save} disabled={saving}><Save size={14} /> {saving ? 'Saving…' : isNew ? 'Save' : 'Save changes'}</Button>
          </>
        }
      />
      <ErrorBanner error={error} />
      {savedAt && <div className="mb-3"><Notice>Saved at {savedAt}.</Notice></div>}
      {alerts.length > 0 && (
        <div className="flex flex-wrap gap-2 mb-4">
          {alerts.map((a, i) => <Badge key={i} tone={TONE[a.tone]}>{a.text}</Badge>)}
        </div>
      )}
      {cfg.table === 'complaints' && received && (
        <div className="mb-4">
          <Notice>Received {dateLabel(received)}: acknowledge by <b>{dateLabel(complaintDeadlines(received).acknowledge)}</b>; final IDR response (or a delay notice) by <b>{dateLabel(complaintDeadlines(received).respond)}</b>.</Notice>
        </div>
      )}
      <div className="space-y-4">
        {cfg.groups.map((g) => {
          const fields = cfg.fields.filter((f) => f.group === g).map(renderField).filter(Boolean)
          if (!fields.length) return null
          return (
            <Card key={g} title={g}>
              <div className="grid md:grid-cols-2 gap-x-6 gap-y-4">{fields}</div>
            </Card>
          )
        })}
      </div>
      <div className="mt-4 flex justify-end">
        <Button onClick={save} disabled={saving}><Save size={14} /> {saving ? 'Saving…' : 'Save'}</Button>
      </div>
    </div>
  )
}

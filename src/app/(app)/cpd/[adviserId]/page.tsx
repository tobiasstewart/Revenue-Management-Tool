'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { ArrowLeft, Download, Plus, Save, Trash2 } from 'lucide-react'
import { createClient } from '@/lib/supabase'
import {
  ACTIVITY_TYPES, CPD_AREAS, CPD_STATUS_LABEL, CPD_STATUS_TONE, SPECIALIST_AREAS, SPECIALIST_PREFIX,
  cpdAdviser, cpdProgress, cpdYear, currentPlan, requiredTotal, type CpdActivity, type CpdPlan,
} from '@/lib/cpd'
import { dateLabel, todayIso } from '@/lib/periods'
import { useMe } from '@/lib/use-me'
import type { Adviser } from '@/lib/types'
import { Badge, Button, Card, Empty, ErrorBanner, Field, Loading, Notice, PageHeader, Stat, inputCls, tdCls, thCls } from '@/components/ui'

type Plan = CpdPlan & { id: string; adviser_id: string; development_notes: string | null; agreed_date: string | null }
type Activity = CpdActivity & {
  id: string; adviser_id: string; title: string; provider: string | null; end_date: string | null
  accreditation: string | null; file_name: string | null; storage_path: string | null; notes: string | null
}

export default function AdviserCpd() {
  const { adviserId } = useParams<{ adviserId: string }>()
  const supabase = useMemo(() => createClient(), [])
  const me = useMe()
  const [adviser, setAdviser] = useState<Adviser | null>(null)
  const [plans, setPlans] = useState<Plan[]>([])
  const [acts, setActs] = useState<Activity[]>([])
  const [planId, setPlanId] = useState<string | null>(null)
  const [editing, setEditing] = useState<Activity | 'new' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const today = todayIso()

  useEffect(() => {
    Promise.all([
      supabase.from('advisers').select('*').eq('id', adviserId).maybeSingle(),
      supabase.from('cpd_plans').select('*').eq('adviser_id', adviserId).order('year_start', { ascending: false }),
      supabase.from('cpd_activities').select('*').eq('adviser_id', adviserId).order('activity_date', { ascending: false }),
    ]).then(([a, p, c]) => {
      const err = a.error ?? p.error ?? c.error
      if (err) return setError(err.message)
      setAdviser(a.data as Adviser)
      setPlans(p.data as Plan[])
      setActs(c.data as Activity[])
      setPlanId((prev) => prev ?? currentPlan(p.data as Plan[], todayIso())?.id ?? null)
    })
  }, [supabase, adviserId, reload])

  if (error && !adviser) return <ErrorBanner error={error} />
  if (!adviser) return <Loading />

  const plan = plans.find((p) => p.id === planId) ?? null
  const ca = cpdAdviser(adviser)
  const prog = plan ? cpdProgress(ca, plan, acts, today) : null
  const inYear = plan ? acts.filter((a) => a.activity_date >= plan.year_start && a.activity_date <= plan.year_end) : acts

  async function newPlan() {
    const last = plans[0]
    const start = last ? new Date(Date.parse(last.year_end) + 86400000).toISOString().slice(0, 10) : prompt('First day of the CPD year (YYYY-MM-DD)', today)
    if (!start || !/^\d{4}-\d{2}-\d{2}$/.test(start)) return
    const { data, error } = await supabase.from('cpd_plans').insert({ adviser_id: adviserId, ...cpdYear(start), target_hours: requiredTotal(ca, { target_hours: 0 }) }).select('id').single()
    if (error) return setError(error.message)
    setPlanId(data.id)
    setReload((n) => n + 1)
  }

  async function download(a: Activity) {
    if (!a.storage_path) return
    const { data, error } = await supabase.storage.from('statements').createSignedUrl(a.storage_path, 60, { download: a.file_name ?? true })
    if (error) return setError(error.message)
    window.location.href = data.signedUrl
  }

  return (
    <div className="max-w-6xl">
      <Link href="/cpd" className="inline-flex items-center gap-1 text-sm text-accent mb-3"><ArrowLeft size={14} /> CPD</Link>
      <PageHeader
        title={`${adviser.name} — CPD`}
        sub={[adviser.part_time ? 'Part-time (36 h)' : 'Full-time (40 h)', ca.provides_tax_advice ? 'gives tax (financial) advice' : 'no tax advice', ca.specialist_areas.length ? `specialist: ${ca.specialist_areas.join(', ')}` : null].filter(Boolean).join(' · ')}
        actions={
          <div className="flex gap-2 items-center">
            {plans.length > 0 && (
              <select className={inputCls} value={planId ?? ''} onChange={(e) => setPlanId(e.target.value)}>
                {plans.map((p) => <option key={p.id} value={p.id}>{dateLabel(p.year_start)} – {dateLabel(p.year_end)}</option>)}
              </select>
            )}
            <Button variant="secondary" onClick={newPlan}><Plus size={14} /> {plans.length ? 'Next CPD year' : 'Start a CPD plan'}</Button>
            <Button onClick={() => setEditing('new')}><Plus size={14} /> Add activity</Button>
          </div>
        }
      />
      <ErrorBanner error={error} />
      {me?.isAdmin && <p className="text-xs text-gray-500 -mt-3 mb-4">Part-time, tax advice and specialist areas are set on the adviser’s <Link className="text-accent underline" href={`/fsg/advisers/${adviser.id}`}>profile</Link>.</p>}

      {editing && <ActivityForm adviserId={adviserId} firmId={me?.firmId ?? null} activity={editing === 'new' ? null : editing} specialist={ca.specialist_areas} taxAdvice={ca.provides_tax_advice}
        onDone={() => { setEditing(null); setReload((n) => n + 1) }} onCancel={() => setEditing(null)} />}

      {!plan ? (
        <Card><Empty>No CPD plan yet. Start one from the first day of {adviser.name.split(' ')[0]}’s CPD year.</Empty></Card>
      ) : prog && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-5">
            <Stat label="Hours counted" value={`${prog.counted} / ${prog.target}`} tone="brand" sub={prog.capped ? `${prog.capped} h over the reading/formal caps` : undefined} />
            <Stat label="Expected by now" value={`${prog.expectedByNow} h`} sub={`${Math.round(prog.elapsed * 100)}% of the year gone`} />
            <Stat label="Licensee-approved" value={`${prog.approved} h`} sub={`needs ${prog.approvedRequired} h (70%)`} tone={prog.approved < prog.approvedRequired ? 'warn' : undefined} />
            <div className="rounded-lg border border-gray-200 bg-white p-4">
              <div className="text-xs uppercase tracking-wide text-gray-500">Status</div>
              <div className="mt-2"><Badge tone={CPD_STATUS_TONE[prog.status]}>{CPD_STATUS_LABEL[prog.status]}</Badge></div>
              {prog.shortfalls.length > 0 && <div className="text-xs text-gray-600 mt-2">{prog.shortfalls.join(' · ')}</div>}
            </div>
          </div>
          <div className="grid lg:grid-cols-[1fr_22rem] gap-4 items-start mb-5">
            <Card title="Hours by CPD area">
              <table className="w-full text-sm">
                <tbody>
                  {[...prog.areas, ...prog.specialist].map((a) => (
                    <tr key={a.key}>
                      <td className="py-1.5 pr-3">{a.key.startsWith(SPECIALIST_PREFIX) ? `Specialist: ${a.label}` : a.label}</td>
                      <td className="py-1.5 w-40">
                        {a.required > 0 && (
                          <div className="h-2 bg-gray-200 rounded"><div className={'h-2 rounded ' + (a.short > 0 ? 'bg-amber-500' : 'bg-brand')} style={{ width: `${Math.min(100, (100 * a.done) / a.required)}%` }} /></div>
                        )}
                      </td>
                      <td className="py-1.5 pl-3 text-right tabular-nums whitespace-nowrap">{a.done}{a.required > 0 ? ` / ${a.required}` : ''} h</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
            <PlanCard plan={plan} canEdit={!!me?.isAdmin} onSaved={() => setReload((n) => n + 1)} />
          </div>
        </>
      )}

      <Card title={plan ? `Activities this CPD year (${inYear.length})` : 'Activities'}>
        {inYear.length === 0 ? <Empty>No activities recorded{plan ? ' in this CPD year' : ''}.</Empty> : (
          <div className="overflow-x-auto -m-4">
            <table className="w-full">
              <thead><tr><th className={thCls}>Date</th><th className={thCls}>Activity</th><th className={thCls}>Type</th><th className={thCls}>Hours</th><th className={thCls}>Areas</th><th className={thCls}>Approved</th><th className={thCls}></th></tr></thead>
              <tbody>
                {inYear.map((a) => (
                  <tr key={a.id} className="hover:bg-row">
                    <td className={tdCls + ' whitespace-nowrap'}>{dateLabel(a.activity_date)}</td>
                    <td className={tdCls}><button className="text-accent hover:underline text-left" onClick={() => setEditing(a)}>{a.title}</button>{a.provider && <span className="block text-xs text-gray-500">{a.provider}</span>}</td>
                    <td className={tdCls + ' text-xs'}>{ACTIVITY_TYPES.find((t) => t.value === a.activity_type)?.label}</td>
                    <td className={tdCls + ' tabular-nums'}>{Number(a.hours)}</td>
                    <td className={tdCls + ' text-xs text-gray-600'}>{Object.entries(a.area_hours ?? {}).filter(([, v]) => Number(v) > 0).map(([k, v]) => `${k.startsWith(SPECIALIST_PREFIX) ? k.slice(SPECIALIST_PREFIX.length) : CPD_AREAS.find((x) => x.key === k)?.label.split(' ')[0] ?? k} ${Number(v)}`).join(', ')}</td>
                    <td className={tdCls}>{a.approved ? 'Yes' : <Badge tone="warn">No</Badge>}</td>
                    <td className={tdCls}>{a.storage_path && <button title="Certificate" onClick={() => download(a)} className="text-gray-500 hover:text-accent"><Download size={14} /></button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}

function PlanCard({ plan, canEdit, onSaved }: { plan: Plan; canEdit: boolean; onSaved: () => void }) {
  const supabase = useMemo(() => createClient(), [])
  const [notes, setNotes] = useState(plan.development_notes ?? '')
  const [agreed, setAgreed] = useState(plan.agreed_date ?? '')
  const [target, setTarget] = useState(String(Number(plan.target_hours)))
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { setNotes(plan.development_notes ?? ''); setAgreed(plan.agreed_date ?? ''); setTarget(String(Number(plan.target_hours))) }, [plan])
  async function save() {
    const { error } = await supabase.from('cpd_plans').update({ development_notes: notes || null, agreed_date: agreed || null, target_hours: Number(target) || 40 }).eq('id', plan.id)
    if (error) return setError(error.message)
    onSaved()
  }
  return (
    <Card title="CPD plan">
      <ErrorBanner error={error} />
      <div className="space-y-3">
        <Field label="Target hours"><input className={inputCls + ' w-24'} value={target} disabled={!canEdit} onChange={(e) => setTarget(e.target.value)} /></Field>
        <Field label="Development needs and planned activities">
          <textarea className={inputCls + ' w-full'} rows={5} value={notes} disabled={!canEdit} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <Field label="Agreed with the licensee on"><input type="date" className={inputCls} value={agreed} disabled={!canEdit} onChange={(e) => setAgreed(e.target.value)} /></Field>
        {!agreed && <Notice tone="warn">The policy needs the plan agreed at the start of the CPD year.</Notice>}
        {canEdit && <Button onClick={save}><Save size={14} /> Save plan</Button>}
      </div>
    </Card>
  )
}

function ActivityForm({ adviserId, firmId, activity, specialist, taxAdvice, onDone, onCancel }: {
  adviserId: string; firmId: string | null; activity: Activity | null; specialist: string[]; taxAdvice: boolean
  onDone: () => void; onCancel: () => void
}) {
  const supabase = useMemo(() => createClient(), [])
  const [f, setF] = useState({
    activity_date: activity?.activity_date ?? todayIso(), end_date: activity?.end_date ?? '', title: activity?.title ?? '',
    provider: activity?.provider ?? '', activity_type: activity?.activity_type ?? 'webinar', accreditation: activity?.accreditation ?? '',
    approved: activity?.approved ?? true, notes: activity?.notes ?? '',
  })
  const [areas, setAreas] = useState<Record<string, string>>(
    Object.fromEntries(Object.entries(activity?.area_hours ?? {}).map(([k, v]) => [k, String(v)])),
  )
  const [file, setFile] = useState<File | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const areaKeys = [
    ...CPD_AREAS.filter((a) => a.key !== 'tax' || taxAdvice).map((a) => ({ key: a.key, label: a.label })),
    ...[...new Set([...specialist, ...Object.keys(areas).filter((k) => k.startsWith(SPECIALIST_PREFIX)).map((k) => k.slice(SPECIALIST_PREFIX.length))])]
      .filter((s) => (SPECIALIST_AREAS as readonly string[]).includes(s))
      .map((s) => ({ key: SPECIALIST_PREFIX + s, label: `Specialist: ${s}` })),
  ]
  const total = Object.values(areas).reduce((n, v) => n + (Number(v) || 0), 0)

  async function save() {
    setError(null)
    if (!f.title.trim()) return setError('What was the activity?')
    if (total <= 0) return setError('Enter the hours against at least one CPD area')
    const area_hours = Object.fromEntries(Object.entries(areas).filter(([, v]) => Number(v) > 0).map(([k, v]) => [k, Math.round(Number(v) * 100) / 100]))
    const row = {
      adviser_id: adviserId, activity_date: f.activity_date, end_date: f.end_date || null, title: f.title.trim(),
      provider: f.provider.trim() || null, activity_type: f.activity_type, accreditation: f.accreditation.trim() || null,
      approved: f.approved, notes: f.notes.trim() || null, area_hours, hours: Math.round(total * 100) / 100,
    }
    setBusy(true)
    const q = activity ? supabase.from('cpd_activities').update(row).eq('id', activity.id).select('id').single()
      : supabase.from('cpd_activities').insert(row).select('id').single()
    const { data, error } = await q
    if (error) { setBusy(false); return setError(error.message) }
    if (file && firmId) {
      const path = `${firmId}/cpd/${data.id}/${file.name.replace(/[^\w.() -]+/g, '_')}`
      const up = await supabase.storage.from('statements').upload(path, file, { upsert: true })
      if (up.error) { setBusy(false); return setError(`Saved, but the certificate didn’t upload: ${up.error.message}`) }
      if (activity?.storage_path && activity.storage_path !== path) await supabase.storage.from('statements').remove([activity.storage_path])
      await supabase.from('cpd_activities').update({ storage_path: path, file_name: file.name }).eq('id', data.id)
    }
    setBusy(false)
    onDone()
  }
  async function remove() {
    if (!activity || !confirm('Delete this activity?')) return
    if (activity.storage_path) await supabase.storage.from('statements').remove([activity.storage_path])
    const { error } = await supabase.from('cpd_activities').delete().eq('id', activity.id)
    if (error) return setError(error.message)
    onDone()
  }
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }))

  return (
    <Card className="mb-5" title={activity ? 'Edit activity' : 'Add a CPD activity'}>
      <ErrorBanner error={error} />
      <div className="grid md:grid-cols-4 gap-4">
        <div className="md:col-span-2"><Field label="Activity"><input className={inputCls + ' w-full'} value={f.title} onChange={(e) => set('title', e.target.value)} /></Field></div>
        <Field label="Provider"><input className={inputCls + ' w-full'} value={f.provider} onChange={(e) => set('provider', e.target.value)} /></Field>
        <Field label="Type">
          <select className={inputCls + ' w-full'} value={f.activity_type} onChange={(e) => set('activity_type', e.target.value)}>
            {ACTIVITY_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </Field>
        <Field label="Date"><input type="date" className={inputCls + ' w-full'} value={f.activity_date} onChange={(e) => set('activity_date', e.target.value)} /></Field>
        <Field label="Finished (if longer)"><input type="date" className={inputCls + ' w-full'} value={f.end_date} onChange={(e) => set('end_date', e.target.value)} /></Field>
        <Field label="Accreditation / reference"><input className={inputCls + ' w-full'} value={f.accreditation} onChange={(e) => set('accreditation', e.target.value)} /></Field>
        <label className="flex items-center gap-2 text-sm self-end pb-2"><input type="checkbox" checked={f.approved} onChange={(e) => set('approved', e.target.checked)} /> Licensee-approved</label>
      </div>
      <div className="mt-4">
        <div className="text-sm font-medium text-gray-700 mb-1">Hours by CPD area <span className="text-gray-500 font-normal">— total {Math.round(total * 100) / 100} h</span></div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {areaKeys.map((a) => (
            <label key={a.key} className="flex items-center gap-2 text-sm">
              <input className={inputCls + ' w-16'} inputMode="decimal" value={areas[a.key] ?? ''} onChange={(e) => setAreas((p) => ({ ...p, [a.key]: e.target.value }))} />
              {a.label}
            </label>
          ))}
        </div>
      </div>
      <div className="grid md:grid-cols-2 gap-4 mt-4">
        <Field label="Notes"><textarea className={inputCls + ' w-full'} rows={2} value={f.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
        <Field label={activity?.file_name ? `Certificate (${activity.file_name})` : 'Certificate'}>
          <input type="file" className="text-sm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
      </div>
      <div className="mt-4 flex justify-between">
        <div>{activity && <Button variant="danger" onClick={remove}><Trash2 size={14} /> Delete</Button>}</div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onCancel}>Cancel</Button>
          <Button onClick={save} disabled={busy}><Save size={14} /> {busy ? 'Saving…' : 'Save'}</Button>
        </div>
      </div>
    </Card>
  )
}

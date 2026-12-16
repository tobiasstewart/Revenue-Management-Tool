'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { ArrowLeft, Save } from 'lucide-react'
import { createClient } from '@/lib/supabase'
import { SPECIALIST_AREAS } from '@/lib/cpd'
import { AUTHORISATIONS, profileAlert } from '@/lib/licensee'
import { todayIso } from '@/lib/periods'
import { useMe } from '@/lib/use-me'
import type { Adviser } from '@/lib/types'
import { Badge, Button, Card, ErrorBanner, Field, Loading, Notice, PageHeader, inputCls } from '@/components/ui'

export default function AdviserProfile() {
  const { id } = useParams<{ id: string }>()
  const supabase = useMemo(() => createClient(), [])
  const me = useMe()
  const [a, setA] = useState<Adviser | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    supabase.from('advisers').select('*').eq('id', id).maybeSingle().then(({ data, error }) => {
      if (error || !data) return setError(error?.message ?? 'Not found.')
      setA(data as Adviser)
    })
  }, [supabase, id])

  if (!a) return error ? <ErrorBanner error={error} /> : <Loading />
  const set = <K extends keyof Adviser>(k: K, v: Adviser[K]) => { setA({ ...a, [k]: v }); setSaved(false) }
  const toggle = (k: 'authorisations' | 'specialist_areas', v: string) => {
    const cur = a[k] ?? []
    set(k, cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v])
  }
  const ro = !me?.isAdmin
  const alert = profileAlert(a.profile_reviewed_date, todayIso())

  async function save(markReviewed = false) {
    setError(null)
    const t = (v: string | null | undefined) => (v ?? '').trim() || null
    const { data, error } = await supabase.from('advisers').update({
      email: t(a!.email), ar_number: t(a!.ar_number), role_title: t(a!.role_title), phone: t(a!.phone),
      qualifications: t(a!.qualifications), about: t(a!.about), remuneration: t(a!.remuneration),
      authorisations: a!.authorisations ?? [], specialist_areas: a!.specialist_areas ?? [],
      provides_tax_advice: a!.provides_tax_advice ?? true, part_time: !!a!.part_time,
      profile_reviewed_date: markReviewed ? todayIso() : a!.profile_reviewed_date || null,
    }).eq('id', id).select('*').single()
    if (error) return setError(/row-level|0 rows|JSON object/i.test(error.message) ? 'Only firm admins can change adviser profiles.' : error.message)
    setA(data as Adviser)
    setSaved(true)
  }

  const text = (k: keyof Adviser, label: string, rows = 0, help?: string) => (
    <Field label={label} help={help}>
      {rows ? <textarea className={inputCls + ' w-full'} rows={rows} disabled={ro} value={(a[k] as string | null) ?? ''} onChange={(e) => set(k, e.target.value as never)} />
        : <input className={inputCls + ' w-full'} disabled={ro} value={(a[k] as string | null) ?? ''} onChange={(e) => set(k, e.target.value as never)} />}
    </Field>
  )

  return (
    <div className="max-w-4xl">
      <Link href="/fsg" className="inline-flex items-center gap-1 text-sm text-accent mb-3"><ArrowLeft size={14} /> FSG & adviser profiles</Link>
      <PageHeader title={a.name} sub="Adviser profile (FSG Part 2)" actions={!ro && (
        <>
          <Button variant="secondary" onClick={() => save(true)}>Save & mark reviewed today</Button>
          <Button onClick={() => save()}><Save size={14} /> Save</Button>
        </>
      )} />
      <ErrorBanner error={error} />
      {saved && <div className="mb-3"><Notice>Saved.</Notice></div>}
      {alert && <div className="mb-3"><Badge tone={alert.tone === 'bad' ? 'bad' : 'warn'}>{alert.text}</Badge></div>}
      <div className="space-y-4">
        <Card title="Details">
          <div className="grid md:grid-cols-3 gap-4">
            {text('role_title', 'Role / title')}
            {text('ar_number', 'ASIC authorised representative number')}
            {text('phone', 'Phone')}
            {text('email', 'Email')}
            <Field label="Profile last reviewed"><input type="date" className={inputCls + ' w-full'} disabled={ro} value={a.profile_reviewed_date ?? ''} onChange={(e) => set('profile_reviewed_date', e.target.value)} /></Field>
          </div>
          <div className="grid gap-4 mt-4">
            {text('qualifications', 'Qualifications and memberships', 3)}
            {text('about', 'About / experience', 4)}
            {text('remuneration', 'How the adviser is paid', 3, 'As disclosed in the FSG (salary, bonus, share of upfront fees…)')}
          </div>
        </Card>
        <Card title="Authorised to advise on">
          <div className="grid sm:grid-cols-2 gap-1">
            {AUTHORISATIONS.map((x) => (
              <label key={x} className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={ro} checked={(a.authorisations ?? []).includes(x)} onChange={() => toggle('authorisations', x)} /> {x}</label>
            ))}
          </div>
        </Card>
        <Card title="CPD settings">
          <div className="flex flex-wrap gap-6 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" disabled={ro} checked={!!a.part_time} onChange={(e) => set('part_time', e.target.checked)} /> Part-time all year (36 hours)</label>
            <label className="flex items-center gap-2"><input type="checkbox" disabled={ro} checked={a.provides_tax_advice ?? true} onChange={(e) => set('provides_tax_advice', e.target.checked)} /> Gives tax (financial) advice (5-hour tax minimum)</label>
          </div>
          <div className="mt-3 text-sm font-medium text-gray-700">Specialist areas (+2 hours each)</div>
          <div className="flex flex-wrap gap-4 mt-1">
            {SPECIALIST_AREAS.map((x) => (
              <label key={x} className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={ro} checked={(a.specialist_areas ?? []).includes(x)} onChange={() => toggle('specialist_areas', x)} /> {x}</label>
            ))}
          </div>
          <Link className="text-sm text-accent underline mt-3 inline-block" href={`/cpd/${a.id}`}>CPD record</Link>
        </Card>
      </div>
    </div>
  )
}

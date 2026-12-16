'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Save } from 'lucide-react'
import { createClient } from '@/lib/supabase'
import { centsToInput, fmtMoney, parseAmountToCents } from '@/lib/money'
import { dateLabel, todayIso } from '@/lib/periods'
import { piAlert, profileAlert, type LicenseeDetails } from '@/lib/licensee'
import { useMe } from '@/lib/use-me'
import type { Adviser } from '@/lib/types'
import { Badge, Button, Card, ErrorBanner, Field, Loading, Notice, PageHeader, inputCls, tdCls, thCls } from '@/components/ui'

type Settings = LicenseeDetails & { firm_id: string }
const TEXT: { key: keyof LicenseeDetails; label: string; wide?: boolean }[] = [
  { key: 'licensee_name', label: 'Licensee (legal name)', wide: true },
  { key: 'abn', label: 'ABN' }, { key: 'afsl_number', label: 'AFSL number' }, { key: 'afca_member_number', label: 'AFCA member number' },
  { key: 'address', label: 'Address', wide: true }, { key: 'phone', label: 'Phone' }, { key: 'email', label: 'Email' }, { key: 'website', label: 'Website' },
]

export default function FsgPage() {
  const supabase = useMemo(() => createClient(), [])
  const me = useMe()
  const [s, setS] = useState<Settings | null>(null)
  const [form, setForm] = useState<Record<string, string>>({})
  const [advisers, setAdvisers] = useState<Adviser[]>([])
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const today = todayIso()

  useEffect(() => {
    supabase.from('firm_settings').select('*').maybeSingle().then(({ data, error }) => {
      if (error) return setError(error.message)
      setS(data as Settings)
      const d = data as Settings
      setForm({
        ...Object.fromEntries(TEXT.map((t) => [t.key, (d?.[t.key] as string | null) ?? ''])),
        pi_insurer: d?.pi_insurer ?? '', pi_policy_number: d?.pi_policy_number ?? '',
        pi_period_from: d?.pi_period_from ?? '', pi_period_to: d?.pi_period_to ?? '', pi_retro_date: d?.pi_retro_date ?? '',
        pi_limit: d?.pi_limit_cents != null ? centsToInput(d.pi_limit_cents) : '', pi_excess: d?.pi_excess_cents != null ? centsToInput(d.pi_excess_cents) : '',
      })
    })
    supabase.from('advisers').select('*').order('is_active', { ascending: false }).order('name').then(({ data }) => setAdvisers((data ?? []) as Adviser[]))
  }, [supabase])

  if (!s) return <><ErrorBanner error={error} /><Loading /></>
  const pi = piAlert(s, today)
  const set = (k: string, v: string) => { setForm((p) => ({ ...p, [k]: v })); setSaved(false) }

  async function save() {
    setError(null)
    const limit = form.pi_limit ? parseAmountToCents(form.pi_limit) : null
    const excess = form.pi_excess ? parseAmountToCents(form.pi_excess) : null
    if ((form.pi_limit && limit === null) || (form.pi_excess && excess === null)) return setError('PI limit and excess must be dollar amounts')
    const patch: Record<string, unknown> = Object.fromEntries(TEXT.map((t) => [t.key, form[t.key]?.trim() || null]))
    Object.assign(patch, {
      pi_insurer: form.pi_insurer.trim() || null, pi_policy_number: form.pi_policy_number.trim() || null,
      pi_period_from: form.pi_period_from || null, pi_period_to: form.pi_period_to || null, pi_retro_date: form.pi_retro_date || null,
      pi_limit_cents: limit, pi_excess_cents: excess, updated_at: new Date().toISOString(),
    })
    const { data, error } = await supabase.from('firm_settings').update(patch).eq('firm_id', s!.firm_id).select('*').single()
    if (error) return setError(/row-level|0 rows|JSON object/i.test(error.message) ? 'Only firm admins can change these details.' : error.message)
    setS(data as Settings)
    setSaved(true)
  }

  const ro = !me?.isAdmin
  return (
    <div className="max-w-5xl">
      <PageHeader title="FSG & adviser profiles" sub="The licensee details and adviser profiles that go into the Financial Services Guide. Keep them current — the FSG must be accurate when given to a client." actions={
        <div className="flex gap-2">
          <Link className="text-sm text-accent underline self-center" href="/library/fsg">FSG documents</Link>
        </div>
      } />
      <ErrorBanner error={error} />
      {saved && <div className="mb-3"><Notice>Saved.</Notice></div>}
      <Card title="Adviser profiles" className="mb-5">
        <div className="overflow-x-auto -m-4">
          <table className="w-full">
            <thead><tr><th className={thCls}>Adviser</th><th className={thCls}>AR number</th><th className={thCls}>Role</th><th className={thCls}>Authorised for</th><th className={thCls}>Profile</th></tr></thead>
            <tbody>
              {advisers.map((a) => {
                const al = a.is_active ? profileAlert(a.profile_reviewed_date, today) : null
                return (
                  <tr key={a.id} className="hover:bg-row">
                    <td className={tdCls}><Link className="text-accent hover:underline font-medium" href={`/fsg/advisers/${a.id}`}>{a.name}</Link>{!a.is_active && <span className="text-xs text-gray-500"> (inactive)</span>}</td>
                    <td className={tdCls}>{a.ar_number ?? <span className="text-gray-400">—</span>}</td>
                    <td className={tdCls}>{a.role_title ?? ''}</td>
                    <td className={tdCls + ' text-xs text-gray-600'}>{(a.authorisations ?? []).join(', ')}</td>
                    <td className={tdCls + ' whitespace-nowrap'}>{al ? <Badge tone={al.tone === 'bad' ? 'bad' : 'warn'}>{al.text}</Badge> : a.profile_reviewed_date ? <span className="text-xs text-gray-600">Reviewed {dateLabel(a.profile_reviewed_date)}</span> : null}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title="Licensee details" className="mb-5">
        <div className="grid md:grid-cols-3 gap-4">
          {TEXT.map((t) => (
            <div key={t.key} className={t.wide ? 'md:col-span-3' : undefined}>
              <Field label={t.label}><input className={inputCls + ' w-full'} disabled={ro} value={form[t.key] ?? ''} onChange={(e) => set(t.key, e.target.value)} /></Field>
            </div>
          ))}
        </div>
      </Card>
      <Card title="Professional indemnity insurance" className="mb-5" actions={pi && <Badge tone={pi.tone === 'bad' ? 'bad' : 'warn'}>{pi.text.replace(/(\d{4}-\d{2}-\d{2})/, (d) => dateLabel(d))}</Badge>}>
        <div className="grid md:grid-cols-3 gap-4">
          <Field label="Insurer"><input className={inputCls + ' w-full'} disabled={ro} value={form.pi_insurer ?? ''} onChange={(e) => set('pi_insurer', e.target.value)} /></Field>
          <Field label="Policy number"><input className={inputCls + ' w-full'} disabled={ro} value={form.pi_policy_number ?? ''} onChange={(e) => set('pi_policy_number', e.target.value)} /></Field>
          <Field label="Retroactive date"><input type="date" className={inputCls + ' w-full'} disabled={ro} value={form.pi_retro_date ?? ''} onChange={(e) => set('pi_retro_date', e.target.value)} /></Field>
          <Field label="Period from"><input type="date" className={inputCls + ' w-full'} disabled={ro} value={form.pi_period_from ?? ''} onChange={(e) => set('pi_period_from', e.target.value)} /></Field>
          <Field label="Period to"><input type="date" className={inputCls + ' w-full'} disabled={ro} value={form.pi_period_to ?? ''} onChange={(e) => set('pi_period_to', e.target.value)} /></Field>
          <div />
          <Field label="Limit of indemnity" help={s.pi_limit_cents != null ? fmtMoney(s.pi_limit_cents) : undefined}><input className={inputCls + ' w-full'} disabled={ro} inputMode="decimal" value={form.pi_limit ?? ''} onChange={(e) => set('pi_limit', e.target.value)} /></Field>
          <Field label="Excess" help={s.pi_excess_cents != null ? fmtMoney(s.pi_excess_cents) : undefined}><input className={inputCls + ' w-full'} disabled={ro} inputMode="decimal" value={form.pi_excess ?? ''} onChange={(e) => set('pi_excess', e.target.value)} /></Field>
        </div>
        <p className="text-xs text-gray-500 mt-3">The Adequacy of PI Insurance checklist (Procedures &amp; Manuals → Checklists) records the yearly review of this cover.</p>
      </Card>
      {!ro && <div className="flex justify-end"><Button onClick={save}><Save size={14} /> Save details</Button></div>}
    </div>
  )
}

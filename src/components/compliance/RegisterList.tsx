'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Download, Plus } from 'lucide-react'
import { createClient } from '@/lib/supabase'
import { downloadCsv } from '@/lib/csv-export'
import { todayIso } from '@/lib/periods'
import {
  IDR_CSV_HEADERS, idrPeriod, idrProblems, idrRow, inIdrPeriod, refLabel, worstTone,
  type RegisterConfig, type Row,
} from '@/lib/registers'
import { Badge, Button, Card, Empty, ErrorBanner, LinkButton, Loading, Notice, PageHeader, Stat, inputCls, tdCls, thCls } from '@/components/ui'
import { displayValue, registerPath, type DisplayCtx } from './registerFields'

type Filter = 'open' | 'attention' | 'all'
const TONE = { bad: 'bad', warn: 'warn', info: 'blue' } as const

export function useRegisterRows(cfg: RegisterConfig) {
  const supabase = useMemo(() => createClient(), [])
  const [rows, setRows] = useState<Row[] | null>(null)
  const [advisers, setAdvisers] = useState<{ id: string; name: string }[]>([])
  const [households, setHouseholds] = useState<Map<string, string>>(new Map())
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    Promise.all([
      supabase.from(cfg.table).select('*').order(cfg.defaultSort, { ascending: false, nullsFirst: false }).order('ref_no', { ascending: false }),
      supabase.from('advisers').select('id, name').order('name'),
    ]).then(async ([r, a]) => {
      if (cancelled) return
      if (r.error) return setError(r.error.message)
      const data = (r.data ?? []) as Row[]
      setRows(data)
      setAdvisers(a.data ?? [])
      const ids = [...new Set(data.map((x) => x.household_id).filter((x): x is string => typeof x === 'string'))]
      if (ids.length) {
        const h = await supabase.from('households').select('id, name').in('id', ids)
        if (!cancelled) setHouseholds(new Map((h.data ?? []).map((x) => [x.id, x.name])))
      }
    })
    return () => { cancelled = true }
  }, [supabase, cfg])

  const ctx: DisplayCtx = useMemo(() => {
    const names = new Map(advisers.map((a) => [a.id, a.name]))
    return { adviserName: (id) => names.get(id) ?? '—', householdName: (id) => households.get(id) ?? '—' }
  }, [advisers, households])

  return { rows, advisers, ctx, error }
}

export function RegisterList({ cfg }: { cfg: RegisterConfig }) {
  const router = useRouter()
  const { rows, advisers, ctx, error } = useRegisterRows(cfg)
  const [filter, setFilter] = useState<Filter>('open')
  const [q, setQ] = useState('')
  const [adviser, setAdviser] = useState('')
  const today = todayIso()

  const withAlerts = useMemo(() => (rows ?? []).map((r) => ({ r, alerts: cfg.alerts(r, today) })), [rows, cfg, today])
  const shown = withAlerts.filter(({ r, alerts }) => {
    if (filter === 'open' && !cfg.isOpen(r)) return false
    if (filter === 'attention' && !alerts.some((a) => a.tone !== 'info')) return false
    if (adviser && r.adviser_id !== adviser) return false
    if (q) {
      const hay = cfg.fields.map((f) => displayValue(f, r[f.key], ctx)).join(' ').toLowerCase() + ' ' + refLabel(cfg, r).toLowerCase()
      if (!hay.includes(q.toLowerCase())) return false
    }
    return true
  })
  const open = withAlerts.filter(({ r }) => cfg.isOpen(r)).length
  const bad = withAlerts.filter(({ alerts }) => worstTone(alerts) === 'bad').length
  const warn = withAlerts.filter(({ alerts }) => worstTone(alerts) === 'warn').length
  const hasAdviser = cfg.fields.some((f) => f.key === 'adviser_id')
  const fieldOf = (k: string) => cfg.fields.find((f) => f.key === k)

  return (
    <div>
      <PageHeader
        title={cfg.title}
        sub={cfg.intro}
        actions={<LinkButton href={registerPath(cfg, 'new')}><Plus size={14} /> New {cfg.singular}</LinkButton>}
      />
      <ErrorBanner error={error} />
      {cfg.adminOnly && <div className="mb-4"><Notice tone="warn">Restricted register — only firm admins can see or change it.</Notice></div>}
      {!rows ? <Loading /> : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-5">
            <Stat label="Recorded" value={String(rows.length)} />
            <Stat label="Open" value={String(open)} tone={open ? 'brand' : undefined} />
            <Stat label="Overdue / action needed" value={String(bad)} tone={bad ? 'warn' : undefined} />
            <Stat label="Due soon / to check" value={String(warn)} />
          </div>

          {cfg.table === 'complaints' && <IdrExport rows={rows} />}

          <Card
            title={`${shown.length} ${shown.length === 1 ? cfg.singular : cfg.title.replace(/ register$/i, '').toLowerCase()}`}
            actions={
              <div className="flex flex-wrap gap-2 items-center">
                <select className={inputCls} value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
                  <option value="open">Open</option>
                  <option value="attention">Needs attention</option>
                  <option value="all">All</option>
                </select>
                {hasAdviser && (
                  <select className={inputCls} value={adviser} onChange={(e) => setAdviser(e.target.value)}>
                    <option value="">All advisers</option>
                    {advisers.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                )}
                <input className={inputCls} placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
              </div>
            }
          >
            {rows.length === 0 ? (
              <Empty>Nothing recorded yet. Use “New {cfg.singular}” to add the first one.</Empty>
            ) : shown.length === 0 ? (
              <Empty>Nothing matches — try “All”.</Empty>
            ) : (
              <div className="overflow-x-auto -m-4">
                <table className="w-full">
                  <thead>
                    <tr>
                      <th className={thCls}>Ref</th>
                      {cfg.listColumns.map((k) => <th key={k} className={thCls}>{fieldOf(k)?.label.replace(/\s*\(.*\)$/, '') ?? k}</th>)}
                      <th className={thCls}>Attention</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map(({ r, alerts }) => (
                      <tr key={r.id} className="hover:bg-row cursor-pointer" onClick={() => router.push(registerPath(cfg, String(r.id)))}>
                        <td className={tdCls + ' whitespace-nowrap font-medium text-accent'}>
                          <Link href={registerPath(cfg, String(r.id))} onClick={(e) => e.stopPropagation()}>{refLabel(cfg, r)}</Link>
                        </td>
                        {cfg.listColumns.map((k) => {
                          const f = fieldOf(k)
                          const text = displayValue(f, r[k], ctx)
                          const long = f?.type === 'longtext'
                          return (
                            <td key={k} className={tdCls + (long ? ' max-w-md' : ' whitespace-nowrap')}>
                              {long ? <span className="line-clamp-2">{text}</span> : text || <span className="text-gray-400">—</span>}
                            </td>
                          )
                        })}
                        <td className={tdCls}>
                          <div className="flex flex-col gap-1">
                            {alerts.filter((a) => a.tone !== 'info').slice(0, 2).map((a, i) => <Badge key={i} tone={TONE[a.tone]}>{a.text}</Badge>)}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  )
}

/** ASIC IDR data report (every 6 months): one CSV row per complaint open at any time in the period. */
function IdrExport({ rows }: { rows: Row[] }) {
  const today = todayIso()
  const current = idrPeriod(today)
  const previous = idrPeriod(current.from.slice(5) === '01-01' ? `${Number(current.from.slice(0, 4)) - 1}-12-31` : `${current.from.slice(0, 4)}-06-30`)
  const [which, setWhich] = useState<'previous' | 'current'>('previous')
  const period = which === 'previous' ? previous : current
  const inPeriod = rows.filter((r) => inIdrPeriod(r, period.from, period.to))
  const problems = inPeriod.map((r) => ({ r, p: idrProblems(r) })).filter((x) => x.p.length)

  return (
    <Card className="mb-5" title="ASIC IDR data report" actions={
      <div className="flex gap-2 items-center">
        <select className={inputCls} value={which} onChange={(e) => setWhich(e.target.value as 'previous' | 'current')}>
          <option value="previous">{previous.label}</option>
          <option value="current">{current.label} (so far)</option>
        </select>
        <Button
          variant="secondary"
          disabled={inPeriod.length === 0}
          onClick={() => downloadCsv(`IDR data ${period.from} to ${period.to}.csv`, [IDR_CSV_HEADERS, ...inPeriod.map(idrRow)])}
        >
          <Download size={14} /> Download CSV
        </Button>
      </div>
    }>
      <p className="text-sm text-gray-700">
        {inPeriod.length === 0
          ? 'No complaints in this period — you still lodge the IDR report with ASIC, with no data file.'
          : `${inPeriod.length} complaint${inPeriod.length === 1 ? '' : 's'} to report (received in the period or open during it). Numeric codes only, as ASIC’s portal expects.`}
      </p>
      {problems.length > 0 && (
        <div className="mt-2 text-sm text-amber-800">
          Missing IDR data that ASIC will reject:
          <ul className="list-disc ml-5">
            {problems.map(({ r, p }) => <li key={String(r.id)}>C-{String(r.ref_no).padStart(4, '0')}: {p.join(', ')}</li>)}
          </ul>
        </div>
      )}
    </Card>
  )
}

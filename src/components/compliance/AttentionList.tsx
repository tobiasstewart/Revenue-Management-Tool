'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase'
import { todayIso } from '@/lib/periods'
import { refLabel, worstTone, type RegisterConfig, type Row, type RowAlert } from '@/lib/registers'
import { Badge, Card, Empty, Loading } from '@/components/ui'
import { registerPath } from './registerFields'

export interface RegisterSummary { cfg: RegisterConfig; total: number; open: number; bad: number; warn: number; items: AttentionItem[] }
export interface AttentionItem { cfg: RegisterConfig; row: Row; alerts: RowAlert[]; tone: 'bad' | 'warn' }

/** Every register's rows, summarised (a register the user can't read — RLS — is left out). */
export function useRegisterSummaries(configs: RegisterConfig[]) {
  const supabase = useMemo(() => createClient(), [])
  const [data, setData] = useState<RegisterSummary[] | null>(null)
  useEffect(() => {
    const today = todayIso()
    Promise.all(configs.map(async (cfg) => {
      const { data, error } = await supabase.from(cfg.table).select('*')
      if (error) return null
      const rows = (data ?? []) as Row[]
      const items: AttentionItem[] = []
      let bad = 0
      let warn = 0
      for (const row of rows) {
        const alerts = cfg.alerts(row, today)
        const tone = worstTone(alerts)
        if (tone === 'bad') bad++
        if (tone === 'warn') warn++
        if (tone === 'bad' || tone === 'warn') items.push({ cfg, row, alerts: alerts.filter((a) => a.tone !== 'info'), tone })
      }
      return { cfg, total: rows.length, open: rows.filter(cfg.isOpen).length, bad, warn, items }
    })).then((r) => setData(r.filter((x): x is RegisterSummary => !!x)))
  }, [supabase, configs])
  return data
}

export function AttentionList({ items, limit = 50 }: { items: AttentionItem[] | null; limit?: number }) {
  if (!items) return <Loading />
  if (items.length === 0) return <Empty>Nothing overdue or needing action.</Empty>
  const sorted = [...items].sort((a, b) => (a.tone === b.tone ? 0 : a.tone === 'bad' ? -1 : 1))
  return (
    <ul className="divide-y divide-gray-100 -my-2">
      {sorted.slice(0, limit).map(({ cfg, row, alerts, tone }) => (
        <li key={cfg.key + String(row.id)} className="py-2 flex flex-wrap items-start gap-2">
          <Badge tone={tone === 'bad' ? 'bad' : 'warn'}>{refLabel(cfg, row)}</Badge>
          <Link href={registerPath(cfg, String(row.id))} className="flex-1 min-w-[12rem] text-sm hover:underline">
            <span className="text-gray-500">{cfg.title.replace(/ register$/i, '')}: </span>{cfg.summary(row) || '(no description)'}
            <span className="block text-xs text-gray-600">{alerts.map((a) => a.text).join(' · ')}</span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

export function RegisterTiles({ summaries, compact }: { summaries: RegisterSummary[]; compact?: boolean }) {
  return (
    <div className={compact ? 'grid gap-2' : 'grid sm:grid-cols-2 lg:grid-cols-3 gap-3'}>
      {summaries.map((s) => (
        <Link key={s.cfg.key} href={registerPath(s.cfg)} className={'block rounded-lg border border-gray-200 bg-white hover:border-brand ' + (compact ? 'p-3' : 'p-4')}>
          <div className="font-semibold text-gray-800">{s.cfg.title}</div>
          <div className="mt-2 flex flex-wrap gap-2 text-sm">
            <span className="text-gray-600">{s.total} recorded</span>
            <span className="text-gray-600">· {s.open} open</span>
            {s.bad > 0 && <Badge tone="bad">{s.bad} overdue</Badge>}
            {s.warn > 0 && <Badge tone="warn">{s.warn} to check</Badge>}
            {s.total > 0 && s.bad === 0 && s.warn === 0 && <Badge tone="brand">Up to date</Badge>}
          </div>
        </Link>
      ))}
    </div>
  )
}

export function SectionAttention({ configs, title = 'Needs attention' }: { configs: RegisterConfig[]; title?: string }) {
  const summaries = useRegisterSummaries(configs)
  return (
    <div className="space-y-5">
      {summaries ? <RegisterTiles summaries={summaries} /> : <Loading />}
      <Card title={title}>
        <AttentionList items={summaries ? summaries.flatMap((s) => s.items) : null} />
      </Card>
    </div>
  )
}

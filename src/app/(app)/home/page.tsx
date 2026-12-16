'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase'
import { loadClosedMonths } from '@/lib/data'
import { REGISTERS } from '@/lib/registers'
import { reviewState } from '@/lib/documents'
import { cpdAdviser, cpdProgress, currentPlan, CPD_STATUS_LABEL, type CpdActivity, type CpdPlan } from '@/lib/cpd'
import { piAlert, profileAlert } from '@/lib/licensee'
import { taskState, type Task } from '@/lib/calendar'
import { addMonths, dateLabel, monthLabel, todayIso } from '@/lib/periods'
import { useMe } from '@/lib/use-me'
import type { Adviser } from '@/lib/types'
import { AttentionList, RegisterTiles, useRegisterSummaries } from '@/components/compliance/AttentionList'
import { Badge, Card, Empty, Loading, PageHeader } from '@/components/ui'

interface Item { tone: 'bad' | 'warn'; label: string; text: string; href: string }

export default function HomePage() {
  const supabase = useMemo(() => createClient(), [])
  const me = useMe()
  const summaries = useRegisterSummaries(REGISTERS)
  const [items, setItems] = useState<Item[] | null>(null)
  const [closed, setClosed] = useState<boolean | null>(null)
  const today = todayIso()
  const lastMonth = addMonths(today, -1)

  useEffect(() => {
    if (!me) return
    loadClosedMonths(supabase).then((s) => setClosed(s.has(lastMonth))).catch(() => setClosed(null))
    Promise.all([
      supabase.from('compliance_tasks').select('*').is('completed_at', null).order('due_date'),
      supabase.from('documents').select('id, title, section, version, status, next_review_date, requires_ack').neq('status', 'archived'),
      supabase.from('document_acks').select('document_id, version').eq('user_id', me.id),
      supabase.from('advisers').select('*').eq('is_active', true),
      supabase.from('cpd_plans').select('*'),
      supabase.from('cpd_activities').select('adviser_id, activity_date, hours, approved, activity_type, area_hours'),
      supabase.from('firm_settings').select('pi_period_to, pi_insurer').maybeSingle(),
    ]).then(([tasks, docs, acks, advisers, plans, acts, fs]) => {
      const out: Item[] = []
      for (const t of (tasks.data ?? []) as Task[]) {
        const st = taskState(t, today)
        if (st === 'overdue' || st === 'due_soon') out.push({ tone: st === 'overdue' ? 'bad' : 'warn', label: 'Calendar', text: `${t.title} — ${st === 'overdue' ? 'was due' : 'due'} ${dateLabel(t.due_date)}`, href: '/calendar' })
      }
      const acked = new Set((acks.data ?? []).map((a) => `${a.document_id}|${a.version}`))
      for (const d of docs.data ?? []) {
        const rs = reviewState(d, today)
        if (me.isAdmin && (rs === 'overdue' || rs === 'due_soon')) out.push({ tone: rs === 'overdue' ? 'bad' : 'warn', label: 'Document review', text: `${d.title} — review ${rs === 'overdue' ? 'overdue since' : 'due'} ${dateLabel(d.next_review_date)}`, href: `/documents/${d.id}` })
        if (d.requires_ack && d.status === 'current' && !acked.has(`${d.id}|${d.version ?? ''}`)) out.push({ tone: 'warn', label: 'To read', text: `${d.title}${d.version ? ` v${d.version}` : ''} — read and acknowledge`, href: `/documents/${d.id}` })
      }
      const planRows = (plans.data ?? []) as (CpdPlan & { adviser_id: string })[]
      const actRows = (acts.data ?? []) as (CpdActivity & { adviser_id: string })[]
      for (const a of (advisers.data ?? []) as Adviser[]) {
        const plan = currentPlan(planRows.filter((p) => p.adviser_id === a.id), today)
        if (!plan) out.push({ tone: 'warn', label: 'CPD', text: `${a.name} has no CPD plan`, href: `/cpd/${a.id}` })
        else {
          const p = cpdProgress(cpdAdviser(a), plan, actRows.filter((x) => x.adviser_id === a.id), today)
          if (p.status === 'behind' || p.status === 'not_met') {
            const daysLeft = Math.round((Date.parse(plan.year_end) - Date.parse(today)) / 86400000)
            out.push({ tone: p.status === 'not_met' || daysLeft < 60 ? 'bad' : 'warn', label: 'CPD', text: `${a.name}: ${CPD_STATUS_LABEL[p.status].toLowerCase()} — ${p.counted} of ${p.target} h, year ends ${dateLabel(plan.year_end)}`, href: `/cpd/${a.id}` })
          }
        }
        const pa = profileAlert(a.profile_reviewed_date, today)
        if (me.isAdmin && pa && pa.tone !== 'info') out.push({ tone: pa.tone, label: 'Adviser profile', text: `${a.name}: ${pa.text.replace(/(\d{4}-\d{2}-\d{2})/, (d) => dateLabel(d))}`, href: `/fsg/advisers/${a.id}` })
      }
      if (fs.data) {
        const pi = piAlert(fs.data, today)
        if (pi && pi.tone !== 'info') out.push({ tone: pi.tone, label: 'PI insurance', text: pi.text.replace(/(\d{4}-\d{2}-\d{2})/, (d) => dateLabel(d)), href: '/fsg' })
      }
      setItems(out.sort((x, y) => (x.tone === y.tone ? 0 : x.tone === 'bad' ? -1 : 1)))
    })
  }, [supabase, me, today, lastMonth])

  const registerItems = summaries ? summaries.flatMap((s) => s.items) : null
  const bad = (items ?? []).filter((i) => i.tone === 'bad').length + (registerItems ?? []).filter((i) => i.tone === 'bad').length

  return (
    <div>
      <PageHeader
        title={`Good ${new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 17 ? 'afternoon' : 'evening'}${me?.name ? `, ${me.name.split(' ')[0]}` : ''}`}
        sub="What needs attention across revenue, compliance and the licence."
      />
      <div className="grid lg:grid-cols-[1fr_20rem] gap-5 items-start">
        <div className="space-y-5">
          <Card title="Needs attention" actions={bad > 0 && <Badge tone="bad">{bad} overdue</Badge>}>
            {!items ? <Loading /> : items.length === 0 ? <Empty>Nothing outstanding outside the registers.</Empty> : (
              <ul className="divide-y divide-gray-100 -my-2">
                {items.map((i, n) => (
                  <li key={n} className="py-2 flex gap-2 items-start">
                    <Badge tone={i.tone}>{i.label}</Badge>
                    <Link href={i.href} className="text-sm hover:underline flex-1">{i.text}</Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Registers — open items">
            <AttentionList items={registerItems} limit={15} />
          </Card>
        </div>
        <div className="space-y-5">
          <Card title="Revenue">
            <p className="text-sm">
              {monthLabel(lastMonth)}:{' '}
              {closed === null ? '…' : closed ? <Badge tone="brand">Closed</Badge> : <Badge tone="warn">Not closed yet</Badge>}
            </p>
            <div className="mt-3 flex flex-col gap-1 text-sm">
              <Link className="text-accent hover:underline" href="/dashboard">Revenue dashboard</Link>
              <Link className="text-accent hover:underline" href="/close">Month-end close</Link>
              <Link className="text-accent hover:underline" href="/review">Review queue</Link>
            </div>
          </Card>
          {summaries && <RegisterTiles summaries={summaries} compact />}
        </div>
      </div>
    </div>
  )
}

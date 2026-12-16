'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase'
import { CPD_STATUS_LABEL, CPD_STATUS_TONE, cpdAdviser, cpdProgress, currentPlan, type CpdActivity, type CpdPlan, type CpdProgress } from '@/lib/cpd'
import { dateLabel, todayIso } from '@/lib/periods'
import type { Adviser } from '@/lib/types'
import { Badge, Card, Empty, ErrorBanner, Loading, PageHeader, tdCls, thCls } from '@/components/ui'

type Plan = CpdPlan & { id: string; adviser_id: string }
type Activity = CpdActivity & { adviser_id: string }

export default function CpdOverview() {
  const supabase = useMemo(() => createClient(), [])
  const [advisers, setAdvisers] = useState<Adviser[] | null>(null)
  const [plans, setPlans] = useState<Plan[]>([])
  const [acts, setActs] = useState<Activity[]>([])
  const [error, setError] = useState<string | null>(null)
  const today = todayIso()

  useEffect(() => {
    Promise.all([
      supabase.from('advisers').select('*').eq('is_active', true).order('name'),
      supabase.from('cpd_plans').select('*'),
      supabase.from('cpd_activities').select('adviser_id, activity_date, hours, approved, activity_type, area_hours'),
    ]).then(([a, p, c]) => {
      const err = a.error ?? p.error ?? c.error
      if (err) return setError(err.message)
      setAdvisers(a.data as Adviser[])
      setPlans(p.data as Plan[])
      setActs(c.data as Activity[])
    })
  }, [supabase])

  return (
    <div>
      <PageHeader
        title="CPD"
        sub="Each relevant provider needs 40 hours per CPD year (36 if part-time), with minimum hours by area and at least 70% licensee-approved. Each adviser’s CPD year runs from their own plan."
      />
      <ErrorBanner error={error} />
      {!advisers ? <Loading /> : advisers.length === 0 ? <Empty>No active advisers.</Empty> : (
        <Card>
          <div className="overflow-x-auto -m-4">
            <table className="w-full">
              <thead>
                <tr>
                  <th className={thCls}>Adviser</th><th className={thCls}>CPD year</th><th className={thCls}>Hours</th>
                  <th className={thCls}>Progress</th><th className={thCls}>Status</th><th className={thCls}>Still needed</th>
                </tr>
              </thead>
              <tbody>
                {advisers.map((a) => {
                  const plan = currentPlan(plans.filter((p) => p.adviser_id === a.id), today)
                  const prog = plan ? cpdProgress(cpdAdviser(a), plan, acts.filter((x) => x.adviser_id === a.id), today) : null
                  return (
                    <tr key={a.id} className="hover:bg-row">
                      <td className={tdCls}><Link className="text-accent font-medium hover:underline" href={`/cpd/${a.id}`}>{a.name}</Link></td>
                      <td className={tdCls + ' whitespace-nowrap'}>{plan ? `${dateLabel(plan.year_start)} – ${dateLabel(plan.year_end)}` : <span className="text-gray-400">No plan</span>}</td>
                      <td className={tdCls + ' whitespace-nowrap tabular-nums'}>{prog ? `${prog.counted} / ${prog.target}` : '—'}</td>
                      <td className={tdCls + ' min-w-[10rem]'}>
                        {prog && (
                          <div className="relative h-2 bg-gray-200 rounded">
                            <div className="absolute h-2 bg-brand rounded" style={{ width: `${Math.min(100, (100 * prog.counted) / prog.target)}%` }} />
                            <div className="absolute -top-1 h-4 w-0.5 bg-gray-600" title="Expected by now" style={{ left: `${Math.min(100, 100 * prog.elapsed)}%` }} />
                          </div>
                        )}
                      </td>
                      <td className={tdCls}>{prog ? <Badge tone={CPD_STATUS_TONE[prog.status]}>{CPD_STATUS_LABEL[prog.status]}</Badge> : <Badge tone="warn">Set up a plan</Badge>}</td>
                      <td className={tdCls + ' text-xs text-gray-600'}>{prog?.shortfalls.slice(0, 3).join(' · ')}</td>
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

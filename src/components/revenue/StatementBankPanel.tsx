'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Link2, Undo2 } from 'lucide-react'
import { createClient } from '@/lib/supabase'
import { errorMessage } from '@/lib/data'
import { groupTolerance, matchGroups, suggestCredits, type MatchGroup } from '@/lib/bank'
import { BANK_TXN_COLUMNS, linkGroup, loadCreditsById, loadLinks, loadStatementsById, unlinkGroup } from '@/lib/bank-data'
import { fmtMoney } from '@/lib/money'
import { dateLabel, monthKey } from '@/lib/periods'
import type { BankTransaction } from '@/lib/types'
import { Badge, Button, Card, ErrorBanner } from '@/components/ui'

/**
 * The bank credit(s) a statement was paid by, or the likely ones to match.
 * `onChanged` fires after a match/unmatch, which may have updated the
 * statement's deposit and received date.
 */
export function StatementBankPanel({ statementId, providerId, receivedDate, inclCents, onChanged }: {
  statementId: string
  providerId: string
  receivedDate: string
  inclCents: number
  onChanged: () => void
}) {
  const supabase = useMemo(() => createClient(), [])
  const [group, setGroup] = useState<MatchGroup | null>(null)
  const [credits, setCredits] = useState<BankTransaction[]>([])
  const [others, setOthers] = useState<number>(0)
  const [candidates, setCandidates] = useState<BankTransaction[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const mine = await loadLinks(supabase, { statementIds: [statementId] })
      if (mine.length) {
        // Follow the group out: other statements the same credits pay, and their other credits.
        const all = await loadLinks(supabase, { creditIds: mine.map((l) => l.bank_transaction_id) })
        const sIds = [...new Set(all.map((l) => l.statement_id))]
        const links = await loadLinks(supabase, { statementIds: sIds })
        const cIds = [...new Set(links.map((l) => l.bank_transaction_id))]
        const [cs, ss] = await Promise.all([loadCreditsById(supabase, cIds), loadStatementsById(supabase, sIds)])
        const g = matchGroups(links, new Map(cs.map((c) => [c.id, c.amount_cents])), new Map(ss.map((s) => [s.id, s.inclCents])))
          .find((x) => x.statementIds.includes(statementId)) ?? null
        setGroup(g)
        setCredits(cs.sort((a, b) => a.txn_date.localeCompare(b.txn_date)))
        setOthers(sIds.length - 1)
        setCandidates(null)
        return
      }
      setGroup(null)
      setCredits([])
      const shift = (n: number) => new Date(Date.parse(`${receivedDate}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
      const { data, error } = await supabase.from('bank_transactions').select(BANK_TXN_COLUMNS)
        .eq('provider_id', providerId).eq('status', 'open').gte('txn_date', shift(-45)).lte('txn_date', shift(45))
      if (error) throw new Error(error.message)
      const open = (data ?? []) as BankTransaction[]
      const linked = new Set((await loadLinks(supabase, { creditIds: open.map((c) => c.id) })).map((l) => l.bank_transaction_id))
      const free = open.filter((c) => !linked.has(c.id))
      const ranked = suggestCredits(
        { id: statementId, providerId, receivedDate, inclCents },
        free.map((c) => ({ id: c.id, providerId: c.provider_id, date: c.txn_date, amountCents: c.amount_cents })),
        4
      )
      setCandidates(ranked.map((r) => free.find((c) => c.id === r.id)!))
    } catch (e) {
      setError(errorMessage(e))
    }
  }, [supabase, statementId, providerId, receivedDate, inclCents])

  useEffect(() => { load() }, [load])

  async function run(fn: () => Promise<string[]>) {
    setBusy(true)
    setError(null)
    try {
      const problems = await fn()
      if (problems.length) setError(`Matched, but the statement couldn't take the bank figures: ${problems.join('; ')}`)
      await load()
      onChanged()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const month = monthKey(receivedDate)
  return (
    <Card title="Bank credit" actions={<Link href={`/bank?month=${month}`} className="text-sm text-accent hover:underline">Bank reconciliation →</Link>}>
      <ErrorBanner error={error} />
      {group ? (
        <div className="space-y-2 text-sm">
          {credits.map((c) => (
            <div key={c.id} className="flex flex-wrap items-center gap-3">
              <span className="tabular-nums w-24">{dateLabel(c.txn_date)}</span>
              <span className="flex-1">{c.description}</span>
              <span className="tabular-nums font-medium">{fmtMoney(c.amount_cents)}</span>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {group.balanced ? <Badge tone="brand">reconciled</Badge> : <Badge tone="warn">differs by {fmtMoney(group.diff)}</Badge>}
            {others > 0 && <span className="text-xs text-gray-500">The same credit{credits.length > 1 ? 's pay' : ' pays'} {others} other statement{others > 1 ? 's' : ''}.</span>}
            <Button variant="secondary" className="!py-1 !text-xs ml-auto" disabled={busy} onClick={() => {
              if (confirm('Unmatch this statement from its bank credit?')) run(() => unlinkGroup(supabase, group.creditIds, group.statementIds))
            }}><Undo2 size={12} /> Unmatch</Button>
          </div>
        </div>
      ) : candidates === null ? (
        <p className="text-sm text-gray-500">Loading…</p>
      ) : !candidates.length ? (
        <p className="text-sm text-gray-500">Not matched. No unmatched credit from this provider within 45 days — upload the bank statement, or check the provider on the credit on the Bank reconciliation page.</p>
      ) : (
        <div className="space-y-1.5 text-sm">
          <p className="text-gray-600">Not matched yet. Likely credits:</p>
          {candidates.map((c) => {
            const d = c.amount_cents - inclCents
            const agrees = Math.abs(d) <= groupTolerance(1, 1)
            return (
              <div key={c.id} className="flex flex-wrap items-center gap-3 rounded border border-gray-200 px-3 py-2">
                <span className="tabular-nums w-24">{dateLabel(c.txn_date)}</span>
                <span className="flex-1">{c.description}</span>
                <span className="tabular-nums font-medium">{fmtMoney(c.amount_cents)}</span>
                {agrees ? <Badge tone="brand">agrees</Badge> : <Badge tone="warn">differs by {fmtMoney(d)}</Badge>}
                <Button variant="secondary" className="!py-1 !text-xs" disabled={busy} onClick={() => {
                  let note: string | null = null
                  if (!agrees) {
                    note = prompt(`The credit and statement differ by ${fmtMoney(d)}. Why match them anyway?`)?.trim() || null
                    if (!note) return
                  }
                  run(() => linkGroup(supabase, [c.id], [statementId], 'manual', note))
                }}><Link2 size={12} /> Match</Button>
              </div>
            )
          })}
        </div>
      )}
    </Card>
  )
}

'use client'

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { Download, Link2, Trash2, Undo2, Upload, Wand2 } from 'lucide-react'
import { createClient } from '@/lib/supabase'
import { byId, errorMessage, loadClosedMonths, loadLookups, type Lookups } from '@/lib/data'
import {
  groupTolerance, matchGroups, normaliseBankText, stripBankPrefix, suggestCredits, suggestPattern, suggestStatements,
  type CreditLite, type MatchGroup, type StatementLite,
} from '@/lib/bank'
import {
  linkGroup, loadBankReferences, loadCredits, loadCreditsById, loadLinks, loadStatementsById, loadStatementsWithTotals,
  recordClientDeposit, runAutoMatch, unlinkGroup,
} from '@/lib/bank-data'
import { FEE_TYPES, FEE_TYPE_LABELS, type FeeType } from '@/lib/fee-type'
import { createHousehold } from '@/lib/line-actions'
import { fmtMoney } from '@/lib/money'
import { dateLabel, firstOfMonth, generationMonthFor, lastOfMonth, monthKey, monthLabel, todayIso, addMonths, type IsoDate, type MonthKey } from '@/lib/periods'
import type { BankMatch, BankStatement, BankTransaction, Statement } from '@/lib/types'
import { Badge, Button, Card, Empty, ErrorBanner, Field, LinkButton, Loading, Notice, PageHeader, Stat, inputCls, tdCls, tdNumCls, thCls, thNumCls } from '@/components/ui'
import { MonthSelect } from '@/components/revenue/PeriodControls'
import { HouseholdPicker } from '@/components/revenue/HouseholdPicker'

type StatementRow = Statement & { inclCents: number; lineCount: number }
type Filter = 'todo' | 'matched' | 'ignored' | 'all'

const addDays = (d: IsoDate, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
const creditLite = (c: BankTransaction): CreditLite => ({ id: c.id, providerId: c.provider_id, date: c.txn_date, amountCents: c.amount_cents })
const stmtLite = (s: StatementRow): StatementLite => ({ id: s.id, providerId: s.provider_id, receivedDate: s.received_date, inclCents: s.inclCents })

function BankReconciliation() {
  const supabase = useMemo(() => createClient(), [])
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const month: MonthKey = params.get('month') ?? addMonths(monthKey(todayIso()), -1)

  const [lookups, setLookups] = useState<Lookups | null>(null)
  const [refs, setRefs] = useState<{ id: string; provider_id: string; pattern: string; label: string | null }[]>([])
  const [closedMonths, setClosedMonths] = useState<Set<string>>(new Set())
  const [credits, setCredits] = useState<BankTransaction[] | null>(null)
  const [stmts, setStmts] = useState<StatementRow[]>([])
  const [links, setLinks] = useState<BankMatch[]>([])
  const [bankStatements, setBankStatements] = useState<BankStatement[]>([])
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('todo')
  const [selC, setSelC] = useState<Set<string>>(new Set())
  const [selS, setSelS] = useState<Set<string>>(new Set())
  const [matchNote, setMatchNote] = useState('')
  const [wide, setWide] = useState(false)
  const [depositFor, setDepositFor] = useState<BankTransaction | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    Promise.all([loadLookups(supabase), loadBankReferences(supabase), loadClosedMonths(supabase)])
      .then(([l, r, c]) => { setLookups(l); setRefs(r); setClosedMonths(c) })
      .catch((e) => setError(errorMessage(e)))
  }, [supabase])

  const from = firstOfMonth(month)
  const to = lastOfMonth(month)

  const load = useCallback(async () => {
    try {
      const lo = addDays(from, -45)
      const hi = addDays(to, 45)
      const [cs, ss, bs] = await Promise.all([
        loadCredits(supabase, lo, hi),
        loadStatementsWithTotals(supabase, lo, hi),
        supabase.from('bank_statements').select('*').order('period_start', { ascending: false }).limit(36),
      ])
      if (bs.error) throw new Error(bs.error.message)
      const ls = await loadLinks(supabase, { creditIds: cs.map((c) => c.id), statementIds: ss.map((s) => s.id) })
      // Group members outside the window still count towards their group's totals.
      const haveC = new Set(cs.map((c) => c.id))
      const haveS = new Set(ss.map((s) => s.id))
      const [moreC, moreS] = await Promise.all([
        loadCreditsById(supabase, [...new Set(ls.map((l) => l.bank_transaction_id))].filter((id) => !haveC.has(id))),
        loadStatementsById(supabase, [...new Set(ls.map((l) => l.statement_id))].filter((id) => !haveS.has(id))),
      ])
      setCredits([...cs, ...moreC])
      setStmts([...ss, ...moreS])
      setLinks(ls)
      setBankStatements((bs.data ?? []) as BankStatement[])
      setSelC(new Set())
      setSelS(new Set())
      setMatchNote('')
    } catch (e) {
      setError(errorMessage(e))
    }
  }, [supabase, from, to])

  useEffect(() => { setCredits(null); load() }, [load])

  const groups = useMemo(() => matchGroups(
    links,
    new Map((credits ?? []).map((c) => [c.id, c.amount_cents])),
    new Map(stmts.map((s) => [s.id, s.inclCents])),
  ), [links, credits, stmts])
  const groupOfCredit = useMemo(() => new Map(groups.flatMap((g) => g.creditIds.map((id) => [id, g] as const))), [groups])
  const groupOfStmt = useMemo(() => new Map(groups.flatMap((g) => g.statementIds.map((id) => [id, g] as const))), [groups])

  if (!lookups || !credits) return <><ErrorBanner error={error} /><Loading /></>

  const providers = byId(lookups.providers)
  const creditById = byId(credits)
  const stmtById = byId(stmts)
  const inMonth = (d: IsoDate) => d >= from && d <= to
  const monthCredits = credits.filter((c) => inMonth(c.txn_date))
  const freeCredits = credits.filter((c) => c.status === 'open' && !groupOfCredit.has(c.id))
  const freeStmts = stmts.filter((s) => !groupOfStmt.has(s.id))
  const stmtsToShow = freeStmts.filter((s) => wide || inMonth(s.received_date))
  const matchedC = monthCredits.filter((c) => groupOfCredit.has(c.id))
  const todoC = monthCredits.filter((c) => c.status === 'open' && !groupOfCredit.has(c.id))
  const ignoredC = monthCredits.filter((c) => c.status === 'ignored')
  const differs = groups.filter((g) => !g.balanced && g.creditIds.some((id) => inMonth(creditById.get(id)?.txn_date ?? '')))
  const sum = (xs: BankTransaction[]) => xs.reduce((a, c) => a + c.amount_cents, 0)
  const shown = { todo: todoC, matched: matchedC, ignored: ignoredC, all: monthCredits }[filter]
  const clientProviders = lookups.providers.filter((p) => p.provider_type === 'client_direct' && p.is_active)

  const coverage = bankStatements.filter((b) => b.period_start && b.period_end && b.period_start <= to && b.period_end >= from)

  function setMonth(m: MonthKey) {
    setFilter('todo')
    router.replace(`${pathname}?month=${m}`)
  }

  async function act(fn: () => Promise<string | void>) {
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      const msg = await fn()
      if (msg) setMessage(msg)
      await load()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  const problemsText = (p: string[]) => (p.length ? ` Not every statement could take the bank figures: ${[...new Set(p)].join('; ')}` : '')

  const autoMatchNow = () => act(async () => {
    const r = await runAutoMatch(supabase, from, to)
    return `${r.matched ? `Matched ${r.matched} automatically.` : 'Nothing more could be matched automatically.'}${problemsText(r.problems)}`
  })

  const match = (creditIds: string[], statementIds: string[], note: string | null) => act(async () => {
    const p = await linkGroup(supabase, creditIds, statementIds, 'manual', note)
    return `Matched.${problemsText(p)}`
  })

  const unmatch = (g: MatchGroup) => act(async () => {
    if (!confirm('Unmatch these?')) return
    const p = await unlinkGroup(supabase, g.creditIds, g.statementIds)
    return `Unmatched.${problemsText(p)}`
  })

  const setProvider = (c: BankTransaction, providerId: string) => act(async () => {
    const { error } = await supabase.from('bank_transactions')
      .update({ provider_id: providerId || null, provider_source: providerId ? 'manual' : null }).eq('id', c.id)
    if (error) throw new Error(error.message)
  })

  const remember = (c: BankTransaction) => act(async () => {
    if (!c.provider_id) return
    const suggestion = suggestPattern(c.description) || normaliseBankText(stripBankPrefix(c.description))
    const typed = prompt(
      `Remember: bank descriptions containing this text are from ${providers.get(c.provider_id)?.name}. Keep it to the part that's the same every time.`,
      suggestion
    )
    const pattern = normaliseBankText(typed)
    if (!pattern) return
    if (pattern.length < 3) throw new Error('Use at least 3 characters')
    const { error } = await supabase.from('bank_references')
      .upsert({ provider_id: c.provider_id, pattern, label: c.description }, { onConflict: 'firm_id,pattern' })
    if (error) throw new Error(error.message)
    // Apply it to the other credits still waiting for a provider.
    const others = credits!.filter((x) => !x.provider_id && x.id !== c.id && normaliseBankText(x.description).includes(pattern))
    if (others.length) {
      const res = await supabase.from('bank_transactions').update({ provider_id: c.provider_id, provider_source: 'rule' }).in('id', others.map((x) => x.id))
      if (res.error) throw new Error(res.error.message)
    }
    setRefs(await loadBankReferences(supabase))
    return `Saved “${pattern}” → ${providers.get(c.provider_id)?.name}.${others.length ? ` Applied to ${others.length} more credit${others.length > 1 ? 's' : ''}.` : ''}`
  })

  const ignore = (c: BankTransaction) => act(async () => {
    const reason = prompt('Why isn’t this credit revenue? (e.g. transfer between accounts, interest, refund)')
    if (!reason?.trim()) return
    const { error } = await supabase.from('bank_transactions').update({ status: 'ignored', note: reason.trim() }).eq('id', c.id)
    if (error) throw new Error(error.message)
  })

  const restore = (c: BankTransaction) => act(async () => {
    const { error } = await supabase.from('bank_transactions').update({ status: 'open', note: null }).eq('id', c.id)
    if (error) throw new Error(error.message)
  })

  /** A statement whose bank credit landed in another month: move it there (revenue month too, if it was the default). */
  const moveToBankDate = (s: StatementRow, date: IsoDate) => act(async () => {
    const p = providers.get(s.provider_id)
    const wasDefault = p && s.generation_month === firstOfMonth(generationMonthFor(s.received_date, p.generation_offset_months))
    if (!confirm(`Move this ${p?.name ?? ''} statement from ${dateLabel(s.received_date)} to ${dateLabel(date)}? It is then paid out with ${monthLabel(date)}.`)) return
    const patch: Partial<Statement> = { received_date: date }
    if (wasDefault) patch.generation_month = firstOfMonth(generationMonthFor(date, p!.generation_offset_months))
    const { error } = await supabase.from('statements').update(patch).eq('id', s.id)
    if (error) throw new Error(error.message)
    return `Statement moved to ${dateLabel(date)}.`
  })

  const removeBankStatement = (b: BankStatement) => act(async () => {
    if (!confirm(`Delete the ${b.account_name} upload (${b.credit_count} credits) and its matches? The commission statements stay.`)) return
    if (b.storage_path) await supabase.storage.from('statements').remove([b.storage_path])
    const { error } = await supabase.from('bank_statements').delete().eq('id', b.id)
    if (error) throw new Error(error.message)
    return 'Bank statement deleted.'
  })

  const removeRule = (id: string) => act(async () => {
    const { error } = await supabase.from('bank_references').delete().eq('id', id)
    if (error) throw new Error(error.message)
    setRefs((r) => r.filter((x) => x.id !== id))
  })

  async function download(b: BankStatement) {
    if (!b.storage_path) return
    const { data, error } = await supabase.storage.from('statements').createSignedUrl(b.storage_path, 60, { download: b.file_name ?? true })
    if (error) return setError(error.message)
    window.location.href = data.signedUrl
  }

  const toggle = (set: Set<string>, id: string, on: boolean) => {
    const next = new Set(set)
    if (on) next.add(id)
    else next.delete(id)
    return next
  }

  // Selection → one manual match.
  const selCredits = [...selC].map((id) => creditById.get(id)).filter((c): c is BankTransaction => !!c)
  const selStmts = [...selS].map((id) => stmtById.get(id)).filter((s): s is StatementRow => !!s)
  const selDiff = sum(selCredits) - selStmts.reduce((a, s) => a + s.inclCents, 0)
  const selBalanced = Math.abs(selDiff) <= groupTolerance(selCredits.length, selStmts.length)
  const selProviders = new Set([...selCredits.map((c) => c.provider_id), ...selStmts.map((s) => s.provider_id)])

  const stmtLabel = (s: StatementRow) => `${providers.get(s.provider_id)?.name ?? 'Statement'} · ${dateLabel(s.received_date)} · ${fmtMoney(s.inclCents)}`

  return (
    <div className="space-y-5">
      <PageHeader
        title="Bank reconciliation"
        sub="Every credit into the business account, matched to the commission statement that paid it."
        actions={<>
          <Button variant="secondary" disabled={busy} onClick={autoMatchNow}><Wand2 size={15} /> Auto-match</Button>
          <LinkButton href="/bank/new"><Upload size={15} /> Upload bank statement</LinkButton>
        </>}
      />
      <div className="flex flex-wrap items-center gap-3">
        <MonthSelect value={month} onChange={setMonth} />
        <span className="text-sm text-gray-500">
          {coverage.length
            ? <>Bank exports cover {coverage.map((b) => `${dateLabel(b.period_start)} – ${dateLabel(b.period_end)}`).join(', ')}</>
            : 'No bank export uploaded for this month yet.'}
        </span>
      </div>
      <ErrorBanner error={error} />
      {message && <Notice>{message}</Notice>}

      <div className="grid gap-3 md:grid-cols-5">
        <Stat label="Credits" value={fmtMoney(sum(monthCredits))} sub={`${monthCredits.length} in ${monthLabel(month)}`} />
        <Stat label="Matched" value={fmtMoney(sum(matchedC))} sub={`${matchedC.length} credits`} tone={matchedC.length && !todoC.length ? 'brand' : undefined} />
        <Stat label="To match" value={fmtMoney(sum(todoC))} sub={`${todoC.length} credits`} tone={todoC.length ? 'warn' : undefined} />
        <Stat label="Amounts differ" value={String(differs.length)} sub="matched, not balancing" tone={differs.length ? 'warn' : undefined} />
        <Stat label="Statements with no credit" value={String(freeStmts.filter((s) => inMonth(s.received_date)).length)} sub={`received in ${monthLabel(month)}`} tone={freeStmts.some((s) => inMonth(s.received_date)) ? 'warn' : undefined} />
      </div>

      {depositFor && (
        <ClientDepositForm
          credit={depositFor}
          lookups={lookups}
          clientProviders={clientProviders}
          closed={closedMonths.has(monthKey(depositFor.txn_date))}
          onCancel={() => setDepositFor(null)}
          onHouseholdCreated={(h) => setLookups((l) => l && ({ ...l, households: [...l.households, h].sort((a, b) => a.name.localeCompare(b.name)) }))}
          onSave={(args) => act(async () => {
            await recordClientDeposit(supabase, { credit: depositFor, ...args })
            setDepositFor(null)
            return `Recorded as a client deposit received ${dateLabel(depositFor.txn_date)} — it's now a matched statement.`
          })}
        />
      )}

      {(selC.size > 0 || selS.size > 0) && (
        <div className="sticky top-0 z-10 rounded-lg border border-brand bg-brand-light p-3 text-sm flex flex-wrap items-center gap-3">
          <span><strong>{selCredits.length}</strong> credit{selCredits.length === 1 ? '' : 's'} {fmtMoney(sum(selCredits))}</span>
          <span>↔</span>
          <span><strong>{selStmts.length}</strong> statement{selStmts.length === 1 ? '' : 's'} {fmtMoney(selStmts.reduce((a, s) => a + s.inclCents, 0))}</span>
          {selCredits.length > 0 && selStmts.length > 0 && (selBalanced ? <Badge tone="brand">balances</Badge> : <Badge tone="warn">differs by {fmtMoney(selDiff)}</Badge>)}
          {selProviders.size > 1 && <Badge tone="warn">different providers</Badge>}
          {!selBalanced && selCredits.length > 0 && selStmts.length > 0 && (
            <input className={`${inputCls} flex-1 min-w-48`} placeholder="Why it differs (required)" value={matchNote} onChange={(e) => setMatchNote(e.target.value)} />
          )}
          <span className="ml-auto flex gap-2">
            <Button variant="secondary" onClick={() => { setSelC(new Set()); setSelS(new Set()) }}>Clear</Button>
            <Button
              disabled={busy || !selCredits.length || !selStmts.length || (!selBalanced && !matchNote.trim())}
              onClick={() => match(selCredits.map((c) => c.id), selStmts.map((s) => s.id), selBalanced ? null : matchNote.trim())}
            ><Link2 size={15} /> Match selected</Button>
          </span>
        </div>
      )}

      <Card
        title={`Bank credits — ${monthLabel(month)}`}
        actions={
          <div className="inline-flex rounded border border-gray-300 overflow-hidden text-sm">
            {([['todo', `To match (${todoC.length})`], ['matched', `Matched (${matchedC.length})`], ['ignored', `Not revenue (${ignoredC.length})`], ['all', `All (${monthCredits.length})`]] as [Filter, string][]).map(([f, label]) => (
              <button key={f} type="button" onClick={() => setFilter(f)} className={`px-3 py-1.5 ${filter === f ? 'bg-brand text-white' : 'bg-white text-gray-700 hover:bg-gray-50'}`}>{label}</button>
            ))}
          </div>
        }
      >
        {!monthCredits.length ? (
          <Empty>No credits for {monthLabel(month)}. <Link href="/bank/new" className="underline">Upload the bank statement</Link>.</Empty>
        ) : !shown.length ? (
          <Empty>{filter === 'todo' ? 'Every credit this month is matched or set aside.' : 'Nothing here.'}</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full">
              <thead>
                <tr>
                  <th className={thCls}></th>
                  <th className={thCls}>Date</th>
                  <th className={thCls}>Description</th>
                  <th className={thNumCls}>Amount</th>
                  <th className={thCls}>Provider</th>
                  <th className={thCls}>Commission statement</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((c, i) => {
                  const g = groupOfCredit.get(c.id)
                  const open = c.status === 'open' && !g
                  const provider = c.provider_id ? providers.get(c.provider_id) : null
                  const suggestions = open ? suggestStatements(creditLite(c), freeStmts.map(stmtLite), 2) : []
                  return (
                    <tr key={c.id} className={i % 2 ? 'bg-row' : 'bg-white'}>
                      <td className={tdCls}>
                        {open && <input type="checkbox" checked={selC.has(c.id)} onChange={(e) => setSelC((s) => toggle(s, c.id, e.target.checked))} />}
                      </td>
                      <td className={`${tdCls} whitespace-nowrap`}>{dateLabel(c.txn_date)}</td>
                      <td className={tdCls}>{c.description}</td>
                      <td className={tdNumCls}>{fmtMoney(c.amount_cents)}</td>
                      <td className={tdCls}>
                        <select
                          className={`${inputCls} max-w-48`}
                          value={c.provider_id ?? ''}
                          disabled={busy || !!g}
                          onChange={(e) => setProvider(c, e.target.value)}
                        >
                          <option value="">— who paid? —</option>
                          {lookups.providers.filter((p) => p.is_active || p.id === c.provider_id).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                        </select>
                        {c.provider_source === 'manual' && (
                          <button type="button" className="block text-xs text-accent hover:underline mt-1" onClick={() => remember(c)}>Remember for next time</button>
                        )}
                      </td>
                      <td className={tdCls}>
                        {g ? (
                          <GroupCell
                            group={g}
                            stmts={g.statementIds.map((id) => stmtById.get(id)).filter((s): s is StatementRow => !!s)}
                            credits={g.creditIds.map((id) => creditById.get(id)).filter((x): x is BankTransaction => !!x)}
                            label={stmtLabel}
                            onUnmatch={() => unmatch(g)}
                            onMove={moveToBankDate}
                            closedMonths={closedMonths}
                            busy={busy}
                          />
                        ) : c.status === 'ignored' ? (
                          <div className="flex items-center gap-2">
                            <Badge>not revenue</Badge>
                            <span className="text-gray-600">{c.note}</span>
                            <button type="button" className="text-xs text-accent hover:underline" onClick={() => restore(c)}>Restore</button>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {suggestions.map((s) => {
                              const full = stmtById.get(s.id)!
                              const d = c.amount_cents - s.inclCents
                              return (
                                <Button key={s.id} variant="secondary" disabled={busy} className="!py-1 !text-xs"
                                  title={d ? `Differs by ${fmtMoney(d)} — you'll be asked why` : 'Amounts agree'}
                                  onClick={() => {
                                    if (Math.abs(d) <= groupTolerance(1, 1)) return match([c.id], [s.id], null)
                                    const note = prompt(`The credit and statement differ by ${fmtMoney(d)}. Why match them anyway?`)
                                    if (note?.trim()) match([c.id], [s.id], note.trim())
                                  }}>
                                  <Link2 size={12} /> {stmtLabel(full)}{d ? ` (Δ ${fmtMoney(d)})` : ''}
                                </Button>
                              )
                            })}
                            {!suggestions.length && provider?.provider_type !== 'client_direct' && (
                              <span className="text-xs text-gray-500">{provider ? `No ${provider.name} statement uploaded nearby.` : 'Choose who paid.'}</span>
                            )}
                            {(!provider || provider.provider_type === 'client_direct') && (
                              <Button variant="secondary" className="!py-1 !text-xs" disabled={busy} onClick={() => setDepositFor(c)}>Client deposit…</Button>
                            )}
                            <button type="button" className="text-xs text-gray-500 hover:underline" onClick={() => ignore(c)}>Not revenue</button>
                          </div>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-xs text-gray-500 mt-3">
          Tick credits here and statements below, then <strong>Match selected</strong>, for one credit paying several statements or several credits paying one.
        </p>
      </Card>

      <Card
        title="Statements with no bank credit"
        actions={<label className="flex items-center gap-1.5 text-sm text-gray-700"><input type="checkbox" checked={wide} onChange={(e) => setWide(e.target.checked)} /> Include the weeks either side</label>}
      >
        {!stmtsToShow.length ? (
          <Empty>Every commission statement received in {monthLabel(month)} is matched to a bank credit.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full">
              <thead>
                <tr>
                  <th className={thCls}></th>
                  <th className={thCls}>Provider</th>
                  <th className={thCls}>Received</th>
                  <th className={thCls}>Statement</th>
                  <th className={thNumCls}>Total incl GST</th>
                  <th className={thCls}>Possible credits</th>
                </tr>
              </thead>
              <tbody>
                {stmtsToShow.map((s, i) => {
                  const options = suggestCredits(stmtLite(s), freeCredits.map(creditLite), 3)
                  return (
                    <tr key={s.id} className={i % 2 ? 'bg-row' : 'bg-white'}>
                      <td className={tdCls}><input type="checkbox" checked={selS.has(s.id)} onChange={(e) => setSelS((x) => toggle(x, s.id, e.target.checked))} /></td>
                      <td className={tdCls}>{providers.get(s.provider_id)?.name}</td>
                      <td className={`${tdCls} whitespace-nowrap`}>{dateLabel(s.received_date)}</td>
                      <td className={tdCls}><Link href={`/statements/${s.id}`} className="text-accent hover:underline">{s.file_name ?? s.statement_ref ?? (s.source === 'manual' ? 'Manual entry' : 'Open')}</Link></td>
                      <td className={tdNumCls}>{fmtMoney(s.inclCents)}</td>
                      <td className={tdCls}>
                        <div className="flex flex-wrap gap-1.5">
                          {options.map((o) => {
                            const c = creditById.get(o.id)!
                            const d = c.amount_cents - s.inclCents
                            return (
                              <Button key={o.id} variant="secondary" disabled={busy} className="!py-1 !text-xs"
                                onClick={() => {
                                  if (Math.abs(d) <= groupTolerance(1, 1)) return match([c.id], [s.id], null)
                                  const note = prompt(`The credit and statement differ by ${fmtMoney(d)}. Why match them anyway?`)
                                  if (note?.trim()) match([c.id], [s.id], note.trim())
                                }}>
                                <Link2 size={12} /> {dateLabel(c.txn_date)} · {fmtMoney(c.amount_cents)}{d ? ` (Δ ${fmtMoney(d)})` : ''}
                              </Button>
                            )
                          })}
                          {!options.length && <span className="text-xs text-gray-500">No {providers.get(s.provider_id)?.name} credit within 45 days — upload that bank statement, or check the provider on the credit.</span>}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Bank statements uploaded">
          {!bankStatements.length ? <Empty>None yet.</Empty> : (
            <table className="min-w-full">
              <thead><tr><th className={thCls}>Account</th><th className={thCls}>Covers</th><th className={thNumCls}>Credits</th><th className={thCls}></th></tr></thead>
              <tbody>
                {bankStatements.map((b, i) => (
                  <tr key={b.id} className={i % 2 ? 'bg-row' : 'bg-white'}>
                    <td className={tdCls}>{b.account_name}<div className="text-xs text-gray-500">{b.file_name}</div></td>
                    <td className={`${tdCls} whitespace-nowrap`}>{dateLabel(b.period_start)} – {dateLabel(b.period_end)}</td>
                    <td className={tdNumCls}>{b.credit_count} · {fmtMoney(b.credits_cents)}</td>
                    <td className={`${tdCls} whitespace-nowrap text-right`}>
                      {b.storage_path && <button type="button" title="Original file" className="text-gray-500 hover:text-brand mr-2" onClick={() => download(b)}><Download size={15} /></button>}
                      <button type="button" title="Delete" className="text-gray-500 hover:text-negative" onClick={() => removeBankStatement(b)}><Trash2 size={15} /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <Card title="How credits are recognised">
          <p className="text-xs text-gray-500 mb-2">A credit whose description contains this text is from that provider. Failing that, a provider&apos;s name in the description is used.</p>
          {!refs.length ? <Empty>Nothing learnt yet — choose the provider on a credit and click “Remember for next time”.</Empty> : (
            <table className="min-w-full">
              <thead><tr><th className={thCls}>Description contains</th><th className={thCls}>Provider</th><th className={thCls}></th></tr></thead>
              <tbody>
                {refs.map((r, i) => (
                  <tr key={r.id} className={i % 2 ? 'bg-row' : 'bg-white'}>
                    <td className={`${tdCls} font-mono text-xs`}>{r.pattern}</td>
                    <td className={tdCls}>{providers.get(r.provider_id)?.name}</td>
                    <td className={`${tdCls} text-right`}><button type="button" title="Forget" className="text-gray-500 hover:text-negative" onClick={() => removeRule(r.id)}><Trash2 size={14} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
    </div>
  )
}

function GroupCell({ group, stmts, credits, label, onUnmatch, onMove, closedMonths, busy }: {
  group: MatchGroup
  stmts: StatementRow[]
  credits: BankTransaction[]
  label: (s: StatementRow) => string
  onUnmatch: () => void
  onMove: (s: StatementRow, date: IsoDate) => void
  closedMonths: Set<string>
  busy: boolean
}) {
  const latest = credits.map((c) => c.txn_date).sort().pop()
  return (
    <div className="space-y-1">
      {stmts.map((s) => (
        <div key={s.id} className="flex flex-wrap items-center gap-2">
          <Link href={`/statements/${s.id}`} className="text-accent hover:underline">{label(s)}</Link>
          {stmts.length === 1 && latest && monthKey(latest) !== monthKey(s.received_date) && (
            closedMonths.has(monthKey(s.received_date)) || closedMonths.has(monthKey(latest))
              ? <Badge tone="warn">bank date {latest} is in another month</Badge>
              : <button type="button" disabled={busy} className="text-xs text-accent hover:underline" onClick={() => onMove(s, latest)}>
                  Bank paid it {latest.slice(8)}/{latest.slice(5, 7)} — move statement to {monthLabel(latest)}
                </button>
          )}
        </div>
      ))}
      <div className="flex items-center gap-2">
        {group.balanced ? <Badge tone="brand">reconciled</Badge> : <Badge tone="warn">differs by {fmtMoney(group.diff)}</Badge>}
        {(group.creditIds.length > 1 || group.statementIds.length > 1) && (
          <span className="text-xs text-gray-500">{group.creditIds.length} credit{group.creditIds.length > 1 ? 's' : ''} ↔ {group.statementIds.length} statement{group.statementIds.length > 1 ? 's' : ''}</span>
        )}
        <button type="button" disabled={busy} title="Unmatch" className="text-gray-500 hover:text-negative" onClick={onUnmatch}><Undo2 size={14} /></button>
      </div>
    </div>
  )
}

function ClientDepositForm({ credit, lookups, clientProviders, closed, onCancel, onSave, onHouseholdCreated }: {
  credit: BankTransaction
  lookups: Lookups
  clientProviders: Lookups['providers']
  closed: boolean
  onCancel: () => void
  onSave: (args: { providerId: string; householdId: string | null; feeType: FeeType | null; includesGst: boolean; generationMonth: MonthKey; clientName: string }) => void
  onHouseholdCreated: (h: Lookups['households'][number]) => void
}) {
  const supabase = useMemo(() => createClient(), [])
  const initialProvider = clientProviders.find((p) => p.id === credit.provider_id) ?? clientProviders[0]
  const [providerId, setProviderId] = useState(initialProvider?.id ?? '')
  const provider = clientProviders.find((p) => p.id === providerId)
  const [householdId, setHouseholdId] = useState<string | null>(null)
  const [feeType, setFeeType] = useState<FeeType | ''>('')
  const [includesGst, setIncludesGst] = useState(true)
  const [genMonth, setGenMonth] = useState<MonthKey>(generationMonthFor(credit.txn_date, initialProvider?.generation_offset_months ?? 0))
  const clientName = stripBankPrefix(credit.description)

  return (
    <Card title={`Client deposit — ${dateLabel(credit.txn_date)} · ${fmtMoney(credit.amount_cents)}`}>
      <p className="text-sm text-gray-600 mb-3">“{credit.description}” has no commission statement behind it. It becomes a one-line statement, matched to this credit.</p>
      {closed && <div className="mb-3"><Notice tone="warn">{monthLabel(credit.txn_date)} is closed — reopen it on the Month-end page first.</Notice></div>}
      {!clientProviders.length ? (
        <Notice tone="warn">Add a provider of type “Client direct deposit” on the <Link href="/providers" className="underline">Providers</Link> page first.</Notice>
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-5">
            {clientProviders.length > 1 && (
              <Field label="Provider">
                <select className={`${inputCls} w-full`} value={providerId} onChange={(e) => setProviderId(e.target.value)}>
                  {clientProviders.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </Field>
            )}
            <Field label="Household">
              <HouseholdPicker
                households={lookups.households}
                advisers={lookups.advisers}
                value={householdId}
                suggestedName={clientName}
                onChange={setHouseholdId}
                onCreate={async (name, adviserId) => {
                  const h = await createHousehold(supabase, name, adviserId)
                  onHouseholdCreated(h)
                  return h
                }}
              />
            </Field>
            <Field label="Fee type">
              <select className={`${inputCls} w-full`} value={feeType} onChange={(e) => setFeeType(e.target.value as FeeType | '')}>
                <option value="">Decide later</option>
                {FEE_TYPES.map((t) => <option key={t} value={t}>{FEE_TYPE_LABELS[t]}</option>)}
              </select>
            </Field>
            <Field label="Revenue month">
              <MonthSelect className="w-full" value={genMonth} onChange={setGenMonth} />
            </Field>
            <Field label="GST" help={includesGst ? `Ex GST ${fmtMoney(credit.amount_cents - Math.round(credit.amount_cents / 11))}` : 'No GST in this amount'}>
              <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={includesGst} onChange={(e) => setIncludesGst(e.target.checked)} /> Amount includes GST</label>
            </Field>
          </div>
          <div className="flex justify-end gap-2 mt-4">
            <Button variant="secondary" onClick={onCancel}>Cancel</Button>
            <Button disabled={!provider || closed} onClick={() => onSave({
              providerId, householdId, feeType: feeType || null, includesGst, generationMonth: genMonth, clientName,
            })}>Record deposit</Button>
          </div>
        </>
      )}
    </Card>
  )
}

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <BankReconciliation />
    </Suspense>
  )
}

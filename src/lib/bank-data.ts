import type { SupabaseClient } from '@supabase/supabase-js'
import { autoMatch, daysBetween, matchGroups, type BankReference, type CreditLite, type MatchLink, type StatementLite } from './bank'
import { fetchAll } from './data'
import type { FeeType } from './fee-type'
import { splitGstInclusive } from './money'
import { firstOfMonth, monthKey, type IsoDate, type MonthKey } from './periods'
import type { BankMatch, BankTransaction, Statement } from './types'

/**
 * Browser-side bank reconciliation: loads and writes under the user's session
 * (RLS). The decisions are in lib/bank.ts.
 */

export const BANK_TXN_COLUMNS = 'id, bank_statement_id, txn_date, description, amount_cents, provider_id, provider_source, status, note'
const STATEMENT_COLUMNS = 'id, provider_id, received_date, generation_month, deposit_amount_cents, status, statement_ref, source, file_name, storage_path, notes, created_at'

export async function loadBankReferences(supabase: SupabaseClient): Promise<(BankReference & { id: string; label: string | null })[]> {
  return fetchAll((a, b) => supabase.from('bank_references').select('id, provider_id, pattern, label').order('pattern').range(a, b))
}

export async function loadCredits(supabase: SupabaseClient, from: IsoDate, to: IsoDate): Promise<BankTransaction[]> {
  return fetchAll((a, b) =>
    supabase.from('bank_transactions').select(BANK_TXN_COLUMNS).gte('txn_date', from).lte('txn_date', to)
      .order('txn_date').order('id').range(a, b)
  )
}

export async function loadStatementsWithTotals(
  supabase: SupabaseClient,
  from: IsoDate,
  to: IsoDate
): Promise<(Statement & { inclCents: number; lineCount: number })[]> {
  const stmts = await fetchAll<Statement>((a, b) =>
    supabase.from('statements').select(STATEMENT_COLUMNS).gte('received_date', from).lte('received_date', to)
      .order('received_date').order('id').range(a, b)
  )
  return withTotals(supabase, stmts)
}

async function withTotals(supabase: SupabaseClient, stmts: Statement[]) {
  const totals = new Map<string, { incl: number; n: number }>()
  for (let i = 0; i < stmts.length; i += 200) {
    const ids = stmts.slice(i, i + 200).map((s) => s.id)
    const { data, error } = await supabase.from('statement_summaries').select('statement_id, line_count, amount_cents, gst_cents').in('statement_id', ids)
    if (error) throw new Error(error.message)
    for (const r of data ?? []) totals.set(r.statement_id, { incl: Number(r.amount_cents) + Number(r.gst_cents), n: Number(r.line_count) })
  }
  return stmts.map((s) => ({ ...s, inclCents: totals.get(s.id)?.incl ?? 0, lineCount: totals.get(s.id)?.n ?? 0 }))
}

/** Every link touching these credits or statements. */
export async function loadLinks(
  supabase: SupabaseClient,
  ids: { creditIds?: string[]; statementIds?: string[] }
): Promise<BankMatch[]> {
  const out = new Map<string, BankMatch>()
  const cols = 'id, bank_transaction_id, statement_id, source, note, matched_at'
  for (const [col, list] of [['bank_transaction_id', ids.creditIds ?? []], ['statement_id', ids.statementIds ?? []]] as const) {
    for (let i = 0; i < list.length; i += 200) {
      const { data, error } = await supabase.from('bank_matches').select(cols).in(col, list.slice(i, i + 200))
      if (error) throw new Error(error.message)
      for (const m of data ?? []) out.set(m.id, m as BankMatch)
    }
  }
  return [...out.values()]
}

export async function loadCreditsById(supabase: SupabaseClient, ids: string[]): Promise<BankTransaction[]> {
  const out: BankTransaction[] = []
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabase.from('bank_transactions').select(BANK_TXN_COLUMNS).in('id', ids.slice(i, i + 200))
    if (error) throw new Error(error.message)
    out.push(...((data ?? []) as BankTransaction[]))
  }
  return out
}

export async function loadStatementsById(supabase: SupabaseClient, ids: string[]) {
  const out: Statement[] = []
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabase.from('statements').select(STATEMENT_COLUMNS).in('id', ids.slice(i, i + 200))
    if (error) throw new Error(error.message)
    out.push(...((data ?? []) as Statement[]))
  }
  return withTotals(supabase, out)
}

/**
 * After links change: a statement paid by its own credit(s) alone takes the
 * bank figures — deposit = those credits' total, and the received date moves
 * to the (latest) credit date when that stays in the same month. A move into
 * another month changes who's paid when, so it's only flagged (the page offers
 * it). Writes refused by a month-end lock are reported, not thrown.
 */
export async function syncStatementsFromBank(supabase: SupabaseClient, statementIds: string[]): Promise<string[]> {
  if (!statementIds.length) return []
  const links = await loadLinks(supabase, { statementIds })
  const creditIds = [...new Set(links.map((l) => l.bank_transaction_id))]
  const allLinks = await loadLinks(supabase, { creditIds })
  const credits = new Map((await loadCreditsById(supabase, creditIds)).map((c) => [c.id, c]))
  const stmts = new Map((await loadStatementsById(supabase, statementIds)).map((s) => [s.id, s]))
  const problems: string[] = []
  for (const id of statementIds) {
    const s = stmts.get(id)
    if (!s) continue
    const mine = links.filter((l) => l.statement_id === id).map((l) => l.bank_transaction_id)
    let patch: Partial<Statement> = {}
    if (!mine.length) {
      if (s.deposit_amount_cents !== null) patch = { deposit_amount_cents: null }
    } else {
      // Only when these credits pay nothing else is the deposit "this statement's".
      const exclusive = allLinks.filter((l) => mine.includes(l.bank_transaction_id)).every((l) => l.statement_id === id)
      if (!exclusive) continue
      const cs = mine.map((c) => credits.get(c)).filter((c): c is BankTransaction => !!c)
      const deposit = cs.reduce((a, c) => a + c.amount_cents, 0)
      const date = cs.map((c) => c.txn_date).sort().pop()!
      if (s.deposit_amount_cents !== deposit) patch.deposit_amount_cents = deposit
      if (date !== s.received_date && monthKey(date) === monthKey(s.received_date)) patch.received_date = date
    }
    if (!Object.keys(patch).length) continue
    const { error } = await supabase.from('statements').update(patch).eq('id', id)
    if (error) problems.push(error.message)
  }
  return problems
}

/** Link every credit to every statement given (one group), then sync the statements. */
export async function linkGroup(
  supabase: SupabaseClient,
  creditIds: string[],
  statementIds: string[],
  source: 'auto' | 'manual',
  note: string | null = null
): Promise<string[]> {
  const rows = creditIds.flatMap((c) => statementIds.map((s) => ({ bank_transaction_id: c, statement_id: s, source, note })))
  if (!rows.length) return []
  const { error } = await supabase.from('bank_matches').upsert(rows, { onConflict: 'bank_transaction_id,statement_id', ignoreDuplicates: true })
  if (error) throw new Error(error.message)
  return syncStatementsFromBank(supabase, statementIds)
}

/** Remove a whole group's links. */
export async function unlinkGroup(supabase: SupabaseClient, creditIds: string[], statementIds: string[]): Promise<string[]> {
  const { error } = await supabase.from('bank_matches').delete().in('bank_transaction_id', creditIds).in('statement_id', statementIds)
  if (error) throw new Error(error.message)
  return syncStatementsFromBank(supabase, statementIds)
}

/**
 * Auto-match what's unmatched in a date range (padded by the match window so a
 * statement dated the 30th finds a credit on the 2nd). Returns how many groups
 * were matched and any statement updates a month-end lock refused.
 */
export async function runAutoMatch(supabase: SupabaseClient, from: IsoDate, to: IsoDate): Promise<{ matched: number; problems: string[] }> {
  const pad = (d: IsoDate, days: number) => new Date(Date.parse(`${d}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10)
  const lo = pad(from, -31)
  const hi = pad(to, 31)
  const [credits, stmts] = await Promise.all([loadCredits(supabase, lo, hi), loadStatementsWithTotals(supabase, lo, hi)])
  const links = await loadLinks(supabase, { creditIds: credits.map((c) => c.id), statementIds: stmts.map((s) => s.id) })
  const linkedC = new Set(links.map((l) => l.bank_transaction_id))
  const linkedS = new Set(links.map((l) => l.statement_id))
  const freeCredits: CreditLite[] = credits
    .filter((c) => c.status === 'open' && !linkedC.has(c.id))
    .map((c) => ({ id: c.id, providerId: c.provider_id, date: c.txn_date, amountCents: c.amount_cents }))
  const freeStmts: StatementLite[] = stmts
    .filter((s) => !linkedS.has(s.id) && s.lineCount > 0)
    .map((s) => ({ id: s.id, providerId: s.provider_id, receivedDate: s.received_date, inclCents: s.inclCents }))
  const proposals = autoMatch(freeCredits, freeStmts)
  const problems: string[] = []
  for (const p of proposals) problems.push(...(await linkGroup(supabase, p.creditIds, p.statementIds, 'auto')))
  return { matched: proposals.length, problems }
}

/**
 * A credit with no commission statement behind it — a client paying the firm
 * directly — becomes a one-line statement of the client-direct provider,
 * matched to the credit.
 */
export async function recordClientDeposit(
  supabase: SupabaseClient,
  args: {
    credit: BankTransaction
    providerId: string
    householdId: string | null
    feeType: FeeType | null
    includesGst: boolean
    generationMonth: MonthKey
    clientName: string
  }
): Promise<string> {
  const { credit } = args
  const { exCents, gstCents } = args.includesGst ? splitGstInclusive(credit.amount_cents) : { exCents: credit.amount_cents, gstCents: 0 }
  const { data: stmt, error } = await supabase.from('statements').insert({
    provider_id: args.providerId,
    source: 'manual',
    received_date: credit.txn_date,
    generation_month: firstOfMonth(args.generationMonth),
    deposit_amount_cents: credit.amount_cents,
    notes: `From bank credit: ${credit.description}`,
  }).select('id').single()
  if (error) throw new Error(error.message)
  const statementId = stmt.id as string
  try {
    const line = await supabase.from('revenue_lines').insert({
      statement_id: statementId,
      provider_id: args.providerId,
      received_date: credit.txn_date,
      generation_month: firstOfMonth(args.generationMonth),
      household_id: args.householdId,
      match_status: args.householdId ? 'manual' : 'unmatched',
      fee_type: args.feeType,
      amount_cents: exCents,
      gst_cents: gstCents,
      raw_client_name: args.clientName || null,
      description: credit.description,
      row_number: 1,
    })
    if (line.error) throw new Error(line.error.message)
    const m = await supabase.from('bank_matches').insert({ bank_transaction_id: credit.id, statement_id: statementId, source: 'manual' })
    if (m.error) throw new Error(m.error.message)
  } catch (e) {
    await supabase.from('statements').delete().eq('id', statementId)
    throw e
  }
  return statementId
}

/** Days between a statement's received date and its latest bank credit (0 when they agree). */
export function bankDateGap(statementDate: IsoDate, credits: { txn_date: IsoDate }[]): { date: IsoDate; days: number } | null {
  const date = credits.map((c) => c.txn_date).sort().pop()
  if (!date || date === statementDate) return null
  return { date, days: daysBetween(statementDate, date) }
}

export type { MatchLink }

/**
 * For month-end: how each statement reconciles against the bank credits it's
 * matched to, and the month's credits that aren't matched (nor set aside).
 */
export async function bankReconciliationForMonth(
  supabase: SupabaseClient,
  statementIds: string[],
  from: IsoDate,
  to: IsoDate
): Promise<{ bank: Map<string, { status: 'ok' | 'differs'; diff: number }>; unmatched: { count: number; amount: number } }> {
  const monthCredits = await loadCredits(supabase, from, to)
  const seed = await loadLinks(supabase, { statementIds, creditIds: monthCredits.map((c) => c.id) })
  // Pull in every member of the groups touched, wherever they fall.
  const links = await loadLinks(supabase, {
    statementIds: [...new Set(seed.map((l) => l.statement_id))],
    creditIds: [...new Set(seed.map((l) => l.bank_transaction_id))],
  })
  const cIds = [...new Set(links.map((l) => l.bank_transaction_id))]
  const sIds = [...new Set(links.map((l) => l.statement_id))]
  const [cs, ss] = await Promise.all([loadCreditsById(supabase, cIds), loadStatementsById(supabase, sIds)])
  const groups = matchGroups(links, new Map(cs.map((c) => [c.id, c.amount_cents])), new Map(ss.map((s) => [s.id, s.inclCents])))
  const bank = new Map<string, { status: 'ok' | 'differs'; diff: number }>()
  for (const g of groups) for (const id of g.statementIds) bank.set(id, { status: g.balanced ? 'ok' : 'differs', diff: g.diff })
  const linked = new Set(cIds)
  const open = monthCredits.filter((c) => c.status === 'open' && !linked.has(c.id))
  return { bank, unmatched: { count: open.length, amount: open.reduce((a, c) => a + c.amount_cents, 0) } }
}

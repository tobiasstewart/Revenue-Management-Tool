import { parseAmountToCents } from './money'
import { cellText, parseDateCell, type Cell } from './import/cells'
import type { IsoDate } from './periods'

/**
 * Bank reconciliation — pure. A bank export's CREDITS are identified to a
 * provider by their description, then matched to the commission statements
 * they paid (supabase/migrations/007). Money in cents, dates as ISO strings.
 */

// ── Text ────────────────────────────────────────────────────

/** Upper-case, punctuation → spaces, single-spaced: "Deposit - PML260709DC…Acenda" → "DEPOSIT PML260709DC…ACENDA". */
export function normaliseBankText(raw: string | null | undefined): string {
  return (raw ?? '')
    .toUpperCase()
    .replace(/&/g, ' AND ')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

/** The bank's own transaction-type prefix ("Deposit - ", "Dividend - ") adds nothing. */
const PREFIX = /^(deposit|dividend|direct credit|credit|transfer from|osko payment from|payment from|interest)\s*[-–:]\s*/i

export function stripBankPrefix(description: string): string {
  return description.replace(PREFIX, '').trim()
}

/**
 * A pattern to remember for this description: its words minus anything that
 * changes every time (tokens with 4+ digits — dates, payment numbers).
 * "Deposit - 104944260701403 CLEARVIEW" → "CLEARVIEW".
 */
export function suggestPattern(description: string): string {
  return normaliseBankText(stripBankPrefix(description))
    .split(' ')
    .filter((t) => (t.match(/\d/g)?.length ?? 0) < 4)
    .join(' ')
}

// ── Reading a bank export ───────────────────────────────────

export interface BankColumns {
  date?: string
  description?: string
  /** One signed amount column (credits positive)… */
  amount?: string
  /** …or separate credit / debit columns. */
  credit?: string
  debit?: string
}

const COLUMN_WORDS: Record<keyof BankColumns, RegExp> = {
  date: /^(transaction )?date$|^date (posted|processed)|^posted|^value date|^effective date/,
  description: /description|details|narrative|particulars|transaction$|memo|reference/,
  amount: /^amount|^transaction amount|^value$/,
  credit: /^credits?( amount)?$|^deposits?|^money in|^paid in|^cr$/,
  debit: /^debits?( amount)?$|^withdrawals?|^money out|^paid out|^dr$/,
}

export function guessBankColumns(headers: string[]): BankColumns {
  const out: BankColumns = {}
  const taken = new Set<string>()
  for (const field of ['date', 'credit', 'debit', 'amount', 'description'] as (keyof BankColumns)[]) {
    const h = headers.find((x) => x && !taken.has(x) && COLUMN_WORDS[field].test(x.toLowerCase().trim()))
    if (h) {
      out[field] = h
      taken.add(h)
    }
  }
  // Balance columns are never the amount.
  if (out.amount && /balance/i.test(out.amount)) delete out.amount
  return out
}

/** Header row = the first row naming a date column and an amount/credit column. */
export function detectBankHeaderRow(rows: Cell[][]): number {
  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const c = guessBankColumns(rows[i].map(cellText))
    if (c.date && (c.amount || c.credit)) return i
  }
  return 0
}

export interface BankCredit {
  rowNumber: number
  date: IsoDate
  description: string
  amountCents: number
}

export interface BankParseResult {
  credits: BankCredit[]
  debits: number
  errors: { rowNumber: number; message: string }[]
}

export function parseBankRows(rows: Cell[][], headerRow: number, columns: BankColumns): BankParseResult {
  const headers = (rows[headerRow] ?? []).map(cellText)
  const idx = (h?: string) => (h ? headers.indexOf(h) : -1)
  const di = idx(columns.date)
  const ti = idx(columns.description)
  const ai = idx(columns.amount)
  const ci = idx(columns.credit)
  const bi = idx(columns.debit)
  const out: BankParseResult = { credits: [], debits: 0, errors: [] }
  if (di < 0 || (ai < 0 && ci < 0)) return out

  for (let r = headerRow + 1; r < rows.length; r++) {
    const row = rows[r]
    if (!row || row.every((c) => cellText(c) === '')) continue
    const rowNumber = r + 1
    const date = parseDateCell(row[di] ?? null)
    let amount: number | null
    if (ci >= 0) {
      const credit = parseAmountToCents(row[ci] ?? null)
      const debit = bi >= 0 ? parseAmountToCents(row[bi] ?? null) : null
      amount = credit ? Math.abs(credit) : debit ? -Math.abs(debit) : null
    } else {
      amount = parseAmountToCents(row[ai] ?? null)
    }
    if (!date) {
      // Footer / opening-balance rows have no date; only complain if there's money on them.
      if (amount) out.errors.push({ rowNumber, message: 'no date' })
      continue
    }
    if (amount === null || amount === 0) continue
    if (amount < 0) {
      out.debits++
      continue
    }
    const description = ti >= 0 ? cellText(row[ti]) : ''
    out.credits.push({ rowNumber, date, description, amountCents: amount })
  }
  return out
}

/**
 * Stable key per credit so a second, overlapping export of the same account
 * skips what's already in. Identical credits on the same day (two $750
 * preparation fees) are told apart by their order.
 */
export function dedupeKeys(account: string, credits: Pick<BankCredit, 'date' | 'description' | 'amountCents'>[]): string[] {
  const seen = new Map<string, number>()
  return credits.map((c) => {
    const base = [normaliseBankText(account), c.date, c.amountCents, normaliseBankText(c.description)].join('|')
    const n = (seen.get(base) ?? 0) + 1
    seen.set(base, n)
    return `${base}|${n}`
  })
}

// ── Which provider paid it ──────────────────────────────────

export interface BankReference {
  provider_id: string
  pattern: string
}

export interface ProviderLite {
  id: string
  name: string
  is_active: boolean
  provider_type?: string
}

/**
 * A learnt pattern contained in the description (the longest wins), else a
 * provider whose NAME appears as whole words ("… Generation Life").
 * Client-direct providers are never guessed by name.
 */
export function identifyProvider(description: string, refs: BankReference[], providers: ProviderLite[]): string | null {
  const text = normaliseBankText(description)
  let best: BankReference | null = null
  for (const r of refs) {
    if (r.pattern && text.includes(r.pattern) && (!best || r.pattern.length > best.pattern.length)) best = r
  }
  if (best) return best.provider_id
  const padded = ` ${text} `
  const hits = providers.filter((p) => {
    if (!p.is_active || p.provider_type === 'client_direct') return false
    const name = normaliseBankText(p.name)
    return name.length >= 3 && padded.includes(` ${name} `)
  })
  return hits.length === 1 ? hits[0].id : null
}

// ── Matching credits ↔ statements ───────────────────────────

/** Within this many cents per item a group counts as reconciled (provider rounding). */
export const CENTS_TOLERANCE_PER_ITEM = 2
/** A credit and the statement it pays are at most this many days apart. */
export const MATCH_WINDOW_DAYS = 21

export function groupTolerance(credits: number, statements: number): number {
  return CENTS_TOLERANCE_PER_ITEM * Math.max(credits, statements, 1)
}

export function daysBetween(a: IsoDate, b: IsoDate): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000)
}

export interface CreditLite {
  id: string
  providerId: string | null
  date: IsoDate
  amountCents: number
}

export interface StatementLite {
  id: string
  providerId: string
  receivedDate: IsoDate
  /** Lines total incl. GST. */
  inclCents: number
}

export interface MatchProposal {
  creditIds: string[]
  statementIds: string[]
}

/** Every subset of `items` of size 2..maxSize (items capped by the caller). */
function subsets<T>(items: T[], maxSize: number): T[][] {
  const out: T[][] = []
  const walk = (start: number, acc: T[]) => {
    if (acc.length >= 2) out.push(acc)
    if (acc.length === maxSize) return
    for (let i = start; i < items.length; i++) walk(i + 1, [...acc, items[i]])
  }
  walk(0, [])
  return out
}

const MAX_SUBSET_POOL = 8
const MAX_SUBSET_SIZE = 4

/**
 * Propose matches between UNMATCHED credits and UNMATCHED statements, only
 * where the answer is unambiguous — same provider, within the date window:
 *   1. one credit ↔ one statement of the same amount (each the other's only candidate);
 *   2. one statement ↔ several credits adding up to it (exactly one such set);
 *   3. one credit ↔ several statements adding up to it (exactly one such set).
 * Anything else is left for a person.
 */
export function autoMatch(credits: CreditLite[], statements: StatementLite[], windowDays = MATCH_WINDOW_DAYS): MatchProposal[] {
  const out: MatchProposal[] = []
  const usedC = new Set<string>()
  const usedS = new Set<string>()
  const near = (c: CreditLite, s: StatementLite) =>
    c.providerId === s.providerId && Math.abs(daysBetween(s.receivedDate, c.date)) <= windowDays
  const freeC = () => credits.filter((c) => c.providerId && !usedC.has(c.id))
  const freeS = () => statements.filter((s) => !usedS.has(s.id))

  // 1. One to one.
  const candidates = (c: CreditLite) =>
    freeS().filter((s) => near(c, s) && Math.abs(s.inclCents - c.amountCents) <= CENTS_TOLERANCE_PER_ITEM)
  for (const c of freeC()) {
    const forC = candidates(c)
    if (forC.length !== 1) continue
    const s = forC[0]
    const forS = freeC().filter((x) => near(x, s) && Math.abs(s.inclCents - x.amountCents) <= CENTS_TOLERANCE_PER_ITEM)
    if (forS.length !== 1) continue
    out.push({ creditIds: [c.id], statementIds: [s.id] })
    usedC.add(c.id)
    usedS.add(s.id)
  }

  // 2. Several credits → one statement.
  for (const s of freeS()) {
    const pool = freeC().filter((c) => near(c, s) && c.amountCents < s.inclCents + CENTS_TOLERANCE_PER_ITEM)
    if (pool.length < 2 || pool.length > MAX_SUBSET_POOL) continue
    const hits = subsets(pool, MAX_SUBSET_SIZE).filter(
      (set) => Math.abs(set.reduce((a, c) => a + c.amountCents, 0) - s.inclCents) <= groupTolerance(set.length, 1)
    )
    if (hits.length !== 1) continue
    out.push({ creditIds: hits[0].map((c) => c.id), statementIds: [s.id] })
    hits[0].forEach((c) => usedC.add(c.id))
    usedS.add(s.id)
  }

  // 3. One credit → several statements.
  for (const c of freeC()) {
    const pool = freeS().filter((s) => near(c, s) && s.inclCents < c.amountCents + CENTS_TOLERANCE_PER_ITEM)
    if (pool.length < 2 || pool.length > MAX_SUBSET_POOL) continue
    const hits = subsets(pool, MAX_SUBSET_SIZE).filter(
      (set) => Math.abs(set.reduce((a, s) => a + s.inclCents, 0) - c.amountCents) <= groupTolerance(1, set.length)
    )
    if (hits.length !== 1) continue
    out.push({ creditIds: [c.id], statementIds: hits[0].map((s) => s.id) })
    usedC.add(c.id)
    hits[0].forEach((s) => usedS.add(s.id))
  }
  return out
}

/** Statements worth offering for an unmatched credit: same provider, nearest amount first. */
export function suggestStatements(credit: CreditLite, statements: StatementLite[], limit = 3, windowDays = 45): StatementLite[] {
  return statements
    .filter((s) => (!credit.providerId || s.providerId === credit.providerId) && Math.abs(daysBetween(s.receivedDate, credit.date)) <= windowDays)
    .sort((a, b) =>
      Math.abs(a.inclCents - credit.amountCents) - Math.abs(b.inclCents - credit.amountCents) ||
      Math.abs(daysBetween(a.receivedDate, credit.date)) - Math.abs(daysBetween(b.receivedDate, credit.date)))
    .slice(0, limit)
}

/** Credits worth offering for a statement with none: same provider, nearest amount first. */
export function suggestCredits(statement: StatementLite, credits: CreditLite[], limit = 3, windowDays = 45): CreditLite[] {
  return credits
    .filter((c) => c.providerId === statement.providerId && Math.abs(daysBetween(statement.receivedDate, c.date)) <= windowDays)
    .sort((a, b) =>
      Math.abs(a.amountCents - statement.inclCents) - Math.abs(b.amountCents - statement.inclCents) ||
      Math.abs(daysBetween(statement.receivedDate, a.date)) - Math.abs(daysBetween(statement.receivedDate, b.date)))
    .slice(0, limit)
}

// ── Reconciliation groups ───────────────────────────────────

export interface MatchLink {
  bank_transaction_id: string
  statement_id: string
}

export interface MatchGroup {
  creditIds: string[]
  statementIds: string[]
  creditCents: number
  statementCents: number
  /** credits − statements */
  diff: number
  balanced: boolean
}

/**
 * Links → connected groups of credits and statements, each with its totals.
 * Amounts come from the maps; an id missing from a map counts as 0 (the page
 * should load every linked row).
 */
export function matchGroups(links: MatchLink[], creditCents: Map<string, number>, statementCents: Map<string, number>): MatchGroup[] {
  const parent = new Map<string, string>()
  const find = (x: string): string => {
    let r = x
    while (parent.get(r) !== r) r = parent.get(r)!
    parent.set(x, r)
    return r
  }
  const add = (x: string) => { if (!parent.has(x)) parent.set(x, x) }
  for (const l of links) {
    const c = `c:${l.bank_transaction_id}`
    const s = `s:${l.statement_id}`
    add(c)
    add(s)
    parent.set(find(c), find(s))
  }
  const groups = new Map<string, { c: Set<string>; s: Set<string> }>()
  for (const key of parent.keys()) {
    const root = find(key)
    const g = groups.get(root) ?? { c: new Set<string>(), s: new Set<string>() }
    if (key.startsWith('c:')) g.c.add(key.slice(2))
    else g.s.add(key.slice(2))
    groups.set(root, g)
  }
  return [...groups.values()].map(({ c, s }) => {
    const creditIds = [...c].sort()
    const statementIds = [...s].sort()
    const cc = creditIds.reduce((a, id) => a + (creditCents.get(id) ?? 0), 0)
    const sc = statementIds.reduce((a, id) => a + (statementCents.get(id) ?? 0), 0)
    const diff = cc - sc
    return {
      creditIds,
      statementIds,
      creditCents: cc,
      statementCents: sc,
      diff,
      balanced: Math.abs(diff) <= groupTolerance(creditIds.length, statementIds.length),
    }
  })
}

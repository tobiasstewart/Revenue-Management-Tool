import { describe, it, expect } from 'vitest'
import {
  autoMatch, dedupeKeys, detectBankHeaderRow, guessBankColumns, identifyProvider, matchGroups, normaliseBankText,
  parseBankRows, suggestCredits, suggestPattern, suggestStatements,
  type CreditLite, type StatementLite,
} from '../bank'

// Synthetic rows in the layouts seen — never real client names.

describe('reading a bank export', () => {
  it('reads a date / description / signed amount export (Macquarie)', () => {
    const rows = [
      ['Date', 'Description', 'Amount'],
      ['2026-07-01', 'Deposit - A3QT42 ZAL Zurich', 505.99],
      ['2026-07-02', 'Deposit - TAL Commission 523TAL Life Limited', 1111.25],
      ['2026-07-03', 'Transfer to savings', -2000],
      ['2026-07-04', 'Deposit - Preparation fee ALEX EXAMPLE', '750.00'],
    ]
    const hr = detectBankHeaderRow(rows)
    expect(hr).toBe(0)
    const cols = guessBankColumns(rows[hr] as string[])
    expect(cols).toEqual({ date: 'Date', description: 'Description', amount: 'Amount' })
    const r = parseBankRows(rows, hr, cols)
    expect(r.debits).toBe(1)
    expect(r.credits.map((c) => [c.date, c.amountCents])).toEqual([['2026-07-01', 50599], ['2026-07-02', 111125], ['2026-07-04', 75000]])
    expect(r.credits[0].rowNumber).toBe(2)
  })

  it('reads separate debit / credit columns under a preamble, skipping balance and footer rows', () => {
    const rows = [
      ['Account', 'Business cheque'],
      [],
      ['Transaction Date', 'Details', 'Debit', 'Credit', 'Balance'],
      ['01/08/2026', 'Opening balance', '', '', '10,000.00'],
      ['03/08/2026', 'Deposit - 0000006973 Generation Life', '', '$2,733.15', '12,733.15'],
      ['05/08/2026', 'Card purchase', '45.10', '', '12,688.05'],
      ['', 'Closing balance', '', '', '12,688.05'],
    ]
    const hr = detectBankHeaderRow(rows)
    expect(hr).toBe(2)
    const cols = guessBankColumns(rows[hr] as string[])
    expect(cols).toMatchObject({ date: 'Transaction Date', description: 'Details', debit: 'Debit', credit: 'Credit' })
    expect(cols.amount).toBeUndefined()
    const r = parseBankRows(rows, hr, cols)
    expect(r.credits).toEqual([{ rowNumber: 5, date: '2026-08-03', description: 'Deposit - 0000006973 Generation Life', amountCents: 273315 }])
    expect(r.debits).toBe(1)
    expect(r.errors).toEqual([])
  })

  it('keys identical same-day credits apart, and the same credit the same way twice', () => {
    const c = { date: '2026-07-23', description: 'Deposit - Preparation fee ALEX EXAMPLE', amountCents: 75000 }
    const k = dedupeKeys('Cheque', [c, c])
    expect(k[0]).not.toBe(k[1])
    expect(dedupeKeys('cheque ', [c])[0]).toBe(k[0])
  })
})

describe('identifying the provider', () => {
  const providers = [
    { id: 'zurich', name: 'Zurich', is_active: true },
    { id: 'gen', name: 'Generation Life', is_active: true },
    { id: 'tal', name: 'TAL', is_active: true },
    { id: 'au', name: 'Australian Unity', is_active: true },
    { id: 'client', name: 'Client direct deposit', is_active: true, provider_type: 'client_direct' },
  ]
  const refs = [
    { provider_id: 'zurich', pattern: 'ZAL ONEPATH' },
    { provider_id: 'au', pattern: 'LIFEPLAN' },
    { provider_id: 'client', pattern: 'EXAMPLE INVESTMEN' },
  ]

  it('uses learnt patterns, then whole-word provider names', () => {
    expect(identifyProvider('Deposit - A390NP ZAL ONEPATH', refs, providers)).toBe('zurich')
    expect(identifyProvider('Deposit - REF 94197/COM0626 LIFEPLAN', refs, providers)).toBe('au')
    expect(identifyProvider('Deposit - 0000006973 Generation Life', refs, providers)).toBe('gen')
    expect(identifyProvider('Deposit - A3QT42 ZAL Zurich', refs, providers)).toBe('zurich')
    expect(identifyProvider('Deposit - SMITH-ONGOING SMSFEXAMPLE INVESTMEN', refs, providers)).toBe('client')
  })
  it("doesn't guess from part of a word, or a client-direct name", () => {
    expect(identifyProvider('Deposit - CAPITAL PARTNERS', refs, providers)).toBeNull()
    expect(identifyProvider('Deposit - Client direct deposit', [], providers)).toBeNull()
  })
  it('suggests a pattern without the parts that change every time', () => {
    expect(suggestPattern('Deposit - 104944260701403 CLEARVIEW')).toBe('CLEARVIEW')
    expect(suggestPattern('Deposit - PML260709DC8459500Acenda')).toBe('')
    expect(suggestPattern('Dividend - CP2579AIL Col First State')).toBe('COL FIRST STATE')
    expect(normaliseBankText('Deposit - MAC WRAP SUPER MIML SUPER FEES')).toBe('DEPOSIT MAC WRAP SUPER MIML SUPER FEES')
  })
})

const credit = (id: string, providerId: string | null, date: string, amountCents: number): CreditLite => ({ id, providerId, date, amountCents })
const stmt = (id: string, providerId: string, receivedDate: string, inclCents: number): StatementLite => ({ id, providerId, receivedDate, inclCents })

describe('autoMatch', () => {
  it('pairs one credit with one statement of the same provider and amount', () => {
    const m = autoMatch(
      [credit('c1', 'tal', '2026-10-02', 125838), credit('c2', 'cv', '2026-10-08', 8869)],
      [stmt('s1', 'tal', '2026-10-01', 125838), stmt('s2', 'cv', '2026-10-08', 8870), stmt('s3', 'cv', '2026-10-15', 9470)],
    )
    expect(m).toEqual([{ creditIds: ['c1'], statementIds: ['s1'] }, { creditIds: ['c2'], statementIds: ['s2'] }])
  })
  it('leaves wrong provider, too far apart, or ambiguous amounts for a person', () => {
    expect(autoMatch([credit('c1', 'tal', '2026-10-02', 1000)], [stmt('s1', 'cv', '2026-10-02', 1000)])).toEqual([])
    expect(autoMatch([credit('c1', 'tal', '2026-12-02', 1000)], [stmt('s1', 'tal', '2026-10-02', 1000)])).toEqual([])
    expect(autoMatch([credit('c1', null, '2026-10-02', 1000)], [stmt('s1', 'tal', '2026-10-02', 1000)])).toEqual([])
    expect(autoMatch(
      [credit('c1', 'z', '2026-10-05', 11000), credit('c2', 'z', '2026-10-12', 11000)],
      [stmt('s1', 'z', '2026-10-05', 11000)],
    )).toEqual([])
  })
  it('matches two credits that together pay one statement (IDPS + Super)', () => {
    const m = autoMatch(
      [credit('idps', 'mac', '2026-07-08', 1680859), credit('super', 'mac', '2026-07-08', 4595271)],
      [stmt('report', 'mac', '2026-07-08', 6276130)],
    )
    expect(m).toEqual([{ creditIds: ['idps', 'super'], statementIds: ['report'] }])
  })
  it('matches one credit that pays two statements', () => {
    const m = autoMatch(
      [credit('c', 'au', '2026-07-06', 750000)],
      [stmt('a', 'au', '2026-07-06', 250000), stmt('b', 'au', '2026-07-06', 500000), stmt('x', 'au', '2026-07-06', 123)],
    )
    expect(m).toEqual([{ creditIds: ['c'], statementIds: ['a', 'b'] }])
  })
})

describe('suggestions', () => {
  it('offers the nearest amounts of the same provider first', () => {
    const c = credit('c', 'tal', '2026-10-02', 10000)
    const s = suggestStatements(c, [stmt('a', 'tal', '2026-10-01', 12000), stmt('b', 'tal', '2026-10-01', 10050), stmt('o', 'cv', '2026-10-01', 10000)])
    expect(s.map((x) => x.id)).toEqual(['b', 'a'])
    expect(suggestCredits(stmt('s', 'tal', '2026-10-01', 10000), [c, credit('d', 'tal', '2026-10-09', 10000)]).map((x) => x.id)).toEqual(['c', 'd'])
  })
})

describe('matchGroups', () => {
  it('joins links into groups and reconciles each', () => {
    const g = matchGroups(
      [
        { bank_transaction_id: 'idps', statement_id: 'report' },
        { bank_transaction_id: 'super', statement_id: 'report' },
        { bank_transaction_id: 'c3', statement_id: 's3' },
      ],
      new Map([['idps', 100], ['super', 200], ['c3', 500]]),
      new Map([['report', 301], ['s3', 450]]),
    )
    expect(g.map((x) => [x.creditIds, x.statementIds, x.diff, x.balanced])).toEqual([
      [['idps', 'super'], ['report'], -1, true],
      [['c3'], ['s3'], 50, false],
    ])
  })
})

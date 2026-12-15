'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase'
import { errorMessage, loadLookups, type Lookups } from '@/lib/data'
import {
  dedupeKeys, detectBankHeaderRow, guessBankColumns, identifyProvider, parseBankRows,
  type BankColumns, type BankReference,
} from '@/lib/bank'
import { loadBankReferences, runAutoMatch } from '@/lib/bank-data'
import { cellText, type ParsedSheet } from '@/lib/import/cells'
import { fmtMoney } from '@/lib/money'
import { dateLabel, monthKey } from '@/lib/periods'
import { Badge, Button, Card, ErrorBanner, Field, Loading, Notice, PageHeader, inputCls, tdCls, tdNumCls, thCls, thNumCls } from '@/components/ui'

const BATCH = 500
const COLUMN_FIELDS: { field: keyof BankColumns; label: string; help: string }[] = [
  { field: 'date', label: 'Date *', help: 'The transaction date.' },
  { field: 'description', label: 'Description', help: 'Who paid — used to tell which provider it was.' },
  { field: 'amount', label: 'Amount (signed)', help: 'One column, credits positive. Or use Credit / Debit.' },
  { field: 'credit', label: 'Credit', help: 'Money in, when the bank splits credits and debits.' },
  { field: 'debit', label: 'Debit', help: 'Money out (skipped — only credits are imported).' },
]

export default function UploadBankStatementPage() {
  const supabase = useMemo(() => createClient(), [])
  const router = useRouter()
  const [lookups, setLookups] = useState<Lookups | null>(null)
  const [refs, setRefs] = useState<BankReference[]>([])
  const [account, setAccount] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [parsing, setParsing] = useState(false)
  const [sheets, setSheets] = useState<ParsedSheet[] | null>(null)
  const [sheetName, setSheetName] = useState('')
  const [headerRow, setHeaderRow] = useState(0)
  const [columns, setColumns] = useState<BankColumns>({})
  const [existing, setExisting] = useState<Set<string>>(new Set())
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    Promise.all([
      loadLookups(supabase),
      loadBankReferences(supabase),
      supabase.from('bank_statements').select('account_name').order('created_at', { ascending: false }).limit(1),
    ]).then(([l, r, last]) => {
      setLookups(l)
      setRefs(r)
      setAccount((last.data?.[0]?.account_name as string | undefined) ?? 'Macquarie business cheque account')
    }).catch((e) => setError(errorMessage(e)))
  }, [supabase])

  const sheet = sheets?.find((s) => s.name === sheetName) ?? sheets?.[0] ?? null
  const headers = sheet ? (sheet.rows[headerRow] ?? []).map(cellText) : []
  const parsed = useMemo(() => (sheet ? parseBankRows(sheet.rows, headerRow, columns) : null), [sheet, headerRow, columns])
  const keys = useMemo(() => (parsed ? dedupeKeys(account, parsed.credits) : []), [parsed, account])
  const providerFor = useMemo(
    () => (parsed && lookups ? parsed.credits.map((c) => identifyProvider(c.description, refs, lookups.providers)) : []),
    [parsed, lookups, refs]
  )

  // Credits already imported from an earlier, overlapping export.
  useEffect(() => {
    if (!keys.length) return setExisting(new Set())
    let cancelled = false
    ;(async () => {
      const found = new Set<string>()
      for (let i = 0; i < keys.length; i += 200) {
        const { data } = await supabase.from('bank_transactions').select('dedupe_key').in('dedupe_key', keys.slice(i, i + 200))
        for (const r of data ?? []) found.add(r.dedupe_key as string)
      }
      if (!cancelled) setExisting(found)
    })()
    return () => { cancelled = true }
  }, [supabase, keys])

  function adopt(s: ParsedSheet) {
    const hr = detectBankHeaderRow(s.rows)
    setSheetName(s.name)
    setHeaderRow(hr)
    setColumns(guessBankColumns((s.rows[hr] ?? []).map(cellText)))
  }

  async function onFile(f: File | null) {
    setFile(f)
    setSheets(null)
    setError(null)
    if (!f) return
    setParsing(true)
    try {
      const body = new FormData()
      body.append('file', f)
      const res = await fetch('/api/statements/parse', { method: 'POST', body })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error ?? 'Could not read the file')
      setSheets(json.sheets)
      adopt(json.sheets[0])
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setParsing(false)
    }
  }

  const credits = parsed?.credits ?? []
  const fresh = credits.map((c, i) => ({ c, key: keys[i], providerId: providerFor[i] })).filter((x) => !existing.has(x.key))
  const identified = fresh.filter((x) => x.providerId).length
  const total = fresh.reduce((a, x) => a + x.c.amountCents, 0)
  const canImport = !!file && !!account.trim() && fresh.length > 0 && !saving

  async function save() {
    if (!canImport || !file || !parsed) return
    setSaving(true)
    setError(null)
    let bankId: string | null = null
    let storagePath: string | null = null
    try {
      const { data: firmId, error: firmErr } = await supabase.rpc('get_my_firm_id')
      if (firmErr || !firmId) throw new Error('Your account is not linked to a firm')
      const dates = credits.map((c) => c.date).sort()
      const { data: bs, error: bErr } = await supabase.from('bank_statements').insert({
        account_name: account.trim(),
        file_name: file.name,
        period_start: dates[0] ?? null,
        period_end: dates[dates.length - 1] ?? null,
        credit_count: fresh.length,
        credits_cents: total,
      }).select('id').single()
      if (bErr) throw new Error(bErr.message)
      bankId = bs.id as string

      storagePath = `${firmId}/bank/${bankId}/${file.name.replace(/[^\w.-]+/g, '_')}`
      const up = await supabase.storage.from('statements').upload(storagePath, file, { contentType: file.type || undefined })
      if (up.error) throw new Error(`Could not store the original file: ${up.error.message}`)
      const pathErr = (await supabase.from('bank_statements').update({ storage_path: storagePath }).eq('id', bankId)).error
      if (pathErr) throw new Error(pathErr.message)

      const rows = fresh.map(({ c, key, providerId }) => ({
        bank_statement_id: bankId,
        txn_date: c.date,
        description: c.description,
        amount_cents: c.amountCents,
        provider_id: providerId,
        provider_source: providerId ? 'rule' : null,
        dedupe_key: key,
      }))
      for (let i = 0; i < rows.length; i += BATCH) {
        const { error: tErr } = await supabase.from('bank_transactions').insert(rows.slice(i, i + BATCH))
        if (tErr) throw new Error(tErr.message)
      }

      const freshDates = fresh.map((x) => x.c.date).sort()
      await runAutoMatch(supabase, freshDates[0], freshDates[freshDates.length - 1])

      // Open the month most of these credits fall in.
      const byMonth = new Map<string, number>()
      for (const d of freshDates) byMonth.set(monthKey(d), (byMonth.get(monthKey(d)) ?? 0) + 1)
      const month = [...byMonth.entries()].sort((a, b) => b[1] - a[1])[0][0]
      router.push(`/bank?month=${month}`)
    } catch (e) {
      if (bankId) await supabase.from('bank_statements').delete().eq('id', bankId)
      if (storagePath) await supabase.storage.from('statements').remove([storagePath])
      setError(errorMessage(e))
      setSaving(false)
    }
  }

  if (!lookups) return <><ErrorBanner error={error} /><Loading /></>
  const providerName = new Map(lookups.providers.map((p) => [p.id, p.name]))

  return (
    <div className="space-y-5 max-w-6xl">
      <PageHeader
        title="Upload bank statement"
        sub="The business account's transactions for the month. Only credits are kept; each is matched to the provider and commission statement that paid it."
      />
      <ErrorBanner error={error} />

      <Card title="1. Bank export">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Account" help="So exports of different accounts are kept apart.">
            <input className={`${inputCls} w-full`} value={account} onChange={(e) => setAccount(e.target.value)} />
          </Field>
          <Field label="Transactions file (.xlsx or .csv)" help="Export from internet banking. Overlapping dates are fine — credits already imported are skipped.">
            <input type="file" accept=".xlsx,.xlsm,.csv" onChange={(e) => onFile(e.target.files?.[0] ?? null)} />
          </Field>
        </div>
        {parsing && <p className="text-sm text-gray-500 mt-2">Reading file…</p>}
      </Card>

      {sheet && parsed && (
        <Card title="2. Columns">
          <div className="grid gap-3 md:grid-cols-6">
            {sheets!.length > 1 && (
              <Field label="Sheet">
                <select className={`${inputCls} w-full`} value={sheet.name} onChange={(e) => adopt(sheets!.find((s) => s.name === e.target.value)!)}>
                  {sheets!.map((s) => <option key={s.name}>{s.name}</option>)}
                </select>
              </Field>
            )}
            <Field label="Header row">
              <input type="number" min={1} className={`${inputCls} w-24`} value={headerRow + 1} onChange={(e) => {
                const hr = Math.max(0, Number(e.target.value) - 1)
                setHeaderRow(hr)
                setColumns(guessBankColumns((sheet.rows[hr] ?? []).map(cellText)))
              }} />
            </Field>
            {COLUMN_FIELDS.map(({ field, label, help }) => (
              <Field key={field} label={label} help={help}>
                <select className={`${inputCls} w-full`} value={columns[field] ?? ''} onChange={(e) => setColumns((c) => ({ ...c, [field]: e.target.value || undefined }))}>
                  <option value="">—</option>
                  {headers.filter(Boolean).map((h) => <option key={h} value={h}>{h}</option>)}
                </select>
              </Field>
            ))}
          </div>
          {(!columns.date || (!columns.amount && !columns.credit)) && (
            <div className="mt-3"><Notice tone="warn">Choose the date column and either the amount or the credit column.</Notice></div>
          )}
        </Card>
      )}

      {parsed && credits.length > 0 && (
        <Card title="3. Check and import">
          <div className="grid gap-3 md:grid-cols-5 text-sm mb-4">
            <div><div className="text-gray-500">Credits</div><div className="font-semibold">{credits.length}</div></div>
            <div><div className="text-gray-500">Already imported</div><div className="font-semibold">{credits.length - fresh.length}</div></div>
            <div><div className="text-gray-500">New credits total</div><div className="font-semibold tabular-nums">{fmtMoney(total)}</div></div>
            <div><div className="text-gray-500">Provider recognised</div><div className="font-semibold">{identified} of {fresh.length}</div></div>
            <div><div className="text-gray-500">Debits skipped</div><div className="font-semibold">{parsed.debits}</div></div>
          </div>
          {parsed.errors.length > 0 && (
            <div className="mb-3"><Notice tone="warn">
              {parsed.errors.length} row{parsed.errors.length > 1 ? 's' : ''} skipped: {parsed.errors.slice(0, 5).map((e) => `row ${e.rowNumber}: ${e.message}`).join('; ')}
            </Notice></div>
          )}
          <div className="overflow-x-auto border border-gray-200 rounded max-h-[32rem]">
            <table className="min-w-full">
              <thead className="sticky top-0">
                <tr>
                  <th className={thCls}>Date</th>
                  <th className={thCls}>Description</th>
                  <th className={thCls}>Provider</th>
                  <th className={thNumCls}>Amount</th>
                </tr>
              </thead>
              <tbody>
                {credits.map((c, i) => (
                  <tr key={c.rowNumber} className={i % 2 ? 'bg-row' : 'bg-white'}>
                    <td className={`${tdCls} whitespace-nowrap`}>{dateLabel(c.date)}</td>
                    <td className={tdCls}>{c.description || '—'}</td>
                    <td className={tdCls}>
                      {existing.has(keys[i]) ? <Badge>already imported</Badge>
                        : providerFor[i] ? providerName.get(providerFor[i]!)
                        : <Badge tone="warn">to identify</Badge>}
                    </td>
                    <td className={tdNumCls}>{fmtMoney(c.amountCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between gap-3 mt-4">
            <p className="text-xs text-gray-500">
              Unrecognised credits (client deposits, new providers) are identified on the <Link href="/bank" className="underline">Bank reconciliation</Link> page — what you choose there is remembered.
            </p>
            <Button disabled={!canImport} onClick={save}>{saving ? 'Importing…' : `Import ${fresh.length} credit${fresh.length === 1 ? '' : 's'}`}</Button>
          </div>
        </Card>
      )}
      {parsed && sheet && credits.length === 0 && columns.date && (columns.amount || columns.credit) && (
        <Notice tone="warn">No credits found in this file.</Notice>
      )}
    </div>
  )
}

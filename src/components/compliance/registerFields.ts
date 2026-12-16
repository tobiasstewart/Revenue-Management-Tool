// Converting register rows between the database and form inputs.
import { centsToInput, fmtMoney, parseAmountToCents } from '@/lib/money'
import { dateLabel, todayIso } from '@/lib/periods'
import type { RField, RegisterConfig, Row } from '@/lib/registers'

/** Columns the database owns — never sent on insert/update. */
const SERVER_OWNED = new Set(['id', 'firm_id', 'ref_no', 'created_at', 'created_by', 'updated_at'])

export type FormValues = Record<string, string | boolean>

export function rowToForm(cfg: RegisterConfig, row: Row): FormValues {
  const out: FormValues = {}
  for (const f of cfg.fields) {
    const v = row[f.key]
    if (f.type === 'bool') out[f.key] = !!v
    else if (f.type === 'money') out[f.key] = v === null || v === undefined ? '' : centsToInput(Number(v))
    else out[f.key] = v === null || v === undefined ? '' : String(v)
  }
  return out
}

export function formToRow(cfg: RegisterConfig, values: FormValues): { row: Row; errors: string[] } {
  const row: Row = {}
  const errors: string[] = []
  for (const f of cfg.fields) {
    if (f.readOnly || SERVER_OWNED.has(f.key)) continue
    const raw = values[f.key]
    if (f.type === 'bool') { row[f.key] = !!raw; continue }
    const s = typeof raw === 'string' ? raw.trim() : ''
    if (!s) {
      if (f.required) errors.push(`${f.label} is required`)
      row[f.key] = null
      continue
    }
    if (f.type === 'money') {
      const cents = parseAmountToCents(s)
      if (cents === null) errors.push(`${f.label}: not an amount`)
      row[f.key] = cents
    } else if (f.type === 'dollars' || f.type === 'number') {
      const n = Number(s.replace(/[$,\s]/g, ''))
      if (!Number.isFinite(n) || n < 0) errors.push(`${f.label}: not a number`)
      row[f.key] = f.type === 'dollars' ? Math.round(n) : n
    } else if (f.type === 'code') {
      row[f.key] = Number(s)
    } else {
      row[f.key] = s
    }
  }
  return { row, errors }
}

/** Sensible starting values for a new record. */
export function newRecordDefaults(cfg: RegisterConfig): FormValues {
  const today = todayIso()
  const base = rowToForm(cfg, {})
  const d: Record<string, Record<string, string | boolean>> = {
    breaches: { status: 'investigating', aware_date: today },
    complaints: { status: 'open', received_date: today },
    conflicts: { status: 'current', notified_date: today },
    risks: { date_added: today },
    benefits: { received_date: today, influence: 'N' },
    aml_customers: { status: 'active', customer_type: 'individual' },
    suspicious_matters: { decision: 'pending', raised_date: today },
  }
  return { ...base, ...(d[cfg.table] ?? {}) }
}

export interface DisplayCtx { adviserName: (id: string) => string; householdName: (id: string) => string }

/** A stored value as text for lists. */
export function displayValue(f: RField | undefined, v: unknown, ctx: DisplayCtx): string {
  if (v === null || v === undefined || v === '') return ''
  if (!f) return String(v)
  switch (f.type) {
    case 'date': return dateLabel(String(v))
    case 'money': return fmtMoney(Number(v))
    case 'dollars': return `$${Number(v).toLocaleString('en-AU')}`
    case 'bool': return v ? 'Yes' : 'No'
    case 'adviser': return ctx.adviserName(String(v))
    case 'household': return ctx.householdName(String(v))
    case 'choice':
    case 'code': {
      const o = f.options?.find((x) => x.value === String(v))
      return o ? o.label : String(v)
    }
    default: return String(v)
  }
}

export function registerPath(cfg: RegisterConfig, id?: string): string {
  const base = `/${cfg.section}/${cfg.key}`
  return id ? `${base}/${id}` : base
}

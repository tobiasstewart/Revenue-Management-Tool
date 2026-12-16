// The in-app document library (policies, procedures, plans, the FSG,
// strategy text…) — one per Word document in the firm's compliance folders.
import type { IsoDate } from './periods'

export type SectionKey = 'aml' | 'audits' | 'cpd' | 'financials' | 'fsg' | 'procedures' | 'projects' | 'registers' | 'strategy' | 'tech'

export const SECTION_INFO: Record<SectionKey, { label: string; library: string; intro: string; defaultKind: DocKind }> = {
  aml: { label: 'AML', library: 'AML/CTF documents', intro: 'The AML/CTF Program and its companion procedures. Staff confirm they have read the program before doing any AML work and after every material change.', defaultKind: 'policy' },
  audits: { label: 'Audits', library: 'Audit documents', intro: 'Audit evidence and reports — the annual AFSL (FS70/FS71) audit, compliance reviews and file audits.', defaultKind: 'reference' },
  cpd: { label: 'CPD', library: 'CPD documents', intro: 'CPD policy, plans and supporting material.', defaultKind: 'policy' },
  financials: { label: 'Financials', library: 'Financial documents', intro: 'Financial analysis, projections and the material behind the AFSL financial requirements.', defaultKind: 'reference' },
  fsg: { label: 'FSG & Adviser Profiles', library: 'FSG & adviser profiles', intro: 'The Financial Services Guide and each adviser’s profile — what clients receive before any financial service.', defaultKind: 'template' },
  procedures: { label: 'Procedures & Manuals', library: 'Policies & procedures', intro: 'The licensee’s compliance manual, policies and procedures. Each is reviewed at least annually; documents marked “read & acknowledge” are signed off by every staff member.', defaultKind: 'policy' },
  projects: { label: 'Projects', library: 'Project documents', intro: 'Working documents for business projects.', defaultKind: 'reference' },
  registers: { label: 'Registers', library: 'Register documents', intro: 'Supporting documents for the registers.', defaultKind: 'reference' },
  strategy: { label: 'Strategy Text', library: 'Strategy text library', intro: 'Approved advice wording for Statements and Records of Advice, by advice area. Red/highlighted text is adviser guidance — “Copy client text” leaves it out.', defaultKind: 'strategy' },
  tech: { label: 'Tech and Tools', library: 'Tech & tools documents', intro: 'How the firm’s systems run — handover notes, guides and IT procedures.', defaultKind: 'guide' },
}
export const SECTION_KEYS = Object.keys(SECTION_INFO) as SectionKey[]
export const isSection = (s: string): s is SectionKey => s in SECTION_INFO

export type DocKind = 'policy' | 'procedure' | 'plan' | 'manual' | 'guide' | 'template' | 'strategy' | 'reference'
export const DOC_KINDS: { value: DocKind; label: string }[] = [
  { value: 'policy', label: 'Policy' },
  { value: 'procedure', label: 'Procedure' },
  { value: 'plan', label: 'Plan' },
  { value: 'manual', label: 'Manual' },
  { value: 'guide', label: 'Guide' },
  { value: 'template', label: 'Template / client document' },
  { value: 'strategy', label: 'Strategy text' },
  { value: 'reference', label: 'Reference' },
]

export type DocumentListRow = Omit<DocumentRow, 'body_html'>

export interface DocumentRow {
  id: string
  section: SectionKey
  category: string | null
  title: string
  kind: DocKind
  version: string | null
  owner: string | null
  effective_date: IsoDate | null
  review_months: number | null
  next_review_date: IsoDate | null
  requires_ack: boolean
  status: 'draft' | 'current' | 'archived'
  body_html: string
  source_file_name: string | null
  storage_path: string | null
  updated_at: string
  created_at: string
}

export const DOC_LIST_COLUMNS =
  'id, section, category, title, kind, version, owner, effective_date, review_months, next_review_date, requires_ack, status, source_file_name, storage_path, updated_at, created_at'

/**
 * Title and version from a Word file name: "Compliance-Manual-v2.4.docx" →
 * {title: "Compliance Manual", version: "2.4"}; "Pay A DAP V 2.0" → "Pay A DAP", "2.0".
 */
export function titleFromFileName(name: string): { title: string; version: string | null } {
  let base = name.replace(/\.docx$/i, '').replace(/\s*\(\d+\)\s*$/, '')
  let version: string | null = null
  const m = /[\s_-]+v\s?(\d+(?:\.\d+)*)(?:[_\s-]*WL)?\s*$/i.exec(base)
  if (m) { version = m[1]; base = base.slice(0, m.index) }
  base = base.replace(/[_\s-]+WL$/i, '')
  // Hyphen/underscore-joined names read better with spaces; keep " - " separators.
  if (!/\s/.test(base)) base = base.replace(/[-_]+/g, ' ')
  base = base.replace(/_/g, ' ').replace(/\s{2,}/g, ' ').trim()
  return { title: base, version }
}

/** Next review date: `fromDate` + `months` (31st → the month's last day). */
export function nextReview(fromDate: IsoDate, months: number): IsoDate {
  const y = Number(fromDate.slice(0, 4))
  const m = Number(fromDate.slice(5, 7)) - 1 + months
  const d = Number(fromDate.slice(8, 10))
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
  return new Date(Date.UTC(y, m, Math.min(d, last))).toISOString().slice(0, 10)
}

export type ReviewState = 'overdue' | 'due_soon' | 'ok' | 'none'
export function reviewState(doc: Pick<DocumentRow, 'next_review_date' | 'status'>, today: IsoDate): ReviewState {
  if (doc.status === 'archived' || !doc.next_review_date) return 'none'
  if (doc.next_review_date < today) return 'overdue'
  const soon = new Date(today + 'T00:00:00Z')
  soon.setUTCDate(soon.getUTCDate() + 30)
  return doc.next_review_date <= soon.toISOString().slice(0, 10) ? 'due_soon' : 'ok'
}

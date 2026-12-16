// The compliance registers (breach, complaints, conflicts of interest, risk,
// non-monetary benefits) — one config per register drives its list, form and
// alerts. Fields and choice lists follow the firm's Excel registers. PURE.
import { addDays, todayIso } from './periods'

export type RFieldType = 'text' | 'longtext' | 'date' | 'money' | 'dollars' | 'number' | 'bool' | 'choice' | 'code' | 'adviser' | 'household'
export interface Choice { value: string; label: string }
export interface RField {
  key: string
  label: string
  type: RFieldType
  group: string
  options?: Choice[]
  required?: boolean
  help?: string
  /** Shown but never edited (generated in the database). */
  readOnly?: boolean
  /** Only show when the predicate holds for the row being edited. */
  showIf?: (row: Row) => boolean
}
export type Row = Record<string, unknown> & { id?: string; ref_no?: number | null }

export type AlertTone = 'bad' | 'warn' | 'info'
export interface RowAlert { tone: AlertTone; text: string }

export interface RegisterConfig {
  key: string
  table: 'breaches' | 'complaints' | 'conflicts' | 'risks' | 'benefits' | 'aml_customers' | 'suspicious_matters'
  /** Sidebar heading the register lives under. */
  section: 'registers' | 'aml'
  /** Visible to admins only (RLS enforces it). */
  adminOnly?: boolean
  prefix: string
  title: string
  singular: string
  intro: string
  groups: string[]
  fields: RField[]
  /** Columns in the list view, in order (field keys). */
  listColumns: string[]
  /** Short one-line title for a row. */
  summary: (r: Row) => string
  isOpen: (r: Row) => boolean
  alerts: (r: Row, today: string) => RowAlert[]
  defaultSort: string
}

const opts = (...values: string[]): Choice[] => values.map((v) => ({ value: v, label: v }))
const coded = (pairs: [number | string, string][]): Choice[] => pairs.map(([v, l]) => ({ value: String(v), label: `${v} – ${l}` }))

export function refLabel(cfg: RegisterConfig, r: Row): string {
  return r.ref_no ? `${cfg.prefix}-${String(r.ref_no).padStart(4, '0')}` : 'New'
}

/** Calendar days from a to b (b − a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000)
}

/** `n` business days (Mon–Fri) after `iso`; public holidays aren't modelled. */
export function addBusinessDays(iso: string, n: number): string {
  let d = iso
  for (let i = 0; i < n; i++) {
    d = addDays(d, 1)
    while ([0, 6].includes(new Date(d + 'T00:00:00Z').getUTCDay())) d = addDays(d, 1)
  }
  return d
}
export const nextBusinessDay = (iso: string) => addBusinessDays(iso, 1)

const str = (v: unknown) => (typeof v === 'string' && v ? v : null)

// ── Breach register ─────────────────────────────────────────

export const BREACH_STATUS: Choice[] = [
  { value: 'draft', label: 'Draft – not yet submitted to ASIC' },
  { value: 'submitted', label: 'Submitted to ASIC' },
  { value: 'investigating', label: 'Investigation incomplete' },
  { value: 'remediating', label: 'Remediation incomplete' },
  { value: 'investigation_complete', label: 'Investigation completed – not yet in draft' },
  { value: 'closed_reportable', label: 'Closed – reportable situation' },
  { value: 'closed_not_reportable', label: 'Closed – not a reportable situation' },
  { value: 'closed_incident', label: 'Closed – incident, not a breach' },
]
const breachClosed = (s: unknown) => typeof s === 'string' && s.startsWith('closed')

export const REPORTABLE_SITUATIONS = opts(
  'Breach of a core obligation and the breach is significant',
  'Investigation >30 days into a possible core obligation breach',
  'Investigation >30 days and no breach of core obligation found',
  'Gross negligence',
  'Serious fraud',
  'Not a reportable situation – other breach',
  'Not a reportable situation – incident only',
)
const notReportable = (v: unknown) => typeof v === 'string' && v.startsWith('Not a reportable')

export const BREACHES: RegisterConfig = {
  key: 'breaches',
  section: 'registers',
  table: 'breaches',
  prefix: 'B',
  title: 'Breach register',
  singular: 'breach or incident',
  intro: 'Every breach, likely breach and incident — the licensee’s or an adviser’s. Reportable situations must be lodged with ASIC within 30 calendar days of first knowing there are reasonable grounds to believe one has arisen (s912DAA).',
  groups: ['The breach', 'Reportability', 'Investigation & response', 'Reporting & status'],
  fields: [
    { key: 'reference', label: 'Your reference', type: 'text', group: 'The breach', help: 'Optional — e.g. date, client surname and adviser initials, as in the old register.' },
    { key: 'adviser_id', label: 'Adviser (leave blank for a licensee breach)', type: 'adviser', group: 'The breach' },
    { key: 'household_id', label: 'Client household (if any)', type: 'household', group: 'The breach' },
    { key: 'aware_date', label: 'Date first became aware of the breach/incident', type: 'date', group: 'The breach', required: true },
    { key: 'description', label: 'Description of the breach/incident', type: 'longtext', group: 'The breach', required: true },
    { key: 'law_reference', label: 'Regulation/Act and section', type: 'text', group: 'The breach', help: 'e.g. Corporations Act s961B' },
    { key: 'first_instance_date', label: 'Date of first instance', type: 'date', group: 'The breach' },
    { key: 'last_instance_date', label: 'Date of last instance', type: 'date', group: 'The breach' },
    { key: 'aware_source', label: 'What made you aware of the breach', type: 'choice', group: 'The breach', options: opts(
      'Internal – Compliance', 'Internal – Staff report or business unit report', 'Internal – Whistleblower', 'Internal – Audit function',
      'Internal – Adviser assurance', 'External – Client complaint (IDR)', 'External – Client complaint (EDR)', 'External – Audit',
      'External – Media', 'External – Industry codes', 'External – Committee or industry association', 'External – AFCA systemic issue',
      'Regulator – ASIC', 'Regulator – APRA', 'Regulator – AUSTRAC', 'Regulator – Other') },
    { key: 'complaint_id', label: 'Linked complaint', type: 'text', group: 'The breach', readOnly: true, showIf: (r) => !!r.complaint_id },
    { key: 'reportable_situation', label: 'Reportable situation', type: 'choice', group: 'Reportability', options: REPORTABLE_SITUATIONS },
    { key: 'deemed_significant', label: 'Why the core-obligation breach is significant (deemed)', type: 'choice', group: 'Reportability', options: opts(
      'Dishonesty (3 months+ imprisonment)', 'Offence with 12 months+ imprisonment', 'Civil penalty', 'Misleading or deceptive conduct',
      'Material damage or loss', 'Systemic breaches', 'Impacts the licensee’s ability to provide financial services',
      'Indicates inadequate compliance arrangements', 'Other', 'N/A') },
    { key: 'significant_date', label: 'Date became aware the breach was significant (reportable)', type: 'date', group: 'Reportability', help: 'Starts the 30-day ASIC clock.' },
    { key: 'report_due_date', label: 'Due to be reported to ASIC by', type: 'date', group: 'Reportability', readOnly: true },
    { key: 'financial_loss', label: 'Financial loss to client or licensee', type: 'text', group: 'Reportability', help: 'Who lost what — "Nil" if none.' },
    { key: 'loss_cents', label: 'Amount of loss', type: 'money', group: 'Reportability' },
    { key: 'investigation', label: 'Details of investigation (incl. date it will become reportable)', type: 'longtext', group: 'Investigation & response' },
    { key: 'rectification', label: 'Rectification – steps taken so the breach is not still occurring', type: 'longtext', group: 'Investigation & response' },
    { key: 'remediation', label: 'Remediation – steps taken or planned for affected clients (whether and when compensated)', type: 'longtext', group: 'Investigation & response' },
    { key: 'prevention', label: 'Preventative measures', type: 'longtext', group: 'Investigation & response' },
    { key: 'root_cause', label: 'Root cause', type: 'choice', group: 'Investigation & response', options: opts(
      'Policy or process deficiency', 'System deficiency', 'Staff – inadequate supervision/lack of training', 'Staff – negligence/error',
      'Fraud/misappropriation', 'Staff – misconduct', 'Failure to comply with breach reporting requirements to ASIC',
      'Failure to comply with other statutory reporting requirements to ASIC', 'Misunderstanding of obligation/s',
      'Inadequate management controls', 'Inadequate human resources', 'Inadequate financial resources',
      'Inadequate technological resources', 'Failed change initiative', 'Inadequate risk management',
      'Inadequate compliance measures', 'Other', 'Not known or investigated') },
    { key: 'asic_reported_date', label: 'Date reported to ASIC', type: 'date', group: 'Reporting & status' },
    { key: 'asic_reference', label: 'ASIC reference number', type: 'text', group: 'Reporting & status' },
    { key: 'status', label: 'Status', type: 'choice', group: 'Reporting & status', options: BREACH_STATUS, required: true },
    { key: 'closed_date', label: 'Date completed or closed', type: 'date', group: 'Reporting & status' },
  ],
  listColumns: ['aware_date', 'adviser_id', 'description', 'reportable_situation', 'report_due_date', 'status'],
  summary: (r) => (str(r.description) ?? '').slice(0, 90),
  isOpen: (r) => !breachClosed(r.status),
  alerts: (r, today) => {
    const out: RowAlert[] = []
    const due = str(r.report_due_date)
    if (due && !r.asic_reported_date && !notReportable(r.reportable_situation) && !breachClosed(r.status)) {
      const left = daysBetween(today, due)
      if (left < 0) out.push({ tone: 'bad', text: `ASIC report overdue by ${-left} day${left === -1 ? '' : 's'}` })
      else if (left <= 10) out.push({ tone: 'warn', text: `ASIC report due in ${left} day${left === 1 ? '' : 's'}` })
      else out.push({ tone: 'info', text: `ASIC report due ${due}` })
    }
    if (!r.significant_date && !breachClosed(r.status) && str(r.aware_date) && daysBetween(str(r.aware_date)!, today) > 30) {
      out.push({ tone: 'warn', text: 'Open more than 30 days without a reportability decision — an investigation over 30 days is itself reportable' })
    }
    if (breachClosed(r.status) && !r.closed_date) out.push({ tone: 'warn', text: 'Closed without a closed date' })
    return out
  },
  defaultSort: 'aware_date',
}

// ── Complaints register (incl. ASIC IDR data) ───────────────

export const IDR = {
  complainantType: coded([[1, 'Individual or couple'], [2, 'Small business (<100 employees)'], [3, 'Other (trust, SMSF trustee, executor, large business)'], [9, 'Unknown']]),
  gender: coded([[1, 'Male'], [2, 'Female'], [3, 'Non-binary'], [9, 'Unknown / not applicable (couples)']]),
  age: coded([[1, 'Under 18'], [2, '18–24'], [3, '25–34'], [4, '35–44'], [5, '45–54'], [6, '55–64'], [7, '65–74'], [8, '75 and over'], [9, 'Unknown / not applicable (couples)']]),
  channel: coded([[1, 'Face to face'], [2, 'Phone'], [3, 'Email'], [4, 'Web chat'], [5, 'Online form'], [6, 'Social media'], [7, 'Referral from AFCA'], [8, 'Other'], [9, 'Unknown']]),
  aboutRep: coded([[1, 'Yes – about an authorised representative'], [2, 'No – employee representative or the licensee'], [9, 'Unknown']]),
  outcome: coded([[1, 'Service-based remedy'], [2, 'Monetary remedy'], [3, 'Contract/policy variation'], [4, 'Decision changed'], [5, 'Other remedy'], [6, 'Withdrawn/discontinued'], [7, 'Referred to another financial firm'], [8, 'No remedy / apology or explanation only']]),
}
const individual = (r: Row) => String(r.complainant_type ?? '') === '1'
const closed = (r: Row) => r.status === 'closed'

/** RG 271: acknowledge within 24 hours / 1 business day; final IDR response within 30 calendar days. */
export function complaintDeadlines(received: string) {
  return { acknowledge: nextBusinessDay(received), respond: addDays(received, 30) }
}

export const COMPLAINTS: RegisterConfig = {
  key: 'complaints',
  section: 'registers',
  table: 'complaints',
  prefix: 'C',
  title: 'Complaints register',
  singular: 'complaint',
  intro: 'Every complaint, however small. RG 271: acknowledge within 24 hours (or the next business day) and give a final IDR response within 30 calendar days, or a delay notice explaining why not. The IDR data fields are reported to ASIC every six months.',
  groups: ['The complaint', 'Handling', 'ASIC IDR data'],
  fields: [
    { key: 'complainant', label: 'Complainant', type: 'text', group: 'The complaint', required: true },
    { key: 'household_id', label: 'Client household', type: 'household', group: 'The complaint' },
    { key: 'adviser_id', label: 'Adviser', type: 'adviser', group: 'The complaint' },
    { key: 'received_date', label: 'Date received', type: 'date', group: 'The complaint', required: true },
    { key: 'channel', label: 'How it was received (first channel)', type: 'code', group: 'The complaint', options: IDR.channel },
    { key: 'summary', label: 'Summary of complaint — dates, product, remedy sought, particulars', type: 'longtext', group: 'The complaint', required: true },
    { key: 'acknowledged_date', label: 'Date acknowledged', type: 'date', group: 'Handling' },
    { key: 'delay_notice_date', label: 'Date of IDR delay notification (if applicable)', type: 'date', group: 'Handling' },
    { key: 'response_date', label: 'Date of IDR response letter', type: 'date', group: 'Handling' },
    { key: 'status', label: 'Status', type: 'choice', group: 'Handling', options: [{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }], required: true,
      help: 'Closed = final IDR response given, or resolved to the complainant’s satisfaction within 5 business days.' },
    { key: 'closed_date', label: 'Date closed', type: 'date', group: 'Handling', showIf: closed },
    { key: 'edr_id', label: 'AFCA (EDR) case ID', type: 'text', group: 'Handling' },
    { key: 'edr_stage', label: 'EDR stage', type: 'text', group: 'Handling' },
    { key: 'edr_outcome', label: 'EDR outcome', type: 'text', group: 'Handling' },
    { key: 'notes', label: 'Other notes — remedy/compensation arrangements, actions, updates', type: 'longtext', group: 'Handling' },
    { key: 'breach_assessed', label: 'Assessed for breaches', type: 'bool', group: 'Handling' },
    { key: 'pi_notified', label: 'PI insurer notified', type: 'bool', group: 'Handling' },
    { key: 'complainant_type', label: 'Complainant type', type: 'code', group: 'ASIC IDR data', options: IDR.complainantType },
    { key: 'complainant_gender', label: 'Gender', type: 'code', group: 'ASIC IDR data', options: IDR.gender, showIf: individual },
    { key: 'complainant_age', label: 'Age group', type: 'code', group: 'ASIC IDR data', options: IDR.age, showIf: individual },
    { key: 'complainant_postcode', label: 'Postcode', type: 'text', group: 'ASIC IDR data', help: '"Overseas" or "Not applicable" if so.' },
    { key: 'about_rep', label: 'About an authorised representative?', type: 'code', group: 'ASIC IDR data', options: IDR.aboutRep },
    { key: 'product_a', label: 'Product or service (main)', type: 'text', group: 'ASIC IDR data', help: 'ASIC product/service code' },
    { key: 'product_b', label: 'Product or service (2nd)', type: 'text', group: 'ASIC IDR data' },
    { key: 'product_c', label: 'Product or service (3rd)', type: 'text', group: 'ASIC IDR data' },
    { key: 'issue_a', label: 'Issue (main)', type: 'text', group: 'ASIC IDR data', help: 'ASIC complaint issue code' },
    { key: 'issue_b', label: 'Issue (2nd)', type: 'text', group: 'ASIC IDR data' },
    { key: 'issue_c', label: 'Issue (3rd)', type: 'text', group: 'ASIC IDR data' },
    { key: 'outcome_a', label: 'Outcome (main)', type: 'code', group: 'ASIC IDR data', options: IDR.outcome, showIf: closed },
    { key: 'outcome_b', label: 'Outcome (2nd)', type: 'code', group: 'ASIC IDR data', options: IDR.outcome, showIf: closed },
    { key: 'outcome_c', label: 'Outcome (3rd)', type: 'code', group: 'ASIC IDR data', options: IDR.outcome, showIf: closed },
    { key: 'compensation_dollars', label: 'Compensation (whole dollars)', type: 'dollars', group: 'ASIC IDR data', showIf: (r) => ['outcome_a', 'outcome_b', 'outcome_c'].some((k) => String(r[k] ?? '') === '2') },
    { key: 'compensation_unknown', label: 'Compensation amount unknown', type: 'bool', group: 'ASIC IDR data', showIf: (r) => ['outcome_a', 'outcome_b', 'outcome_c'].some((k) => String(r[k] ?? '') === '2') },
    { key: 'days_open_override', label: 'Days open (only to override, e.g. a reopened complaint)', type: 'number', group: 'ASIC IDR data' },
  ],
  listColumns: ['received_date', 'complainant', 'adviser_id', 'summary', 'response_date', 'status'],
  summary: (r) => `${str(r.complainant) ?? ''} — ${(str(r.summary) ?? '').slice(0, 70)}`,
  isOpen: (r) => r.status !== 'closed',
  alerts: (r, today) => {
    const out: RowAlert[] = []
    const received = str(r.received_date)
    if (!received) return out
    const d = complaintDeadlines(received)
    if (!r.acknowledged_date && r.status !== 'closed') {
      if (today > d.acknowledge) out.push({ tone: 'bad', text: `Not acknowledged — was due ${d.acknowledge}` })
      else out.push({ tone: 'warn', text: `Acknowledge by ${d.acknowledge}` })
    }
    if (!r.response_date && r.status !== 'closed') {
      const left = daysBetween(today, d.respond)
      if (left < 0 && !r.delay_notice_date) out.push({ tone: 'bad', text: `IDR response overdue by ${-left} days and no delay notice` })
      else if (left < 0) out.push({ tone: 'warn', text: `IDR response overdue by ${-left} days (delay notice sent)` })
      else if (left <= 7) out.push({ tone: 'warn', text: `IDR response due in ${left} day${left === 1 ? '' : 's'}` })
    }
    if (!r.breach_assessed) out.push({ tone: 'info', text: 'Not yet assessed for breaches' })
    if (r.status === 'closed' && !r.outcome_a) out.push({ tone: 'warn', text: 'Closed without an IDR outcome' })
    return out
  },
  defaultSort: 'received_date',
}

/** Problems that would fail ASIC's IDR data validation. */
export function idrProblems(r: Row): string[] {
  const p: string[] = []
  if (!r.complainant_type) p.push('Complainant type')
  if (individual(r) && !r.complainant_gender) p.push('Gender')
  if (individual(r) && !r.complainant_age) p.push('Age group')
  if (!str(r.complainant_postcode)) p.push('Postcode')
  if (!r.channel) p.push('Channel')
  if (!r.about_rep) p.push('About a representative')
  if (!str(r.product_a)) p.push('Product or service')
  if (!str(r.issue_a)) p.push('Issue')
  if (closed(r)) {
    if (!r.outcome_a) p.push('Outcome')
    const monetary = ['outcome_a', 'outcome_b', 'outcome_c'].some((k) => String(r[k] ?? '') === '2')
    if (monetary && r.compensation_dollars == null && !r.compensation_unknown) p.push('Compensation amount')
    if (['6', '7', '8'].includes(String(r.outcome_a ?? '')) && (r.outcome_b || r.outcome_c)) p.push('Outcomes 6–8 must be the only outcome')
  }
  return p
}

export const IDR_CSV_HEADERS = [
  'ComplaintUniqueID', 'ComplaintProduct', 'ComplainantType', 'ComplainantGender', 'ComplainantAgeGroup', 'ComplainantPostcode',
  'ComplaintStatus', 'ComplaintChannel', 'DateReceived', 'DateClosed', 'DaysOpen', 'ComplaintAboutRep',
  'ProductOrServiceA', 'ProductOrServiceB', 'ProductOrServiceC', 'ComplaintIssueA', 'ComplaintIssueB', 'ComplaintIssueC',
  'ComplaintOutcomeA', 'ComplaintOutcomeB', 'ComplaintOutcomeC', 'CompensationAmount',
]
const dmy = (iso: unknown) => (typeof iso === 'string' && iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '')

/** One complaint as an ASIC IDR CSV row (numeric codes only; 999 = not applicable). */
export function idrRow(r: Row): string[] {
  const c = (v: unknown, na = '') => (v === null || v === undefined || v === '' ? na : String(v))
  const isClosed = closed(r)
  const monetary = ['outcome_a', 'outcome_b', 'outcome_c'].some((k) => String(r[k] ?? '') === '2')
  return [
    `C-${String(r.ref_no ?? '').padStart(4, '0')}`,
    'Not applicable',
    c(r.complainant_type),
    individual(r) ? c(r.complainant_gender) : '',
    individual(r) ? c(r.complainant_age) : '',
    c(r.complainant_postcode, 'Not applicable'),
    isClosed ? '2' : '1',
    c(r.channel, '9'),
    dmy(r.received_date),
    isClosed ? dmy(r.closed_date) : '',
    c(r.days_open_override),
    c(r.about_rep, '9'),
    c(r.product_a), c(r.product_b, '999'), c(r.product_c, '999'),
    c(r.issue_a), c(r.issue_b, '999'), c(r.issue_c, '999'),
    isClosed ? c(r.outcome_a) : '', isClosed ? c(r.outcome_b, '999') : '', isClosed ? c(r.outcome_c, '999') : '',
    monetary ? (r.compensation_unknown ? 'Unknown' : c(r.compensation_dollars)) : '',
  ]
}

/** ASIC IDR reporting periods: 1 Jan–30 Jun and 1 Jul–31 Dec. */
export function idrPeriod(iso: string): { from: string; to: string; label: string } {
  const y = iso.slice(0, 4)
  return Number(iso.slice(5, 7)) <= 6
    ? { from: `${y}-01-01`, to: `${y}-06-30`, label: `1 Jan – 30 Jun ${y}` }
    : { from: `${y}-07-01`, to: `${y}-12-31`, label: `1 Jul – 31 Dec ${y}` }
}

/** Complaints in an IDR period: received in it, or open at any point during it. */
export function inIdrPeriod(r: Row, from: string, to: string): boolean {
  const received = str(r.received_date)
  if (!received || received > to) return false
  const closedOn = str(r.closed_date)
  return !closedOn || closedOn >= from
}

// ── Conflicts of interest ───────────────────────────────────

export const CONFLICTS: RegisterConfig = {
  key: 'conflicts',
  section: 'registers',
  table: 'conflicts',
  prefix: 'COI',
  title: 'Conflicts of interest register',
  singular: 'conflict',
  intro: 'Conflicts of interest the licensee or its advisers have, and how each is managed — avoided, controlled or disclosed (s912A(1)(aa), RG 181).',
  groups: ['The conflict', 'Management'],
  fields: [
    { key: 'parties', label: 'Person or parties involved', type: 'text', group: 'The conflict', required: true },
    { key: 'adviser_id', label: 'Adviser (if one is involved)', type: 'adviser', group: 'The conflict' },
    { key: 'status', label: 'Status', type: 'choice', group: 'The conflict', required: true, options: [
      { value: 'current', label: 'Current' }, { value: 'investigation', label: 'Investigation' },
      { value: 'closed', label: 'Closed' }, { value: 'not_conflict', label: 'Not a conflict' }] },
    { key: 'notified_date', label: 'Date notified', type: 'date', group: 'The conflict' },
    { key: 'occurred_date', label: 'Date occurred / commenced', type: 'date', group: 'The conflict' },
    { key: 'identification_method', label: 'Method of identification', type: 'choice', group: 'The conflict', options: opts('Complaint', 'Internal identification', 'Notified by AR', 'Other') },
    { key: 'category', label: 'Category', type: 'choice', group: 'The conflict', options: opts(
      'Related parties & business interests', 'Conflicted remuneration / alternative remuneration', 'Conflicts priority rule', 'Other') },
    { key: 'description', label: 'Description', type: 'longtext', group: 'The conflict', required: true },
    { key: 'management_type', label: 'Conflict management type', type: 'choice', group: 'Management', options: [
      { value: 'avoid', label: 'Avoid' }, { value: 'control', label: 'Control' }, { value: 'disclose', label: 'Disclose' }, { value: 'na', label: 'N/A' }] },
    { key: 'management_detail', label: 'Conflict management detail', type: 'longtext', group: 'Management' },
    { key: 'assessment', label: 'Assessment', type: 'longtext', group: 'Management' },
    { key: 'closed_date', label: 'Date closed', type: 'date', group: 'Management', showIf: (r) => r.status === 'closed' || r.status === 'not_conflict' },
  ],
  listColumns: ['notified_date', 'parties', 'category', 'management_type', 'status'],
  summary: (r) => `${str(r.parties) ?? ''} — ${(str(r.description) ?? '').slice(0, 70)}`,
  isOpen: (r) => r.status === 'current' || r.status === 'investigation',
  alerts: (r) => {
    const out: RowAlert[] = []
    if ((r.status === 'current') && !r.management_type) out.push({ tone: 'warn', text: 'Current conflict with no management approach' })
    if (r.status === 'investigation') out.push({ tone: 'info', text: 'Under investigation' })
    return out
  },
  defaultSort: 'notified_date',
}

// ── Risk register ───────────────────────────────────────────

export const RATING: Choice[] = [{ value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }]
export const APPETITE: Choice[] = [
  { value: '3', label: '3 – Effective' },
  { value: '2', label: '2 – Within tolerance but requires monitoring' },
  { value: '1', label: '1 – Ineffective and requires action' },
]
export const RISK_REVIEW_DAYS = 365

export const RISKS: RegisterConfig = {
  key: 'risks',
  section: 'registers',
  table: 'risks',
  prefix: 'R',
  title: 'Risk register',
  singular: 'risk',
  intro: 'The licensee’s foreseeable risks, their treatment and how effective the controls are (s912A(1)(h)). Review each risk at least annually and whenever the business changes.',
  groups: ['The risk', 'Assessment'],
  fields: [
    { key: 'risk', label: 'Risk', type: 'longtext', group: 'The risk', required: true },
    { key: 'category', label: 'Category', type: 'choice', group: 'The risk', options: opts(
      'Strategy', 'Regulatory and compliance', 'People', 'Reputation', 'Business processes and systems', 'Financial') },
    { key: 'owner', label: 'Owner', type: 'text', group: 'The risk', help: 'The person responsible with authority to manage it.' },
    { key: 'date_added', label: 'Date added', type: 'date', group: 'The risk', required: true },
    { key: 'treatment_plan', label: 'Risk treatment plan (controls)', type: 'longtext', group: 'The risk' },
    { key: 'inherent_rating', label: 'Inherent risk rating (before controls)', type: 'choice', group: 'Assessment', options: RATING },
    { key: 'residual_rating', label: 'Residual risk rating (after controls)', type: 'choice', group: 'Assessment', options: RATING },
    { key: 'appetite', label: 'Risk appetite assessment', type: 'code', group: 'Assessment', options: APPETITE },
    { key: 'last_reviewed_date', label: 'Date last reviewed', type: 'date', group: 'Assessment' },
    { key: 'removed_date', label: 'Date removed', type: 'date', group: 'Assessment', help: 'Set when the risk no longer applies — it stays on record.' },
    { key: 'comments', label: 'Comments', type: 'longtext', group: 'Assessment' },
  ],
  listColumns: ['risk', 'category', 'inherent_rating', 'residual_rating', 'appetite', 'last_reviewed_date'],
  summary: (r) => (str(r.risk) ?? '').slice(0, 90),
  isOpen: (r) => !r.removed_date,
  alerts: (r, today) => {
    const out: RowAlert[] = []
    if (r.removed_date) return out
    if (String(r.appetite ?? '') === '1') out.push({ tone: 'bad', text: 'Controls ineffective — action required' })
    else if (String(r.appetite ?? '') === '2') out.push({ tone: 'warn', text: 'Within tolerance — monitor' })
    if (r.residual_rating === 'high') out.push({ tone: 'warn', text: 'High residual risk' })
    const reviewed = str(r.last_reviewed_date) ?? str(r.date_added)
    if (reviewed && daysBetween(reviewed, today) > RISK_REVIEW_DAYS) out.push({ tone: 'warn', text: `Not reviewed since ${reviewed}` })
    return out
  },
  defaultSort: 'date_added',
}

// ── Non-monetary benefits (gifts) ───────────────────────────

export const BENEFIT_THRESHOLD_CENTS = 30000

export const BENEFITS: RegisterConfig = {
  key: 'benefits',
  section: 'registers',
  table: 'benefits',
  prefix: 'G',
  title: 'Non-monetary benefits register',
  singular: 'benefit',
  intro: 'Gifts, hospitality and other non-monetary benefits advisers receive in connection with their role (Corporations Act Pt 7.7A — conflicted remuneration). Escalate to the licensee if a benefit is over $300, frequent, includes travel/accommodation or a material conference subsidy, or could reasonably be expected to influence advice or product choice (s963A).',
  groups: ['The benefit', 'Escalation'],
  fields: [
    { key: 'adviser_id', label: 'Adviser', type: 'adviser', group: 'The benefit', required: true },
    { key: 'received_date', label: 'Date received', type: 'date', group: 'The benefit', required: true },
    { key: 'provider', label: 'Provider / payer (including AFSL)', type: 'text', group: 'The benefit', required: true },
    { key: 'benefit_type', label: 'Benefit type', type: 'choice', group: 'The benefit', options: opts('Gift', 'Hospitality', 'Meal', 'Entertainment', 'Conference/training', 'Travel support', 'Other') },
    { key: 'description', label: 'Description of benefit / purpose', type: 'longtext', group: 'The benefit', required: true },
    { key: 'value_cents', label: 'Estimated value (incl. GST)', type: 'money', group: 'The benefit', required: true },
    { key: 'frequent', label: 'Frequent / regular from this provider', type: 'bool', group: 'The benefit' },
    { key: 'travel', label: 'Includes travel / accommodation', type: 'bool', group: 'The benefit' },
    { key: 'linked_to_advice', label: 'Linked to advice / product choice or client flows', type: 'bool', group: 'The benefit' },
    { key: 'influence', label: 'Could it reasonably be expected to influence advice or product choice?', type: 'choice', group: 'The benefit',
      options: opts('N', 'Y', 'Unsure'), help: 'Objective, reasonable-person test. Y or Unsure means escalate.' },
    { key: 'escalation_required', label: 'Escalation required', type: 'bool', group: 'Escalation', readOnly: true },
    { key: 'escalation_reason', label: 'Escalation reason', type: 'choice', group: 'Escalation', options: opts(
      'Single benefit over $300', 'Frequent/regular benefits from same provider', 'Travel/accommodation or material conference subsidy',
      'Linked to advice/product recommendation or client flows', 'Could reasonably influence advice/product choice (s963A)', 'Other (specify in notes)') },
    { key: 'reported_date', label: 'Date reported to licensee', type: 'date', group: 'Escalation' },
    { key: 'outcome', label: 'Compliance outcome', type: 'choice', group: 'Escalation', options: opts('Pending review', 'Approved', 'Approved with conditions', 'Declined') },
    { key: 'notes', label: 'Supporting evidence / notes', type: 'longtext', group: 'Escalation' },
  ],
  listColumns: ['received_date', 'adviser_id', 'provider', 'benefit_type', 'value_cents', 'escalation_required', 'outcome'],
  summary: (r) => `${str(r.provider) ?? ''} — ${(str(r.description) ?? '').slice(0, 70)}`,
  isOpen: (r) => benefitNeedsEscalation(r) && (!r.outcome || r.outcome === 'Pending review'),
  alerts: (r) => {
    const out: RowAlert[] = []
    if (benefitNeedsEscalation(r)) {
      if (!r.reported_date) out.push({ tone: 'bad', text: 'Needs escalating to the licensee' })
      else if (!r.outcome || r.outcome === 'Pending review') out.push({ tone: 'warn', text: 'Escalated — awaiting compliance outcome' })
      if (!r.escalation_reason) out.push({ tone: 'warn', text: 'Escalation reason not recorded' })
    }
    return out
  },
  defaultSort: 'received_date',
}

/** Same rule as the generated column, for unsaved rows. */
export function benefitNeedsEscalation(r: Row): boolean {
  if (typeof r.escalation_required === 'boolean' && r.id) return r.escalation_required
  return Number(r.value_cents ?? 0) > BENEFIT_THRESHOLD_CENTS || !!r.frequent || !!r.travel || !!r.linked_to_advice
    || (r.influence !== undefined && r.influence !== 'N' && r.influence !== null && r.influence !== '')
}


// ── AML/CTF: customer due diligence + suspicious matters ────

export const AML_REVIEW_YEARS: Record<string, number> = { high: 1, medium: 2, low: 3 }

export const AML_CUSTOMERS: RegisterConfig = {
  key: 'aml-customers',
  section: 'aml',
  table: 'aml_customers',
  prefix: 'CDD',
  title: 'Customer due diligence',
  singular: 'customer',
  intro: 'Identification, verification and risk rating for each customer receiving a designated service (AML/CTF Program s4). Enhanced due diligence — and written Compliance Officer approval before any service — for high-risk customers, PEPs and anyone with a sanctions or FATF connection. Files are reviewed yearly (high risk), every 2 years (medium) or every 3 years (low).',
  groups: ['Customer', 'Verification & risk', 'Ongoing due diligence'],
  fields: [
    { key: 'customer_name', label: 'Customer', type: 'text', group: 'Customer', required: true },
    { key: 'customer_type', label: 'Customer type', type: 'choice', group: 'Customer', required: true, options: [
      { value: 'individual', label: 'Individual' }, { value: 'company', label: 'Company' }, { value: 'trust', label: 'Trust' },
      { value: 'smsf', label: 'SMSF' }, { value: 'other', label: 'Other' }] },
    { key: 'household_id', label: 'Client household', type: 'household', group: 'Customer' },
    { key: 'adviser_id', label: 'Adviser', type: 'adviser', group: 'Customer' },
    { key: 'designated_services', label: 'Designated services provided', type: 'text', group: 'Customer' },
    { key: 'beneficial_owners', label: 'Beneficial owners / controllers (entities: 25%+ or control; trusts: trustees, settlor, beneficiaries)', type: 'longtext', group: 'Customer',
      showIf: (r) => r.customer_type !== 'individual' },
    { key: 'id_verified_date', label: 'Identity verified on', type: 'date', group: 'Verification & risk' },
    { key: 'verification_method', label: 'Verification method', type: 'text', group: 'Verification & risk', help: 'e.g. Annature ID verification' },
    { key: 'source_of_funds', label: 'Source of funds / wealth', type: 'longtext', group: 'Verification & risk' },
    { key: 'risk_rating', label: 'Customer risk rating', type: 'choice', group: 'Verification & risk', options: RATING },
    { key: 'pep', label: 'Politically exposed person (or family/close associate)', type: 'bool', group: 'Verification & risk' },
    { key: 'sanctions_flag', label: 'Sanctions / FATF high-risk country connection', type: 'bool', group: 'Verification & risk' },
    { key: 'edd_required', label: 'Enhanced due diligence required', type: 'bool', group: 'Verification & risk', readOnly: true },
    { key: 'edd_approved_date', label: 'Compliance Officer approval (EDD) on', type: 'date', group: 'Verification & risk' },
    { key: 'edd_notes', label: 'EDD steps, reasons and conditions', type: 'longtext', group: 'Verification & risk' },
    { key: 'last_review_date', label: 'Last periodic review', type: 'date', group: 'Ongoing due diligence' },
    { key: 'next_review_date', label: 'Next review due', type: 'date', group: 'Ongoing due diligence', readOnly: true },
    { key: 'status', label: 'Status', type: 'choice', group: 'Ongoing due diligence', required: true, options: [
      { value: 'active', label: 'Active' }, { value: 'declined', label: 'Declined / not onboarded' }, { value: 'offboarded', label: 'Offboarded' }] },
    { key: 'notes', label: 'Notes', type: 'longtext', group: 'Ongoing due diligence' },
  ],
  listColumns: ['customer_name', 'customer_type', 'risk_rating', 'id_verified_date', 'next_review_date', 'status'],
  summary: (r) => str(r.customer_name) ?? '',
  isOpen: (r) => r.status === 'active',
  alerts: (r, today) => {
    const out: RowAlert[] = []
    if (r.status !== 'active') return out
    if (!r.id_verified_date) out.push({ tone: 'bad', text: 'Identity not verified' })
    if (!r.risk_rating) out.push({ tone: 'warn', text: 'No risk rating' })
    if (amlNeedsEdd(r) && !r.edd_approved_date) out.push({ tone: 'bad', text: 'EDD — Compliance Officer approval needed before any service' })
    const next = str(r.next_review_date)
    if (next && next < today) out.push({ tone: 'warn', text: `Periodic review overdue (due ${next})` })
    return out
  },
  defaultSort: 'customer_name',
}

export function amlNeedsEdd(r: Row): boolean {
  if (typeof r.edd_required === 'boolean' && r.id) return r.edd_required
  return r.risk_rating === 'high' || !!r.pep || !!r.sanctions_flag
}

/** SMR to AUSTRAC: within 3 business days of forming the suspicion, 24 hours if terrorism financing. */
export function smrDue(raised: string, terrorism: boolean): string {
  return terrorism ? addDays(raised, 1) : addBusinessDays(raised, 3)
}

export const SUSPICIOUS_MATTERS: RegisterConfig = {
  key: 'suspicious-matters',
  section: 'aml',
  adminOnly: true,
  table: 'suspicious_matters',
  prefix: 'SM',
  title: 'Suspicious matter register',
  singular: 'concern',
  intro: 'Every AML/CTF concern raised, whether or not an SMR is lodged, with the Compliance Officer’s assessment and reasons. SMRs go to AUSTRAC within 3 business days (24 hours for terrorism financing). Visible to admins only — never tell the customer (tipping off is an offence).',
  groups: ['Concern', 'Decision'],
  fields: [
    { key: 'raised_date', label: 'Date raised', type: 'date', group: 'Concern', required: true },
    { key: 'raised_by', label: 'Raised by', type: 'text', group: 'Concern' },
    { key: 'customer', label: 'Customer', type: 'text', group: 'Concern', required: true },
    { key: 'description', label: 'What was noticed', type: 'longtext', group: 'Concern', required: true },
    { key: 'terrorism_financing', label: 'Suspected terrorism financing', type: 'bool', group: 'Concern' },
    { key: 'assessment', label: 'Compliance Officer assessment', type: 'longtext', group: 'Decision' },
    { key: 'decision', label: 'Decision', type: 'choice', group: 'Decision', required: true, options: [
      { value: 'pending', label: 'Pending assessment' }, { value: 'reported', label: 'SMR lodged with AUSTRAC' }, { value: 'not_reported', label: 'Not reported' }] },
    { key: 'decided_date', label: 'Decision date', type: 'date', group: 'Decision' },
    { key: 'reported_date', label: 'Date reported to AUSTRAC', type: 'date', group: 'Decision', showIf: (r) => r.decision === 'reported' },
    { key: 'austrac_reference', label: 'AUSTRAC reference', type: 'text', group: 'Decision', showIf: (r) => r.decision === 'reported' },
    { key: 'rationale', label: 'Reasons (required if not reported)', type: 'longtext', group: 'Decision' },
  ],
  listColumns: ['raised_date', 'customer', 'description', 'decision', 'reported_date'],
  summary: (r) => `${str(r.customer) ?? ''} — ${(str(r.description) ?? '').slice(0, 70)}`,
  isOpen: (r) => r.decision === 'pending',
  alerts: (r, today) => {
    const out: RowAlert[] = []
    const raised = str(r.raised_date)
    if (r.decision === 'pending' && raised) {
      const due = smrDue(raised, !!r.terrorism_financing)
      out.push(today > due
        ? { tone: 'bad', text: `Decision overdue — an SMR would have been due ${due}` }
        : { tone: 'warn', text: `Decide by ${due} (SMR deadline)` })
    }
    if (r.decision === 'not_reported' && !str(r.rationale)) out.push({ tone: 'warn', text: 'Record the reasons for not reporting' })
    if (r.decision === 'reported' && !r.reported_date) out.push({ tone: 'warn', text: 'Record the date lodged with AUSTRAC' })
    return out
  },
  defaultSort: 'raised_date',
}

export const REGISTERS: RegisterConfig[] = [BREACHES, COMPLAINTS, CONFLICTS, RISKS, BENEFITS, AML_CUSTOMERS, SUSPICIOUS_MATTERS]
export const registerByKey = (key: string) => REGISTERS.find((r) => r.key === key) ?? null

export function worstTone(alerts: RowAlert[]): AlertTone | null {
  if (alerts.some((a) => a.tone === 'bad')) return 'bad'
  if (alerts.some((a) => a.tone === 'warn')) return 'warn'
  return alerts.length ? 'info' : null
}

export { todayIso }

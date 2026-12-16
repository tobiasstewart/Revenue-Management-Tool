// CPD for relevant providers, per the firm's CPD Policy (v2.0): 40 hours per
// CPD year (36 if part-time all year), minimum hours per CPD area, +2 hours per
// specialist area the adviser is authorised in, at least 70% of the hours
// licensee-approved, professional reading capped at 4 hours and formal
// education at 30. Each adviser's CPD year runs from their own plan start. PURE.
import { addYears, type IsoDate } from './periods'

export const CPD_AREAS = [
  { key: 'technical', label: 'Technical competence', min: 5 },
  { key: 'client_care', label: 'Client care and practice', min: 5 },
  { key: 'regulatory', label: 'Regulatory compliance and consumer protection', min: 5 },
  { key: 'ethics', label: 'Professionalism and ethics', min: 9 },
  { key: 'tax', label: 'Tax (financial) advice', min: 5 },
  { key: 'general', label: 'General', min: 0 },
] as const
export type CpdArea = (typeof CPD_AREAS)[number]['key']

export const SPECIALIST_AREAS = ['Aged Care', 'Derivatives', 'Margin Lending', 'Securities', 'SMSF'] as const
export const SPECIALIST_HOURS = 2
export const SPECIALIST_PREFIX = 'specialist:'
export const FULL_TIME_HOURS = 40
export const PART_TIME_HOURS = 36
export const APPROVED_SHARE = 0.7
export const READING_CAP = 4
export const FORMAL_EDUCATION_CAP = 30

export const ACTIVITY_TYPES: { value: string; label: string }[] = [
  { value: 'event', label: 'Conference / PD day / workshop' },
  { value: 'webinar', label: 'Webinar' },
  { value: 'online', label: 'Online learning module' },
  { value: 'formal_education', label: 'Formal education (registered provider)' },
  { value: 'reading', label: 'Professional / technical reading' },
  { value: 'other', label: 'Other' },
]

export interface CpdAdviser { provides_tax_advice: boolean; part_time: boolean; specialist_areas: string[] }
export interface CpdPlan { year_start: IsoDate; year_end: IsoDate; target_hours: number | string; area_targets: Record<string, number> }
export interface CpdActivity {
  activity_date: IsoDate
  hours: number | string
  approved: boolean
  activity_type: string
  area_hours: Record<string, number | string>
}

/** The CPD year starting on `start` (12 months, ending the day before the anniversary). */
export function cpdYear(start: IsoDate): { year_start: IsoDate; year_end: IsoDate } {
  const next = addYears(start, 1)
  const d = new Date(next + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() - 1)
  return { year_start: start, year_end: d.toISOString().slice(0, 10) }
}

export interface AreaRequirement { key: string; label: string; required: number; done: number; short: number }

export interface CpdProgress {
  target: number
  counted: number
  approved: number
  approvedRequired: number
  areas: AreaRequirement[]
  specialist: AreaRequirement[]
  /** Hours not counted because of the reading / formal education caps. */
  capped: number
  /** Share of the CPD year elapsed (0–1) and hours expected by now at an even pace. */
  elapsed: number
  expectedByNow: number
  status: 'met' | 'on_track' | 'behind' | 'not_met' | 'not_started'
  shortfalls: string[]
}

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0)
const round2 = (n: number) => Math.round(n * 100) / 100

export function requiredTotal(adviser: CpdAdviser, plan: Pick<CpdPlan, 'target_hours'>): number {
  const policy = adviser.part_time ? PART_TIME_HOURS : FULL_TIME_HOURS
  return Math.max(num(plan.target_hours) || policy, policy)
}

export function cpdProgress(adviser: CpdAdviser, plan: CpdPlan, activities: CpdActivity[], today: IsoDate): CpdProgress {
  const inYear = activities.filter((a) => a.activity_date >= plan.year_start && a.activity_date <= plan.year_end)
  const target = requiredTotal(adviser, plan)

  // Apply the caps in date order: the first hours of a capped kind count.
  let reading = 0
  let formal = 0
  let counted = 0
  let approved = 0
  let capped = 0
  const areaDone: Record<string, number> = {}
  for (const a of [...inYear].sort((x, y) => x.activity_date.localeCompare(y.activity_date))) {
    const hours = num(a.hours)
    let allowed = hours
    if (a.activity_type === 'reading') { allowed = Math.max(0, Math.min(hours, READING_CAP - reading)); reading += allowed }
    if (a.activity_type === 'formal_education') { allowed = Math.max(0, Math.min(hours, FORMAL_EDUCATION_CAP - formal)); formal += allowed }
    capped += hours - allowed
    counted += allowed
    if (a.approved) approved += allowed
    const scale = hours > 0 ? allowed / hours : 0
    for (const [k, v] of Object.entries(a.area_hours ?? {})) areaDone[k] = (areaDone[k] ?? 0) + num(v) * scale
  }

  const areas: AreaRequirement[] = CPD_AREAS
    .filter((a) => a.key !== 'tax' || adviser.provides_tax_advice)
    .map((a) => {
      const required = Math.max(a.min, num(plan.area_targets?.[a.key]))
      const done = round2(areaDone[a.key] ?? 0)
      return { key: a.key, label: a.label, required, done, short: round2(Math.max(0, required - done)) }
    })
  const specialist: AreaRequirement[] = (adviser.specialist_areas ?? []).map((s) => {
    const done = round2(areaDone[SPECIALIST_PREFIX + s] ?? 0)
    return { key: SPECIALIST_PREFIX + s, label: s, required: SPECIALIST_HOURS, done, short: round2(Math.max(0, SPECIALIST_HOURS - done)) }
  })

  const approvedRequired = round2(target * APPROVED_SHARE)
  const shortfalls: string[] = []
  if (counted < target) shortfalls.push(`${round2(target - counted)} hours to reach ${target}`)
  for (const a of [...areas, ...specialist]) if (a.short > 0) shortfalls.push(`${a.short} h ${a.label}`)
  if (approved < approvedRequired) shortfalls.push(`${round2(approvedRequired - approved)} more licensee-approved hours (70% rule)`)

  const span = Date.parse(plan.year_end) - Date.parse(plan.year_start) + 86400000
  const elapsed = Math.min(1, Math.max(0, (Date.parse(today) - Date.parse(plan.year_start) + 86400000) / span))
  const expectedByNow = round2(target * elapsed)

  let status: CpdProgress['status']
  if (shortfalls.length === 0) status = 'met'
  else if (today > plan.year_end) status = 'not_met'
  else if (today < plan.year_start) status = 'not_started'
  else status = counted >= expectedByNow * 0.8 ? 'on_track' : 'behind'

  return { target, counted: round2(counted), approved: round2(approved), approvedRequired, areas, specialist, capped: round2(capped), elapsed, expectedByNow, status, shortfalls }
}

export const CPD_STATUS_LABEL: Record<CpdProgress['status'], string> = {
  met: 'Requirements met', on_track: 'On track', behind: 'Behind pace', not_met: 'Not met', not_started: 'Not started',
}
export const CPD_STATUS_TONE: Record<CpdProgress['status'], 'brand' | 'blue' | 'warn' | 'bad' | 'grey'> = {
  met: 'brand', on_track: 'blue', behind: 'warn', not_met: 'bad', not_started: 'grey',
}

/** The plan covering today, else the latest one. */
export function currentPlan<T extends CpdPlan>(plans: T[], today: IsoDate): T | null {
  return plans.find((p) => p.year_start <= today && p.year_end >= today)
    ?? [...plans].sort((a, b) => b.year_start.localeCompare(a.year_start))[0] ?? null
}

export const cpdAdviser = (a: { provides_tax_advice?: boolean; part_time?: boolean; specialist_areas?: string[] }): CpdAdviser =>
  ({ provides_tax_advice: a.provides_tax_advice ?? true, part_time: !!a.part_time, specialist_areas: a.specialist_areas ?? [] })

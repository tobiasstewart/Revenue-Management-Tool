// Licensee (AFSL holder) details and the checks on them. PURE.
import { addDays, addYears, type IsoDate } from './periods'

export interface LicenseeDetails {
  licensee_name: string | null; abn: string | null; afsl_number: string | null; afca_member_number: string | null
  address: string | null; phone: string | null; email: string | null; website: string | null
  pi_insurer: string | null; pi_policy_number: string | null; pi_period_from: IsoDate | null; pi_period_to: IsoDate | null
  pi_limit_cents: number | null; pi_excess_cents: number | null; pi_retro_date: IsoDate | null
}

export type Tone = 'bad' | 'warn' | 'info'
export interface Alert { tone: Tone; text: string }

/** PI cover: must be current all the time (RG 126) — warn 45 days out. */
export function piAlert(d: Pick<LicenseeDetails, 'pi_period_to' | 'pi_insurer'>, today: IsoDate): Alert | null {
  if (!d.pi_period_to) return { tone: 'warn', text: 'PI insurance details not recorded' }
  if (d.pi_period_to < today) return { tone: 'bad', text: `PI insurance expired ${d.pi_period_to}` }
  if (d.pi_period_to <= addDays(today, 45)) return { tone: 'warn', text: `PI insurance renews ${d.pi_period_to}` }
  return null
}

/** Adviser profiles (and the FSG they sit in) are reviewed at least yearly. */
export const PROFILE_REVIEW_YEARS = 1
export function profileAlert(reviewed: IsoDate | null | undefined, today: IsoDate): Alert | null {
  if (!reviewed) return { tone: 'warn', text: 'Profile never reviewed' }
  const due = addYears(reviewed, PROFILE_REVIEW_YEARS)
  if (due < today) return { tone: 'bad', text: `Profile review overdue (due ${due})` }
  if (due <= addDays(today, 30)) return { tone: 'warn', text: `Profile review due ${due}` }
  return null
}

export const AUTHORISATIONS = [
  'Superannuation', 'SMSF', 'Managed investments', 'Securities', 'Derivatives', 'Retirement savings accounts',
  'Government debentures, stocks or bonds', 'Deposit and payment products', 'Life risk insurance', 'Life investment products',
  'Investor-directed portfolio services', 'Margin lending', 'Aged care', 'Tax (financial) advice', 'Estate planning', 'Centrelink / DVA',
] as const

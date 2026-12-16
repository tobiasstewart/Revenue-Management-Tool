// The compliance calendar: one-off and recurring obligations. PURE.
import { addDays, type IsoDate } from './periods'
import { FREQUENCY_MONTHS } from './forms'

export type Recurrence = 'none' | 'monthly' | 'quarterly' | 'half_yearly' | 'annual'
export const RECURRENCE_LABEL: Record<Recurrence, string> = {
  none: 'Once', monthly: 'Monthly', quarterly: 'Quarterly', half_yearly: 'Every 6 months', annual: 'Annually',
}

export interface Task {
  id: string; section: string | null; title: string; details: string | null; due_date: IsoDate
  recurrence: Recurrence; assigned_to: string | null; link: string | null
  completed_at: string | null; completion_note: string | null
}

/** The due date after `due` for a recurring task (31st → month end). */
export function nextOccurrence(due: IsoDate, recurrence: Recurrence): IsoDate | null {
  const months = FREQUENCY_MONTHS[recurrence]
  if (!months) return null
  const y = Number(due.slice(0, 4))
  const m = Number(due.slice(5, 7)) - 1 + months
  const d = Number(due.slice(8, 10))
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
  return new Date(Date.UTC(y, m, Math.min(d, last))).toISOString().slice(0, 10)
}

export type TaskState = 'done' | 'overdue' | 'due_soon' | 'upcoming'
export function taskState(t: Pick<Task, 'completed_at' | 'due_date'>, today: IsoDate, soonDays = 14): TaskState {
  if (t.completed_at) return 'done'
  if (t.due_date < today) return 'overdue'
  return t.due_date <= addDays(today, soonDays) ? 'due_soon' : 'upcoming'
}

/** Safe in-app link: a path on this site only. */
export const isInAppLink = (s: string) => /^\/[^/\\]/.test(s)

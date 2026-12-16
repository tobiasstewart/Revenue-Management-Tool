import { describe, expect, it } from 'vitest'
import { cpdProgress, cpdYear, type CpdActivity } from '../cpd'

const adviser = { provides_tax_advice: true, part_time: false, specialist_areas: ['SMSF'] }
const plan = { ...cpdYear('2026-03-01'), target_hours: 40, area_targets: {} }
const act = (date: string, hours: number, area_hours: Record<string, number>, extra: Partial<CpdActivity> = {}): CpdActivity =>
  ({ activity_date: date, hours, approved: true, activity_type: 'event', area_hours, ...extra })

describe('cpd', () => {
  it('a CPD year ends the day before its anniversary', () => {
    expect(cpdYear('2026-03-01')).toEqual({ year_start: '2026-03-01', year_end: '2027-02-28' })
  })

  it('reports area shortfalls, specialist hours and the 70% approved rule', () => {
    const p = cpdProgress(adviser, plan, [
      act('2026-05-12', 5.75, { client_care: 1.5, general: 1.5, ethics: 1, tax: 1, technical: 0.75 }),
      act('2026-08-01', 10, { regulatory: 6, ethics: 4, 'specialist:SMSF': 2 }, { approved: false }),
      act('2025-12-01', 8, { technical: 8 }), // before the CPD year
    ], '2026-09-01')
    expect(p.counted).toBe(15.75)
    expect(p.approved).toBe(5.75)
    expect(p.areas.find((a) => a.key === 'ethics')).toMatchObject({ required: 9, done: 5, short: 4 })
    expect(p.areas.find((a) => a.key === 'regulatory')?.short).toBe(0)
    expect(p.specialist[0]).toMatchObject({ label: 'SMSF', short: 0 })
    expect(p.approvedRequired).toBe(28)
    expect(p.status).toBe('behind') // 15.75 h at the half-way point (20 h expected)
    expect(p.shortfalls[0]).toBe('24.25 hours to reach 40')
  })

  it('caps professional reading at 4 hours a year', () => {
    const p = cpdProgress(adviser, plan, [
      act('2026-04-01', 3, { technical: 3 }, { activity_type: 'reading' }),
      act('2026-05-01', 3, { technical: 3 }, { activity_type: 'reading' }),
    ], '2026-06-01')
    expect(p.counted).toBe(4)
    expect(p.capped).toBe(2)
    expect(p.areas.find((a) => a.key === 'technical')?.done).toBe(4)
  })

  it('drops the tax minimum for advisers who give no tax advice; part-timers need 36', () => {
    const p = cpdProgress({ provides_tax_advice: false, part_time: true, specialist_areas: [] }, { ...plan, target_hours: 0 }, [], '2027-03-05')
    expect(p.areas.some((a) => a.key === 'tax')).toBe(false)
    expect(p.target).toBe(36)
    expect(p.status).toBe('not_met')
  })
})

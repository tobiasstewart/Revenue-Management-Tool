import { describe, expect, it } from 'vitest'
import { isInAppLink, nextOccurrence, taskState } from '../calendar'

describe('compliance calendar', () => {
  it('rolls recurring tasks forward', () => {
    expect(nextOccurrence('2026-08-31', 'quarterly')).toBe('2026-11-30')
    expect(nextOccurrence('2026-09-30', 'annual')).toBe('2027-09-30')
    expect(nextOccurrence('2026-01-31', 'monthly')).toBe('2026-02-28')
    expect(nextOccurrence('2026-01-31', 'none')).toBeNull()
  })
  it('classifies tasks', () => {
    expect(taskState({ completed_at: null, due_date: '2026-12-01' }, '2026-12-15')).toBe('overdue')
    expect(taskState({ completed_at: null, due_date: '2026-12-20' }, '2026-12-15')).toBe('due_soon')
    expect(taskState({ completed_at: null, due_date: '2027-02-20' }, '2026-12-15')).toBe('upcoming')
    expect(taskState({ completed_at: '2026-12-01T00:00:00Z', due_date: '2026-12-01' }, '2026-12-15')).toBe('done')
  })
  it('only allows in-app links', () => {
    expect(isInAppLink('/registers/complaints')).toBe(true)
    expect(isInAppLink('//evil.example')).toBe(false)
    expect(isInAppLink('https://x.y')).toBe(false)
  })
})

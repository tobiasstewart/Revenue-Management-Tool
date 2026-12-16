import { describe, expect, it } from 'vitest'
import { nextReview, reviewState, titleFromFileName } from '../documents'

describe('documents', () => {
  it('reads title and version from Word file names', () => {
    expect(titleFromFileName('Compliance-Manual-v2.4.docx')).toEqual({ title: 'Compliance Manual', version: '2.4' })
    expect(titleFromFileName('Onboarding-Procedures_V1.3_WL.docx')).toEqual({ title: 'Onboarding Procedures', version: '1.3' })
    expect(titleFromFileName('Cyber Incident Response Plan v1.2_WL (1).docx')).toEqual({ title: 'Cyber Incident Response Plan', version: '1.2' })
    expect(titleFromFileName('Pay A DAP V 2.0.docx')).toEqual({ title: 'Pay A DAP', version: '2.0' })
    expect(titleFromFileName('Diversification.docx')).toEqual({ title: 'Diversification', version: null })
    expect(titleFromFileName('breach-reporting-procedures-v10.docx')).toEqual({ title: 'breach reporting procedures', version: '10' })
  })
  it('works out review dates', () => {
    expect(nextReview('2026-10-13', 12)).toBe('2027-10-13')
    expect(nextReview('2026-01-31', 1)).toBe('2026-02-28')
    expect(reviewState({ next_review_date: '2026-12-01', status: 'current' }, '2026-12-15')).toBe('overdue')
    expect(reviewState({ next_review_date: '2027-01-05', status: 'current' }, '2026-12-15')).toBe('due_soon')
    expect(reviewState({ next_review_date: '2027-06-05', status: 'current' }, '2026-12-15')).toBe('ok')
    expect(reviewState({ next_review_date: null, status: 'current' }, '2026-12-15')).toBe('none')
  })
})

import { piAlert, profileAlert } from '../licensee'
describe('licensee checks', () => {
  it('flags PI cover running out', () => {
    expect(piAlert({ pi_period_to: '2026-12-31', pi_insurer: 'X' }, '2026-12-15')?.tone).toBe('warn')
    expect(piAlert({ pi_period_to: '2026-12-01', pi_insurer: 'X' }, '2026-12-15')?.tone).toBe('bad')
    expect(piAlert({ pi_period_to: '2027-12-31', pi_insurer: 'X' }, '2026-12-15')).toBeNull()
    expect(piAlert({ pi_period_to: null, pi_insurer: null }, '2026-12-15')?.tone).toBe('warn')
  })
  it('flags adviser profiles due for review', () => {
    expect(profileAlert('2025-12-01', '2026-12-15')?.tone).toBe('bad')
    expect(profileAlert('2026-01-05', '2026-12-15')?.tone).toBe('warn')
    expect(profileAlert('2026-06-01', '2026-12-15')).toBeNull()
  })
})

import { describe, expect, it } from 'vitest'
import { formProgress, formToText, nextDue, parseFormText } from '../forms'

const TEXT = `> For the period under review
# Adequate resources
> Monitoring and supervision
- Target number of audits conducted *
? Compare with the audit plan
- Staffing level [choice: Low / Adequate / High]
- Comments [longtext]
# Sign-off
- Reviewed by [text]
@ Responsible Manager · annually`

describe('form text format', () => {
  it('parses sections, items, types, help and responsibility', () => {
    const { definition, errors } = parseFormText(TEXT, 'assessment')
    expect(errors).toEqual([])
    expect(definition.intro).toBe('For the period under review')
    expect(definition.sections.map((s) => s.title)).toEqual(['Adequate resources', 'Sign-off'])
    const [a, b, c] = definition.sections[0].fields
    expect(a).toMatchObject({ id: 'target-number-of-audits-conducted', type: 'yesno', required: true, help: 'Compare with the audit plan' })
    expect(b).toMatchObject({ type: 'choice', options: ['Low', 'Adequate', 'High'] })
    expect(c.type).toBe('longtext')
    expect(definition.sections[1].fields[0]).toMatchObject({ responsible: 'Responsible Manager', timeframe: 'annually' })
  })

  it('round-trips through text', () => {
    const { definition } = parseFormText(TEXT, 'assessment')
    expect(parseFormText(formToText(definition, 'assessment'), 'assessment').definition).toEqual(definition)
  })

  it('reports bad lines and de-duplicates ids', () => {
    const { definition, errors } = parseFormText('# S\n- Same\n- Same\nstray\n- Pick [choice:]', 'checklist')
    expect(definition.sections[0].fields.map((f) => f.id)).toEqual(['same', 'same-2', 'pick'])
    expect(errors).toEqual(['Line 4: start with #, >, -, ? or @', 'Line 5: a choice needs options, e.g. [choice: Yes / No]'])
  })

  it('tracks progress, missing required items and "No" answers', () => {
    const { definition } = parseFormText(TEXT, 'assessment')
    const p = formProgress(definition, { 'staffing-level': { value: 'Low' }, 'target-number-of-audits-conducted': { value: 'no' } })
    expect(p).toMatchObject({ answered: 2, total: 4 })
    expect(p.requiredMissing).toEqual([])
    expect(p.exceptions.map((f) => f.id)).toEqual(['target-number-of-audits-conducted'])
  })

  it('works out when a recurring form is next due', () => {
    expect(nextDue('annual', '2026-03-31', '2026-12-15')).toBe('2027-03-31')
    expect(nextDue('quarterly', null, '2026-12-15')).toBe('2026-12-15')
    expect(nextDue('per_event', '2026-03-31', '2026-12-15')).toBeNull()
  })
})

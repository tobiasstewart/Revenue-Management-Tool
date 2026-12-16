// Checklists and assessments: a firm's Word checklists (audit checklist,
// onboarding, marketing approval, resourcing/PI adequacy assessments…) stored
// as a FormDefinition in form_templates and filled in as form_runs. PURE.

export type FieldType = 'check' | 'yesno' | 'yesno_na' | 'text' | 'longtext' | 'date' | 'number' | 'money' | 'choice'

export interface FormField {
  id: string
  label: string
  type: FieldType
  help?: string
  options?: string[]
  required?: boolean
  /** Who does it / when, shown next to the item (procedures). */
  responsible?: string
  timeframe?: string
  /** Ask for supporting notes/evidence beside the answer. */
  evidence?: boolean
}

export interface FormSection { id: string; title: string; intro?: string; fields: FormField[] }
export interface FormDefinition { intro?: string; sections: FormSection[] }

export interface FieldAnswer { value?: string | number | boolean | null; note?: string; by?: string; at?: string }
export type Answers = Record<string, FieldAnswer>

const blank = (v: FieldAnswer['value']) => v === undefined || v === null || v === '' || v === false

export function isAnswered(field: FormField, a: FieldAnswer | undefined): boolean {
  if (!a) return false
  return !blank(a.value)
}

/** A "No" on a yes/no question is a finding worth surfacing. */
export function isException(field: FormField, a: FieldAnswer | undefined): boolean {
  return (field.type === 'yesno' || field.type === 'yesno_na') && a?.value === 'no'
}

export interface FormProgress { answered: number; total: number; requiredMissing: FormField[]; exceptions: FormField[] }

export function formProgress(def: FormDefinition, answers: Answers): FormProgress {
  let answered = 0
  let total = 0
  const requiredMissing: FormField[] = []
  const exceptions: FormField[] = []
  for (const s of def.sections) {
    for (const f of s.fields) {
      total++
      const a = answers[f.id]
      if (isAnswered(f, a)) answered++
      else if (f.required) requiredMissing.push(f)
      if (isException(f, a)) exceptions.push(f)
    }
  }
  return { answered, total, requiredMissing, exceptions }
}

/** Problems with a definition (duplicate ids, choice without options) — checked before saving a template. */
export function validateDefinition(def: unknown): string[] {
  const errors: string[] = []
  const d = def as FormDefinition
  if (!d || !Array.isArray(d.sections)) return ['A form needs a list of sections']
  const seen = new Set<string>()
  for (const s of d.sections) {
    if (!s.title) errors.push('Every section needs a title')
    if (!Array.isArray(s.fields)) { errors.push(`Section "${s.title}" has no fields`); continue }
    for (const f of s.fields) {
      if (!f.id) errors.push(`An item in "${s.title}" has no id`)
      else if (seen.has(f.id)) errors.push(`Duplicate item id "${f.id}"`)
      seen.add(f.id)
      if (f.type === 'choice' && !(f.options && f.options.length)) errors.push(`"${f.label}" is a choice with no options`)
    }
  }
  return errors
}

export const FREQUENCY_LABEL: Record<string, string> = {
  per_event: 'As needed', monthly: 'Monthly', quarterly: 'Quarterly', half_yearly: 'Every 6 months', annual: 'Annually',
}
export const FREQUENCY_MONTHS: Record<string, number | null> = {
  per_event: null, none: null, monthly: 1, quarterly: 3, half_yearly: 6, annual: 12,
}

// ── Plain-text template format (what admins edit) ───────────
//
//   > Intro for the whole form (before the first section)
//   # Section title
//   > Section intro
//   - Item label                      (default type: check for checklists, yesno for assessments)
//   - Item label * [yesno_na]         * = required; [type] from FieldType
//   - Pick one [choice: Low / Medium / High]
//   ? Help text for the item above
//   @ Responsible person · timeframe   (procedures)

const TYPES: FieldType[] = ['check', 'yesno', 'yesno_na', 'text', 'longtext', 'date', 'number', 'money', 'choice']

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'item'
}

export function parseFormText(text: string, kind: 'checklist' | 'assessment'): { definition: FormDefinition; errors: string[] } {
  const def: FormDefinition = { sections: [] }
  const errors: string[] = []
  const ids = new Set<string>()
  let section: FormSection | null = null
  let last: FormField | null = null
  const lines = text.split(/\r?\n/)
  lines.forEach((raw, i) => {
    const line = raw.trim()
    if (!line) return
    const n = i + 1
    if (line.startsWith('#')) {
      section = { id: `s${def.sections.length + 1}`, title: line.replace(/^#+\s*/, ''), fields: [] }
      def.sections.push(section)
      last = null
    } else if (line.startsWith('>')) {
      const t = line.slice(1).trim()
      if (section) section.intro = section.intro ? `${section.intro}\n${t}` : t
      else def.intro = def.intro ? `${def.intro}\n${t}` : t
    } else if (line.startsWith('-')) {
      if (!section) { section = { id: 's1', title: 'Items', fields: [] }; def.sections.push(section) }
      let label = line.slice(1).trim()
      let type: FieldType = kind === 'checklist' ? 'check' : 'yesno'
      let options: string[] | undefined
      const m = /\[([^\]]+)\]\s*$/.exec(label)
      if (m) {
        const spec = m[1].trim()
        const colon = spec.indexOf(':')
        const t = colon < 0 ? spec : spec.slice(0, colon)
        const rest = colon < 0 ? undefined : spec.slice(colon + 1)
        const tt = t.trim().toLowerCase().replace('/', '_').replace(' ', '_') as FieldType
        if (TYPES.includes(tt)) {
          type = tt
          if (tt === 'choice') options = (rest ?? '').split('/').map((o) => o.trim()).filter(Boolean)
          label = label.slice(0, m.index).trim()
        }
      }
      const required = label.endsWith('*')
      if (required) label = label.slice(0, -1).trim()
      if (!label) { errors.push(`Line ${n}: an item needs a label`); return }
      if (type === 'choice' && !options?.length) errors.push(`Line ${n}: a choice needs options, e.g. [choice: Yes / No]`)
      let id = slug(label)
      for (let k = 2; ids.has(id); k++) id = `${slug(label)}-${k}`
      ids.add(id)
      last = { id, label, type, ...(options ? { options } : {}), ...(required ? { required: true } : {}) }
      section.fields.push(last)
    } else if (line.startsWith('?')) {
      if (last) last.help = (last.help ? last.help + ' ' : '') + line.slice(1).trim()
      else errors.push(`Line ${n}: help text (?) must follow an item`)
    } else if (line.startsWith('@')) {
      if (!last) { errors.push(`Line ${n}: @ must follow an item`); return }
      const [who, when] = line.slice(1).split('·').map((s) => s.trim())
      if (who) last.responsible = who
      if (when) last.timeframe = when
    } else {
      errors.push(`Line ${n}: start with #, >, -, ? or @`)
    }
  })
  if (!def.sections.some((s) => s.fields.length)) errors.push('The form has no items')
  return { definition: def, errors }
}

export function formToText(def: FormDefinition, kind: 'checklist' | 'assessment'): string {
  const out: string[] = []
  const dflt: FieldType = kind === 'checklist' ? 'check' : 'yesno'
  if (def.intro) for (const l of def.intro.split('\n')) out.push(`> ${l}`)
  for (const s of def.sections) {
    if (out.length) out.push('')
    out.push(`# ${s.title}`)
    if (s.intro) for (const l of s.intro.split('\n')) out.push(`> ${l}`)
    for (const f of s.fields) {
      const type = f.type === dflt ? '' : f.type === 'choice' ? ` [choice: ${(f.options ?? []).join(' / ')}]` : ` [${f.type}]`
      out.push(`- ${f.label}${f.required ? ' *' : ''}${type}`)
      if (f.help) out.push(`? ${f.help}`)
      if (f.responsible || f.timeframe) out.push(`@ ${f.responsible ?? ''}${f.timeframe ? ` · ${f.timeframe}` : ''}`)
    }
  }
  return out.join('\n')
}

/** When the next run of a recurring template is due (null for per-event templates). */
export function nextDue(frequency: string, lastCompleted: string | null, today: string): string | null {
  const months = FREQUENCY_MONTHS[frequency]
  if (!months) return null
  if (!lastCompleted) return today
  const y = Number(lastCompleted.slice(0, 4))
  const m = Number(lastCompleted.slice(5, 7)) - 1 + months
  const d = Number(lastCompleted.slice(8, 10))
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
  return new Date(Date.UTC(y, m, Math.min(d, last))).toISOString().slice(0, 10)
}

// Word (.docx) → simple, safe HTML for the in-app document library.
//
// Keeps what matters in policies, procedures and strategy text: headings,
// paragraphs, bold/italic/underline, highlighted text (advisers' guidance notes
// are usually highlighted), bullet/numbered lists and tables. Everything else
// (fonts, colours, images, headers/footers, fields) is dropped. Text is always
// escaped, so the output only ever contains the tags emitted here.
import JSZip from 'jszip'
import { SaxesParser, type SaxesTagPlain } from 'saxes'

export interface DocxResult { html: string; title: string | null; words: number }

type Attrs = Record<string, string>
interface XNode { name: string; attrs: Attrs; children: (XNode | string)[] }

function parseXml(xml: string): XNode {
  const parser = new SaxesParser({ xmlns: false })
  const root: XNode = { name: '#root', attrs: {}, children: [] }
  const stack: XNode[] = [root]
  parser.on('opentag', (t: SaxesTagPlain) => {
    const node: XNode = { name: t.name, attrs: t.attributes as Attrs, children: [] }
    stack[stack.length - 1].children.push(node)
    if (!t.isSelfClosing) stack.push(node)
  })
  parser.on('closetag', (t: SaxesTagPlain) => { if (!t.isSelfClosing) stack.pop() })
  parser.on('text', (text: string) => { stack[stack.length - 1].children.push(text) })
  parser.write(xml).close()
  return root
}

const kids = (n: XNode, name?: string) =>
  n.children.filter((c): c is XNode => typeof c !== 'string' && (!name || c.name === name))
const kid = (n: XNode | undefined, name: string) => (n ? kids(n, name)[0] : undefined)
const val = (n: XNode | undefined) => n?.attrs['w:val']
const textOf = (n: XNode): string => n.children.map((c) => (typeof c === 'string' ? c : textOf(c))).join('')
/** Only the document's own text (w:t), not drawing anchors or field codes. */
const wText = (n: XNode): string => kids(n).map((c) => (c.name === 'w:t' ? textOf(c) : c.name === 'w:tab' ? ' ' : wText(c))).join('')

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** styleId → heading level (1–3) from styles.xml ("heading 1", "Title", custom styles based on headings). */
function headingStyles(stylesXml: string | null): Map<string, number> {
  const out = new Map<string, number>()
  if (!stylesXml) return out
  const root = parseXml(stylesXml)
  const styles = kids(kid(root, 'w:styles') ?? root, 'w:style')
  const byId = new Map<string, { name: string; basedOn?: string }>()
  for (const s of styles) {
    const id = s.attrs['w:styleId']
    if (id) byId.set(id, { name: (val(kid(s, 'w:name')) ?? '').toLowerCase(), basedOn: val(kid(s, 'w:basedOn')) })
  }
  const levelOf = (id: string, depth = 0): number | null => {
    const s = byId.get(id)
    if (!s || depth > 5) return null
    if (s.name === 'title') return 1
    const m = /^heading\s*([1-9])$/.exec(s.name)
    if (m) return Math.min(3, Number(m[1]))
    return s.basedOn ? levelOf(s.basedOn, depth + 1) : null
  }
  for (const id of byId.keys()) {
    const l = levelOf(id)
    if (l) out.set(id, l)
  }
  return out
}

/** numId → per-level list type, from numbering.xml. */
function numberingFormats(numberingXml: string | null): Map<string, Map<string, 'ul' | 'ol'>> {
  const out = new Map<string, Map<string, 'ul' | 'ol'>>()
  if (!numberingXml) return out
  const root = kid(parseXml(numberingXml), 'w:numbering')
  if (!root) return out
  const abstract = new Map<string, Map<string, 'ul' | 'ol'>>()
  for (const a of kids(root, 'w:abstractNum')) {
    const levels = new Map<string, 'ul' | 'ol'>()
    for (const l of kids(a, 'w:lvl')) levels.set(l.attrs['w:ilvl'] ?? '0', val(kid(l, 'w:numFmt')) === 'bullet' ? 'ul' : 'ol')
    abstract.set(a.attrs['w:abstractNumId'], levels)
  }
  for (const n of kids(root, 'w:num')) {
    const levels = abstract.get(val(kid(n, 'w:abstractNumId')) ?? '')
    if (levels) out.set(n.attrs['w:numId'], levels)
  }
  return out
}

/** Red text: strategy-text templates colour adviser guidance red (FF0000). */
export function isRed(hex: string | undefined): boolean {
  if (!hex || !/^[0-9a-f]{6}$/i.test(hex)) return false
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16))
  return r >= 0xb0 && g < 0x60 && b < 0x60
}

const on = (n: XNode | undefined) => !!n && !['0', 'false', 'none'].includes(val(n) ?? 'true')

function runsHtml(p: XNode): string {
  let html = ''
  const walk = (n: XNode) => {
    for (const c of kids(n)) {
      if (c.name === 'w:r') {
        const pr = kid(c, 'w:rPr')
        let text = ''
        for (const t of kids(c)) {
          if (t.name === 'w:t') text += escapeHtml(textOf(t))
          else if (t.name === 'w:tab') text += ' '
          else if (t.name === 'w:br' || t.name === 'w:cr') text += '<br>'
        }
        if (!text) continue
        if (on(kid(pr, 'w:b'))) text = `<strong>${text}</strong>`
        if (on(kid(pr, 'w:i'))) text = `<em>${text}</em>`
        if (on(kid(pr, 'w:u'))) text = `<u>${text}</u>`
        const hl = val(kid(pr, 'w:highlight'))
        const shd = kid(pr, 'w:shd')?.attrs['w:fill']
        if ((hl && hl !== 'none') || (shd && !/^(auto|FFFFFF)$/i.test(shd)) || isRed(val(kid(pr, 'w:color')))) text = `<mark>${text}</mark>`
        html += text
      } else if (['w:hyperlink', 'w:ins', 'w:smartTag', 'w:sdt', 'w:sdtContent', 'w:fldSimple'].includes(c.name)) {
        walk(c)
      }
    }
  }
  walk(p)
  // Merge adjacent identical inline tags produced run-by-run.
  return html.replace(/<\/(strong|em|u|mark)><\1>/g, '')
}

export function docxXmlToHtml(documentXml: string, stylesXml: string | null = null, numberingXml: string | null = null): DocxResult {
  const headings = headingStyles(stylesXml)
  const lists = numberingFormats(numberingXml)
  const body = kid(kid(parseXml(documentXml), 'w:document'), 'w:body')
  if (!body) return { html: '', title: null, words: 0 }

  const out: string[] = []
  let title: string | null = null
  let words = 0
  // Open list stack: [type, level]
  const openLists: { type: 'ul' | 'ol'; level: number }[] = []
  const closeListsTo = (level: number) => {
    while (openLists.length && openLists[openLists.length - 1].level > level) out.push(`</li></${openLists.pop()!.type}>`)
  }

  const paragraph = (p: XNode, inTable: boolean): string | null => {
    const pr = kid(p, 'w:pPr')
    const content = runsHtml(p).trim()
    const plain = wText(p).trim()
    const styleId = val(kid(pr, 'w:pStyle')) ?? ''
    // Tables of contents are regenerated by the app's own headings.
    if (/^toc/i.test(styleId)) return null
    words += plain ? plain.split(/\s+/).length : 0
    const level = headings.get(styleId) ?? (/^heading([1-9])$/i.exec(styleId) ? Math.min(3, Number(styleId.slice(7))) : null)
    if (!content) return null
    if (level && !inTable) {
      if (!title && plain) title = plain
      return `<h${level + 1}>${content.replace(/<\/?strong>/g, '')}</h${level + 1}>`
    }
    return `<p>${content}</p>`
  }

  const cellHtml = (tc: XNode): string =>
    kids(tc).map((c) => (c.name === 'w:p' ? paragraph(c, true) : c.name === 'w:tbl' ? table(c) : null)).filter(Boolean).join('')

  const table = (tbl: XNode): string => {
    const rows = kids(tbl, 'w:tr').map((tr) => {
      const cells = kids(tr, 'w:tc').map((tc) => {
        const span = Number(val(kid(kid(tc, 'w:tcPr'), 'w:gridSpan')) ?? '1')
        return `<td${span > 1 ? ` colspan="${span}"` : ''}>${cellHtml(tc)}</td>`
      })
      return `<tr>${cells.join('')}</tr>`
    })
    return `<table>${rows.join('')}</table>`
  }

  for (const block of kids(body)) {
    if (block.name === 'w:p') {
      const numPr = kid(kid(block, 'w:pPr'), 'w:numPr')
      const numId = val(kid(numPr, 'w:numId'))
      const html = paragraph(block, false)
      if (numPr && numId && numId !== '0' && html && !html.startsWith('<h')) {
        const level = Number(val(kid(numPr, 'w:ilvl')) ?? '0')
        const type = lists.get(numId)?.get(String(level)) ?? 'ul'
        closeListsTo(level)
        const top = openLists[openLists.length - 1]
        if (top && top.level === level) out.push('</li>')
        else out.push(`<${type}>`), openLists.push({ type, level })
        out.push(`<li>${html.slice(3, -4)}`)
        continue
      }
      closeListsTo(-1)
      if (html) out.push(html)
    } else if (block.name === 'w:tbl') {
      closeListsTo(-1)
      out.push(table(block))
    } else if (block.name === 'w:sdt') {
      closeListsTo(-1)
      for (const p of kids(kid(block, 'w:sdtContent') ?? block, 'w:p')) {
        const html = paragraph(p, false)
        if (html) out.push(html)
      }
    }
  }
  closeListsTo(-1)
  return { html: out.join('\n'), title, words }
}

export async function docxToHtml(data: ArrayBuffer | Uint8Array): Promise<DocxResult> {
  const zip = await JSZip.loadAsync(data)
  const doc = await zip.file('word/document.xml')?.async('string')
  if (!doc) throw new Error('Not a Word document (.docx)')
  const styles = (await zip.file('word/styles.xml')?.async('string')) ?? null
  const numbering = (await zip.file('word/numbering.xml')?.async('string')) ?? null
  return docxXmlToHtml(doc, styles, numbering)
}

// ── Rendering stored HTML safely ───────────────────────────────────────────

const ALLOWED = new Set(['h2', 'h3', 'h4', 'p', 'br', 'strong', 'b', 'em', 'i', 'u', 'mark', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'blockquote', 'hr'])

/**
 * Strip every tag outside the library's small vocabulary and every attribute
 * except colspan/rowspan. Stored HTML can be edited by any firm member, so it
 * is sanitised again whenever it is shown.
 */
export function sanitizeHtml(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|iframe|object|embed|svg|math)[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<\/?([a-zA-Z0-9]+)([^>]*)>/g, (tag, name: string, rest: string) => {
      const n = name.toLowerCase()
      if (!ALLOWED.has(n)) return ''
      if (tag.startsWith('</')) return `</${n}>`
      const spans = [...rest.matchAll(/\b(colspan|rowspan)\s*=\s*"?(\d{1,2})"?/gi)].map((m) => ` ${m[1].toLowerCase()}="${m[2]}"`)
      return `<${n}${spans.join('')}>`
    })
}

/** Client-facing text only: drops highlighted/red adviser guidance. */
export function stripGuidance(html: string): string {
  return html.replace(/<mark>[\s\S]*?<\/mark>/g, '').replace(/<(p|li)>\s*<\/\1>/g, '')
}

/** Plain text (for search and word counts). */
export function htmlToText(html: string): string {
  return html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|h[2-4]|li|tr)>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n').trim()
}

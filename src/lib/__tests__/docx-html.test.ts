import { describe, expect, it } from 'vitest'
import { docxXmlToHtml, htmlToText, isRed, sanitizeHtml, stripGuidance } from '../docx-html'

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
const doc = (body: string) => `<?xml version="1.0"?><w:document ${W}><w:body>${body}</w:body></w:document>`
const p = (text: string, pPr = '', rPr = '') => `<w:p><w:pPr>${pPr}</w:pPr><w:r><w:rPr>${rPr}</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`

const STYLES = `<w:styles ${W}>
  <w:style w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>
  <w:style w:styleId="MyHeading"><w:name w:val="Policy heading"/><w:basedOn w:val="Heading1"/></w:style>
  <w:style w:styleId="TOC1"><w:name w:val="toc 1"/></w:style>
</w:styles>`
const NUMBERING = `<w:numbering ${W}>
  <w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum>
  <w:num w:numId="5"><w:abstractNumId w:val="0"/></w:num>
</w:numbering>`
const li = (text: string, level: number) => p(text, `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="5"/></w:numPr>`)

describe('docxXmlToHtml', () => {
  it('maps headings (incl. styles based on headings), drops the TOC and takes the title', () => {
    const r = docxXmlToHtml(doc(p('Contents 1', '<w:pStyle w:val="TOC1"/>') + p('Breach Policy', '<w:pStyle w:val="MyHeading"/>') + p('Body')), STYLES)
    expect(r.html).toBe('<h2>Breach Policy</h2>\n<p>Body</p>')
    expect(r.title).toBe('Breach Policy')
    expect(r.words).toBe(3)
  })

  it('keeps bold, italic and highlight, and escapes text', () => {
    const r = docxXmlToHtml(doc(p('A &amp; &lt;b&gt;', '', '<w:b/><w:highlight w:val="yellow"/>') + p('x', '', '<w:b w:val="0"/><w:i/>')))
    expect(r.html).toBe('<p><mark><strong>A &amp; &lt;b&gt;</strong></mark></p>\n<p><em>x</em></p>')
  })

  it('builds nested bullet/numbered lists', () => {
    const r = docxXmlToHtml(doc(li('one', 0) + li('one.a', 1) + li('two', 0) + p('after')), null, NUMBERING)
    expect(r.html.replace(/\n/g, '')).toBe('<ul><li>one<ol><li>one.a</li></ol></li><li>two</li></ul><p>after</p>')
  })

  it('converts tables with merged cells', () => {
    const cell = (t: string, span = '') => `<w:tc><w:tcPr>${span}</w:tcPr>${p(t)}</w:tc>`
    const r = docxXmlToHtml(doc(`<w:tbl><w:tr>${cell('Head', '<w:gridSpan w:val="2"/>')}</w:tr><w:tr>${cell('a')}${cell('b')}</w:tr></w:tbl>`))
    expect(r.html).toBe('<table><tr><td colspan="2"><p>Head</p></td></tr><tr><td><p>a</p></td><td><p>b</p></td></tr></table>')
  })
})

describe('sanitizeHtml', () => {
  it('keeps the allowed vocabulary and strips everything else', () => {
    expect(sanitizeHtml('<p onclick="x()">Hi <a href="javascript:x">link</a><script>alert(1)</script><td colspan="2" style="x">c</td></p>'))
      .toBe('<p>Hi link<td colspan="2">c</td></p>')
  })
  it('htmlToText flattens to lines', () => {
    expect(htmlToText('<h2>T</h2><p>a &amp; b</p><ul><li>x</li></ul>')).toBe('T\na & b\nx')
  })
})

describe('adviser guidance', () => {
  it('marks red text and strips it for client copy', () => {
    expect(isRed('FF0000')).toBe(true)
    expect(isRed('343433')).toBe(false)
    const r = docxXmlToHtml(doc(p('[If applicable]', '', '<w:color w:val="FF0000"/>') + p('Client text')))
    expect(r.html).toBe('<p><mark>[If applicable]</mark></p>\n<p>Client text</p>')
    expect(stripGuidance(r.html)).toBe('\n<p>Client text</p>')
  })
})

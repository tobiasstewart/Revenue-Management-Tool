'use client'

import { Suspense, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import { ArrowLeft, Bold, CheckCircle2, Copy, Download, Heading2, Heading3, Highlighter, Italic, List, ListOrdered, Pencil, Save, Trash2, X } from 'lucide-react'
import { createClient } from '@/lib/supabase'
import { htmlToText, sanitizeHtml, stripGuidance } from '@/lib/docx-html'
import { DOC_KINDS, SECTION_INFO, nextReview, reviewState, type DocumentRow } from '@/lib/documents'
import { dateLabel, todayIso } from '@/lib/periods'
import { useMe } from '@/lib/use-me'
import { Badge, Button, Card, ErrorBanner, Field, Loading, Notice, PageHeader, inputCls } from '@/components/ui'

interface Ack { user_id: string; version: string; acknowledged_at: string }
interface Version { id: string; version: string | null; title: string; changed_at: string; body_html: string }

export default function DocumentPage() {
  return <Suspense fallback={<Loading />}><DocumentView /></Suspense>
}

function DocumentView() {
  const { id } = useParams<{ id: string }>()
  const search = useSearchParams()
  const router = useRouter()
  const supabase = useMemo(() => createClient(), [])
  const me = useMe()
  const [doc, setDoc] = useState<DocumentRow | null>(null)
  const [acks, setAcks] = useState<Ack[]>([])
  const [people, setPeople] = useState<Map<string, string>>(new Map())
  const [versions, setVersions] = useState<Version[]>([])
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState(search.get('edit') === '1')
  const [hideGuidance, setHideGuidance] = useState(false)
  const [viewing, setViewing] = useState<Version | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    supabase.from('documents').select('*').eq('id', id).maybeSingle().then(({ data, error }) => {
      if (error) return setError(error.message)
      if (!data) return setError('Document not found.')
      setDoc(data as DocumentRow)
    })
    supabase.from('document_acks').select('user_id, version, acknowledged_at').eq('document_id', id).order('acknowledged_at', { ascending: false })
      .then(({ data }) => setAcks(data ?? []))
    supabase.from('document_versions').select('id, version, title, changed_at, body_html').eq('document_id', id).order('changed_at', { ascending: false })
      .then(({ data }) => setVersions(data ?? []))
    supabase.from('users').select('id, full_name, email').then(({ data }) => setPeople(new Map((data ?? []).map((u) => [u.id, u.full_name ?? u.email]))))
  }, [supabase, id, reload])

  if (error) return <ErrorBanner error={error} />
  if (!doc) return <Loading />

  const info = SECTION_INFO[doc.section]
  const currentAcks = acks.filter((a) => a.version === (doc.version ?? ''))
  const iAcked = !!me && currentAcks.some((a) => a.user_id === me.id)
  const rs = reviewState(doc, todayIso())
  const hasGuidance = /<mark>/.test(doc.body_html)

  async function acknowledge() {
    const { error } = await supabase.from('document_acks').insert({ document_id: id, version: doc!.version ?? '' })
    if (error) return setError(error.message)
    setReload((n) => n + 1)
  }

  async function copy(clientOnly: boolean) {
    const html = sanitizeHtml(clientOnly ? stripGuidance(doc!.body_html) : doc!.body_html)
    try {
      await navigator.clipboard.write([new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([htmlToText(html)], { type: 'text/plain' }),
      })])
    } catch {
      await navigator.clipboard.writeText(htmlToText(html))
    }
    setCopied(clientOnly ? 'Client text copied — paste into the SoA/RoA.' : 'Copied.')
    setTimeout(() => setCopied(null), 3000)
  }

  async function download() {
    if (!doc!.storage_path) return
    const { data, error } = await supabase.storage.from('statements').createSignedUrl(doc!.storage_path, 60, { download: doc!.source_file_name ?? true })
    if (error) return setError(error.message)
    window.location.href = data.signedUrl
  }

  async function remove() {
    if (!confirm(`Delete “${doc!.title}” and its history? Archive it instead if it was ever in use.`)) return
    if (doc!.storage_path) await supabase.storage.from('statements').remove([doc!.storage_path])
    const { error } = await supabase.from('documents').delete().eq('id', id)
    if (error) return setError(error.message)
    router.replace(`/library/${doc!.section}`)
  }

  return (
    <div className="max-w-5xl">
      <Link href={`/library/${doc.section}`} className="inline-flex items-center gap-1 text-sm text-accent mb-3"><ArrowLeft size={14} /> {info.library}</Link>
      <PageHeader
        title={doc.title}
        sub={[doc.category, doc.version && `Version ${doc.version}`, DOC_KINDS.find((k) => k.value === doc.kind)?.label].filter(Boolean).join(' · ')}
        actions={!editing && (
          <>
            {hasGuidance && <Button variant="secondary" onClick={() => copy(true)}><Copy size={14} /> Copy client text</Button>}
            <Button variant="secondary" onClick={() => copy(false)}><Copy size={14} /> Copy</Button>
            {doc.storage_path && <Button variant="secondary" onClick={download}><Download size={14} /> Original</Button>}
            {me?.isAdmin && <Button onClick={() => setEditing(true)}><Pencil size={14} /> Edit</Button>}
          </>
        )}
      />
      {copied && <div className="mb-3"><Notice>{copied}</Notice></div>}
      {editing ? (
        <DocumentEditor doc={doc} onCancel={() => setEditing(false)} onSaved={(d) => { setDoc(d); setEditing(false); setReload((n) => n + 1) }} onDelete={remove} />
      ) : (
        <div className="grid lg:grid-cols-[1fr_16rem] gap-4 items-start">
          <Card>
            {viewing && (
              <div className="mb-3"><Notice tone="warn">
                Showing the earlier text{viewing.version ? ` (version ${viewing.version})` : ''}, replaced {dateLabel(viewing.changed_at.slice(0, 10))}.{' '}
                <button className="underline" onClick={() => setViewing(null)}>Back to current</button>
              </Notice></div>
            )}
            {hasGuidance && !viewing && (
              <label className="text-xs text-gray-600 flex items-center gap-1 mb-3">
                <input type="checkbox" checked={hideGuidance} onChange={(e) => setHideGuidance(e.target.checked)} /> Hide adviser guidance (red/highlighted text)
              </label>
            )}
            <div
              className={'doc-body' + (hideGuidance ? ' hide-guidance' : '')}
              dangerouslySetInnerHTML={{ __html: sanitizeHtml((viewing ?? doc).body_html) || '<p><em>No text yet.</em></p>' }}
            />
          </Card>
          <div className="space-y-4">
            <Card title="Details">
              <dl className="text-sm space-y-2">
                <Row label="Status">{doc.status === 'current' ? 'Current' : doc.status === 'draft' ? 'Draft' : 'Archived'}</Row>
                {doc.owner && <Row label="Owner">{doc.owner}</Row>}
                {doc.effective_date && <Row label="Effective">{dateLabel(doc.effective_date)}</Row>}
                <Row label="Next review">
                  {doc.next_review_date ? dateLabel(doc.next_review_date) : '—'}
                  {rs === 'overdue' && <> <Badge tone="bad">Overdue</Badge></>}
                  {rs === 'due_soon' && <> <Badge tone="warn">Due soon</Badge></>}
                </Row>
                {doc.review_months && <Row label="Review cycle">Every {doc.review_months} months</Row>}
                <Row label="Last changed">{dateLabel(doc.updated_at.slice(0, 10))}</Row>
              </dl>
            </Card>
            {doc.requires_ack && (
              <Card title="Read & acknowledge">
                {iAcked
                  ? <p className="text-sm text-brand flex items-center gap-1"><CheckCircle2 size={14} /> You acknowledged this version.</p>
                  : doc.status === 'current' && <Button onClick={acknowledge}><CheckCircle2 size={14} /> I have read and understood it</Button>}
                <ul className="mt-3 text-sm space-y-1">
                  {currentAcks.map((a) => (
                    <li key={a.user_id}>{people.get(a.user_id) ?? 'Someone'} <span className="text-gray-500">· {dateLabel(a.acknowledged_at.slice(0, 10))}</span></li>
                  ))}
                  {currentAcks.length === 0 && <li className="text-gray-500">Nobody yet for this version.</li>}
                </ul>
              </Card>
            )}
            {versions.length > 0 && (
              <Card title="History">
                <ul className="text-sm space-y-1">
                  {versions.map((v) => (
                    <li key={v.id}>
                      <button className="text-accent hover:underline text-left" onClick={() => setViewing(v)}>
                        {v.version ? `v${v.version}` : 'Earlier text'}
                      </button>
                      <span className="text-gray-500"> · replaced {dateLabel(v.changed_at.slice(0, 10))}</span>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><dt className="text-xs uppercase tracking-wide text-gray-500">{label}</dt><dd>{children}</dd></div>
}

const TOOLS: { icon: typeof Bold; label: string; cmd: string; arg?: string }[] = [
  { icon: Heading2, label: 'Heading', cmd: 'formatBlock', arg: 'h2' },
  { icon: Heading3, label: 'Sub-heading', cmd: 'formatBlock', arg: 'h3' },
  { icon: Bold, label: 'Bold', cmd: 'bold' },
  { icon: Italic, label: 'Italic', cmd: 'italic' },
  { icon: List, label: 'Bullets', cmd: 'insertUnorderedList' },
  { icon: ListOrdered, label: 'Numbered', cmd: 'insertOrderedList' },
]

function DocumentEditor({ doc, onCancel, onSaved, onDelete }: {
  doc: DocumentRow
  onCancel: () => void
  onSaved: (d: DocumentRow) => void
  onDelete: () => void
}) {
  const supabase = useMemo(() => createClient(), [])
  const bodyRef = useRef<HTMLDivElement>(null)
  const [meta, setMeta] = useState({
    title: doc.title, category: doc.category ?? '', kind: doc.kind, version: doc.version ?? '', owner: doc.owner ?? '',
    effective_date: doc.effective_date ?? '', review_months: doc.review_months ? String(doc.review_months) : '',
    next_review_date: doc.next_review_date ?? '', requires_ack: doc.requires_ack, status: doc.status,
  })
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => { if (bodyRef.current) bodyRef.current.innerHTML = sanitizeHtml(doc.body_html) }, [doc.body_html])

  const set = <K extends keyof typeof meta>(k: K, v: (typeof meta)[K]) => setMeta((p) => ({ ...p, [k]: v }))

  function exec(cmd: string, arg?: string) {
    document.execCommand(cmd, false, arg)
    bodyRef.current?.focus()
  }
  function markGuidance() {
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed) return
    const range = sel.getRangeAt(0)
    const mark = document.createElement('mark')
    mark.appendChild(range.extractContents())
    range.insertNode(mark)
  }

  async function save() {
    setError(null)
    if (!meta.title.trim()) return setError('A title is required')
    const months = meta.review_months ? Number(meta.review_months) : null
    if (months !== null && (!Number.isInteger(months) || months < 1 || months > 60)) return setError('Review cycle: 1–60 months')
    const body = sanitizeHtml(bodyRef.current?.innerHTML ?? '')
    setSaving(true)
    const { data, error } = await supabase.from('documents').update({
      title: meta.title.trim(),
      category: meta.category.trim() || null,
      kind: meta.kind,
      version: meta.version.trim() || null,
      owner: meta.owner.trim() || null,
      effective_date: meta.effective_date || null,
      review_months: months,
      next_review_date: meta.next_review_date || null,
      requires_ack: meta.requires_ack,
      status: meta.status,
      body_html: body,
    }).eq('id', doc.id).select('*').single()
    setSaving(false)
    if (error) return setError(error.message)
    onSaved(data as DocumentRow)
  }

  const versionChanged = (meta.version.trim() || null) !== doc.version

  return (
    <div className="space-y-4">
      <ErrorBanner error={error} />
      <Card title="Details">
        <div className="grid md:grid-cols-3 gap-4">
          <div className="md:col-span-2"><Field label="Title"><input className={inputCls + ' w-full'} value={meta.title} onChange={(e) => set('title', e.target.value)} /></Field></div>
          <Field label="Category"><input className={inputCls + ' w-full'} value={meta.category} onChange={(e) => set('category', e.target.value)} /></Field>
          <Field label="Type">
            <select className={inputCls + ' w-full'} value={meta.kind} onChange={(e) => set('kind', e.target.value as DocumentRow['kind'])}>
              {DOC_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
            </select>
          </Field>
          <Field label="Version" help={versionChanged && doc.requires_ack ? 'A new version asks everyone to acknowledge again.' : undefined}>
            <input className={inputCls + ' w-full'} value={meta.version} onChange={(e) => set('version', e.target.value)} />
          </Field>
          <Field label="Owner"><input className={inputCls + ' w-full'} value={meta.owner} onChange={(e) => set('owner', e.target.value)} placeholder="e.g. Compliance Officer" /></Field>
          <Field label="Effective date"><input type="date" className={inputCls + ' w-full'} value={meta.effective_date} onChange={(e) => set('effective_date', e.target.value)} /></Field>
          <Field label="Review every (months)">
            <input className={inputCls + ' w-full'} value={meta.review_months} onChange={(e) => {
              const v = e.target.value
              setMeta((p) => ({ ...p, review_months: v, next_review_date: Number(v) > 0 ? nextReview(p.effective_date || todayIso(), Number(v)) : p.next_review_date }))
            }} />
          </Field>
          <Field label="Next review"><input type="date" className={inputCls + ' w-full'} value={meta.next_review_date} onChange={(e) => set('next_review_date', e.target.value)} /></Field>
          <Field label="Status">
            <select className={inputCls + ' w-full'} value={meta.status} onChange={(e) => set('status', e.target.value as DocumentRow['status'])}>
              <option value="draft">Draft</option><option value="current">Current</option><option value="archived">Archived</option>
            </select>
          </Field>
          <label className="flex items-center gap-2 text-sm self-end pb-2"><input type="checkbox" checked={meta.requires_ack} onChange={(e) => set('requires_ack', e.target.checked)} /> Staff must read & acknowledge</label>
        </div>
      </Card>
      <Card title="Text">
        <div className="flex flex-wrap gap-1 mb-2 border-b pb-2">
          {TOOLS.map((t) => (
            <button key={t.label} type="button" title={t.label} onMouseDown={(e) => { e.preventDefault(); exec(t.cmd, t.arg) }}
              className="p-1.5 rounded hover:bg-gray-100"><t.icon size={16} /></button>
          ))}
          <button type="button" title="Mark as adviser guidance" onMouseDown={(e) => { e.preventDefault(); markGuidance() }} className="p-1.5 rounded hover:bg-gray-100 text-red-700">
            <Highlighter size={16} />
          </button>
          <button type="button" title="Plain paragraph" onMouseDown={(e) => { e.preventDefault(); exec('formatBlock', 'p') }} className="px-2 text-sm rounded hover:bg-gray-100">¶</button>
        </div>
        <div ref={bodyRef} contentEditable suppressContentEditableWarning className="doc-body min-h-[50vh] outline-none focus:ring-2 focus:ring-brand/30 rounded p-2" />
      </Card>
      <div className="flex justify-between">
        <Button variant="danger" onClick={onDelete}><Trash2 size={14} /> Delete</Button>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onCancel}><X size={14} /> Cancel</Button>
          <Button onClick={save} disabled={saving}><Save size={14} /> {saving ? 'Saving…' : 'Save'}</Button>
        </div>
      </div>
    </div>
  )
}

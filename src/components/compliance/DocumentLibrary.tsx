'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { FilePlus, FolderUp, Upload } from 'lucide-react'
import { createClient } from '@/lib/supabase'
import { fetchAll } from '@/lib/data'
import { docxToHtml, htmlToText } from '@/lib/docx-html'
import { DOC_LIST_COLUMNS, SECTION_INFO, nextReview, reviewState, titleFromFileName, type DocumentListRow, type SectionKey } from '@/lib/documents'
import { dateLabel, todayIso } from '@/lib/periods'
import { useMe } from '@/lib/use-me'
import { Badge, Button, Card, Empty, ErrorBanner, Loading, Notice, PageHeader, inputCls } from '@/components/ui'

export function DocumentLibrary({ section }: { section: SectionKey }) {
  const info = SECTION_INFO[section]
  const supabase = useMemo(() => createClient(), [])
  const me = useMe()
  const [docs, setDocs] = useState<DocumentListRow[] | null>(null)
  const [texts, setTexts] = useState<Map<string, string> | null>(null)
  const [acked, setAcked] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [category, setCategory] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [importing, setImporting] = useState(false)
  const [reload, setReload] = useState(0)
  const today = todayIso()

  useEffect(() => {
    fetchAll<DocumentListRow>((a, b) => supabase.from('documents').select(DOC_LIST_COLUMNS).eq('section', section)
      .order('category', { nullsFirst: true }).order('title').range(a, b))
      .then(setDocs).catch((e) => setError(e.message))
  }, [supabase, section, reload])

  useEffect(() => {
    if (!me) return
    supabase.from('document_acks').select('document_id, version').eq('user_id', me.id)
      .then(({ data }) => setAcked(new Set((data ?? []).map((a) => `${a.document_id}|${a.version}`))))
  }, [supabase, me, reload])

  // Full text is loaded on the first search only (the strategy library is large).
  useEffect(() => {
    if (!q || texts) return
    fetchAll<{ id: string; body_html: string }>((a, b) => supabase.from('documents').select('id, body_html').eq('section', section).range(a, b))
      .then((rows) => setTexts(new Map(rows.map((r) => [r.id, htmlToText(r.body_html).toLowerCase()]))))
  }, [supabase, section, q, texts])

  const categories = useMemo(() => [...new Set((docs ?? []).map((d) => d.category ?? ''))].sort(), [docs])
  const shown = (docs ?? []).filter((d) => {
    if (!showArchived && d.status === 'archived') return false
    if (category && (d.category ?? '') !== category) return false
    if (q) {
      const needle = q.toLowerCase()
      if (!d.title.toLowerCase().includes(needle) && !(texts?.get(d.id) ?? '').includes(needle)) return false
    }
    return true
  })
  const groups = new Map<string, DocumentListRow[]>()
  for (const d of shown) {
    const k = d.category ?? ''
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k)!.push(d)
  }
  const toAck = (docs ?? []).filter((d) => d.requires_ack && d.status === 'current' && !acked.has(`${d.id}|${d.version ?? ''}`))

  return (
    <div>
      <PageHeader
        title={info.library}
        sub={info.intro}
        actions={me?.isAdmin && (
          <>
            <Button variant="secondary" onClick={() => setImporting((v) => !v)}><Upload size={14} /> Import Word documents</Button>
            <NewDocumentButton section={section} />
          </>
        )}
      />
      <ErrorBanner error={error} />
      {importing && me?.firmId && (
        <DocumentImport section={section} firmId={me.firmId} existing={docs ?? []} onDone={() => { setReload((n) => n + 1); setTexts(null) }} />
      )}
      {toAck.length > 0 && (
        <div className="mb-4"><Notice tone="warn">{toAck.length} document{toAck.length === 1 ? '' : 's'} for you to read and acknowledge: {toAck.map((d) => d.title).join(', ')}.</Notice></div>
      )}
      {!docs ? <Loading /> : (
        <Card
          title={`${shown.length} document${shown.length === 1 ? '' : 's'}`}
          actions={
            <div className="flex flex-wrap gap-2 items-center">
              {categories.length > 1 && (
                <select className={inputCls} value={category} onChange={(e) => setCategory(e.target.value)}>
                  <option value="">All categories</option>
                  {categories.map((c) => <option key={c} value={c}>{c || '(uncategorised)'}</option>)}
                </select>
              )}
              <label className="text-sm flex items-center gap-1"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Archived</label>
              <input className={inputCls + ' w-64'} placeholder="Search titles and text" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
          }
        >
          {docs.length === 0 ? (
            <Empty>
              No documents yet.{me?.isAdmin ? ' Use “Import Word documents” to bring in the .docx files from this SharePoint folder — a whole folder at once, subfolders become categories.' : ''}
            </Empty>
          ) : shown.length === 0 ? <Empty>Nothing matches.</Empty> : (
            <div className="space-y-5">
              {[...groups.entries()].map(([cat, list]) => (
                <div key={cat}>
                  {groups.size > 1 && <h3 className="text-sm font-semibold text-brand uppercase tracking-wide mb-1">{cat || 'General'}</h3>}
                  <ul className="divide-y divide-gray-100">
                    {list.map((d) => {
                      const rs = reviewState(d, today)
                      return (
                        <li key={d.id} className="py-2 flex flex-wrap items-center gap-2">
                          <Link href={`/documents/${d.id}`} className="font-medium text-accent hover:underline flex-1 min-w-[14rem]">{d.title}</Link>
                          {d.version && <span className="text-xs text-gray-500">v{d.version}</span>}
                          {d.status === 'draft' && <Badge tone="grey">Draft</Badge>}
                          {d.status === 'archived' && <Badge tone="grey">Archived</Badge>}
                          {rs === 'overdue' && <Badge tone="bad">Review overdue</Badge>}
                          {rs === 'due_soon' && <Badge tone="warn">Review due {dateLabel(d.next_review_date)}</Badge>}
                          {d.requires_ack && (acked.has(`${d.id}|${d.version ?? ''}`)
                            ? <Badge tone="brand">Acknowledged</Badge>
                            : <Badge tone="warn">To acknowledge</Badge>)}
                        </li>
                      )
                    })}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}
    </div>
  )
}

function NewDocumentButton({ section }: { section: SectionKey }) {
  const supabase = useMemo(() => createClient(), [])
  const [busy, setBusy] = useState(false)
  async function create() {
    const title = prompt('Title of the new document')?.trim()
    if (!title) return
    setBusy(true)
    const { data, error } = await supabase.from('documents')
      .insert({ section, title, kind: SECTION_INFO[section].defaultKind, status: 'draft', body_html: '<p></p>' })
      .select('id').single()
    setBusy(false)
    if (error) return alert(error.message)
    window.location.href = `/documents/${data.id}?edit=1`
  }
  return <Button onClick={create} disabled={busy}><FilePlus size={14} /> New document</Button>
}

interface Pending { file: File; path: string; category: string | null; title: string; version: string | null; status: 'waiting' | 'done' | 'skipped' | 'failed'; note?: string }

/**
 * Bulk import of Word documents: pick files, or a whole folder (its subfolders
 * become categories). Each .docx is converted in the browser; the original is
 * kept in storage for download.
 */
function DocumentImport({ section, firmId, existing, onDone }: { section: SectionKey; firmId: string; existing: DocumentListRow[]; onDone: () => void }) {
  const supabase = useMemo(() => createClient(), [])
  const [items, setItems] = useState<Pending[]>([])
  const [category, setCategory] = useState('')
  const [requiresAck, setRequiresAck] = useState(section === 'procedures' || section === 'aml')
  const [reviewMonths, setReviewMonths] = useState(section === 'strategy' ? '' : '12')
  const [running, setRunning] = useState(false)
  const folderRef = useRef<HTMLInputElement>(null)

  useEffect(() => { folderRef.current?.setAttribute('webkitdirectory', '') }, [])

  function pick(files: FileList | null) {
    if (!files) return
    const list: Pending[] = []
    for (const file of Array.from(files)) {
      if (!/\.docx$/i.test(file.name) || file.name.startsWith('~$')) continue
      const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name
      const parts = rel.split('/')
      // folder/Sub/file.docx → category "Sub"; a flat pick uses the chosen category.
      const cat = parts.length >= 3 ? parts[parts.length - 2] : null
      const { title, version } = titleFromFileName(file.name)
      const dup = existing.some((d) => d.title.toLowerCase() === title.toLowerCase() && (d.category ?? '') === (cat ?? category ?? ''))
      list.push({ file, path: rel, category: cat, title, version, status: dup ? 'skipped' : 'waiting', note: dup ? 'Already in the library' : undefined })
    }
    setItems(list)
  }

  async function run() {
    setRunning(true)
    const seen = new Set<string>()
    const next = [...items]
    for (let i = 0; i < next.length; i++) {
      const it = next[i]
      if (it.status !== 'waiting') continue
      try {
        const { html } = await docxToHtml(await it.file.arrayBuffer())
        if (seen.has(html)) { next[i] = { ...it, status: 'skipped', note: 'Same text as another file in this import' }; setItems([...next]); continue }
        seen.add(html)
        const months = Number(reviewMonths) || null
        const { data, error } = await supabase.from('documents').insert({
          section,
          category: it.category ?? (category.trim() || null),
          title: it.title,
          version: it.version,
          kind: SECTION_INFO[section].defaultKind,
          requires_ack: requiresAck,
          review_months: months,
          next_review_date: months ? nextReview(todayIso(), months) : null,
          body_html: html,
          source_file_name: it.file.name,
          status: 'current',
        }).select('id').single()
        if (error) throw new Error(error.message)
        const path = `${firmId}/docs/${data.id}/${it.file.name.replace(/[^\w.() -]+/g, '_')}`
        const up = await supabase.storage.from('statements').upload(path, it.file, { contentType: it.file.type || undefined })
        if (!up.error) await supabase.from('documents').update({ storage_path: path }).eq('id', data.id)
        next[i] = { ...it, status: 'done', note: up.error ? 'Imported (original file not kept)' : undefined }
      } catch (e) {
        next[i] = { ...it, status: 'failed', note: e instanceof Error ? e.message : String(e) }
      }
      setItems([...next])
    }
    setRunning(false)
    onDone()
  }

  const waiting = items.filter((i) => i.status === 'waiting').length
  return (
    <Card className="mb-5" title="Import Word documents">
      <div className="flex flex-wrap gap-3 items-end">
        <label className="text-sm">
          <span className="block font-medium text-gray-700 mb-1">Files</span>
          <input type="file" multiple accept=".docx" onChange={(e) => pick(e.target.files)} className="text-sm" />
        </label>
        <label className="text-sm">
          <span className="block font-medium text-gray-700 mb-1"><FolderUp size={14} className="inline" /> …or a whole folder</span>
          <input ref={folderRef} type="file" multiple onChange={(e) => pick(e.target.files)} className="text-sm" />
        </label>
        <label className="text-sm">
          <span className="block font-medium text-gray-700 mb-1">Category (files only)</span>
          <input className={inputCls} value={category} onChange={(e) => setCategory(e.target.value)} placeholder="optional" />
        </label>
        <label className="text-sm">
          <span className="block font-medium text-gray-700 mb-1">Review every (months)</span>
          <input className={inputCls + ' w-24'} value={reviewMonths} onChange={(e) => setReviewMonths(e.target.value)} placeholder="none" />
        </label>
        <label className="text-sm flex items-center gap-1 pb-2"><input type="checkbox" checked={requiresAck} onChange={(e) => setRequiresAck(e.target.checked)} /> Staff must read & acknowledge</label>
      </div>
      {items.length > 0 && (
        <>
          <ul className="mt-4 max-h-72 overflow-auto text-sm divide-y divide-gray-100 border rounded">
            {items.map((it, i) => (
              <li key={i} className="px-3 py-1.5 flex flex-wrap gap-2 items-center">
                <span className="flex-1 min-w-[12rem]">{it.category && <span className="text-gray-500">{it.category} / </span>}{it.title}{it.version && <span className="text-gray-500"> v{it.version}</span>}</span>
                <Badge tone={it.status === 'done' ? 'brand' : it.status === 'failed' ? 'bad' : it.status === 'skipped' ? 'grey' : 'blue'}>{it.status}</Badge>
                {it.note && <span className="text-xs text-gray-500">{it.note}</span>}
              </li>
            ))}
          </ul>
          <div className="mt-3 flex gap-2 items-center">
            <Button onClick={run} disabled={running || waiting === 0}><Upload size={14} /> {running ? 'Importing…' : `Import ${waiting} document${waiting === 1 ? '' : 's'}`}</Button>
            <span className="text-xs text-gray-500">Only .docx is read; PDFs and spreadsheets are skipped. Set a review date on each document afterwards if it has one.</span>
          </div>
        </>
      )}
    </Card>
  )
}

'use client'

import { useParams } from 'next/navigation'
import { isSection } from '@/lib/documents'
import { DocumentLibrary } from '@/components/compliance/DocumentLibrary'
import { Empty } from '@/components/ui'

export default function LibraryPage() {
  const { section } = useParams<{ section: string }>()
  if (!isSection(section)) return <Empty>No such library.</Empty>
  return <DocumentLibrary key={section} section={section} />
}

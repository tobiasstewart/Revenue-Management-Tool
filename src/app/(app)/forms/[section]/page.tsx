'use client'

import { useParams } from 'next/navigation'
import { isSection } from '@/lib/documents'
import { FormsHub } from '@/components/compliance/FormsHub'
import { Empty } from '@/components/ui'

export default function FormsPage() {
  const { section } = useParams<{ section: string }>()
  if (!isSection(section)) return <Empty>No such section.</Empty>
  return <FormsHub key={section} section={section} />
}

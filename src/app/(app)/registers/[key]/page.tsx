'use client'

import { useParams } from 'next/navigation'
import { registerByKey } from '@/lib/registers'
import { RegisterList } from '@/components/compliance/RegisterList'
import { Empty } from '@/components/ui'

export default function RegisterListPage() {
  const { key } = useParams<{ key: string }>()
  const cfg = registerByKey(key)
  if (!cfg || cfg.section !== 'registers') return <Empty>No such register.</Empty>
  return <RegisterList key={cfg.key} cfg={cfg} />
}

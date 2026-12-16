'use client'

import { useParams } from 'next/navigation'
import { registerByKey } from '@/lib/registers'
import { RegisterForm } from '@/components/compliance/RegisterForm'
import { Empty } from '@/components/ui'

export default function RegisterRecordPage() {
  const { key, id } = useParams<{ key: string; id: string }>()
  const cfg = registerByKey(key)
  if (!cfg || cfg.section !== 'registers') return <Empty>No such register.</Empty>
  return <RegisterForm key={cfg.key + id} cfg={cfg} id={id} />
}

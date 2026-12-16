'use client'

import { REGISTERS } from '@/lib/registers'
import { SectionAttention } from '@/components/compliance/AttentionList'
import { PageHeader } from '@/components/ui'

const SECTION = REGISTERS.filter((r) => r.section === 'registers')

export default function RegistersOverview() {
  return (
    <div>
      <PageHeader
        title="Registers"
        sub="The licensee’s compliance registers — breaches, complaints, conflicts of interest, risks and advisers’ non-monetary benefits. Each one flags what is overdue or due soon."
      />
      <SectionAttention configs={SECTION} />
    </div>
  )
}

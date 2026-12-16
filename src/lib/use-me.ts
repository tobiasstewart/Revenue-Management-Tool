'use client'

import { useEffect, useMemo, useState } from 'react'
import { createClient } from './supabase'

export interface Me { id: string; role: string; isAdmin: boolean; name: string | null; firmId: string | null }

/** The signed-in person's users row (role decides admin-only actions; RLS enforces them). */
export function useMe(): Me | null {
  const supabase = useMemo(() => createClient(), [])
  const [me, setMe] = useState<Me | null>(null)
  useEffect(() => {
    supabase.auth.getUser().then(async ({ data }) => {
      const uid = data.user?.id
      if (!uid) return
      const { data: u } = await supabase.from('users').select('id, role, full_name, firm_id').eq('id', uid).maybeSingle()
      if (u) setMe({ id: u.id, role: u.role, isAdmin: u.role === 'admin', name: u.full_name, firmId: u.firm_id })
    })
  }, [supabase])
  return me
}

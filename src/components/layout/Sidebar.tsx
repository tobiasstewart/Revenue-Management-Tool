'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { clsx } from 'clsx'
import { CalendarClock, ChevronRight, Home, LogOut, Settings } from 'lucide-react'
import { NAV_SECTIONS, activeHref, activeSection, isActive } from '@/lib/nav'

const STORAGE_KEY = 'sidebar-open-sections'

export default function Sidebar({ userEmail, userName }: { userEmail: string; userName: string | null }) {
  const pathname = usePathname()
  const current = activeSection(pathname)
  const activeItem = activeHref(pathname)
  const [open, setOpen] = useState<Set<string>>(() => new Set(current ? [current] : []))

  // Remember which headings were expanded; always open the one holding this page.
  useEffect(() => {
    try {
      const saved: string[] = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
      setOpen((prev) => new Set([...prev, ...saved]))
    } catch { /* ignore a corrupt value */ }
  }, [])
  useEffect(() => {
    if (current) setOpen((prev) => (prev.has(current) ? prev : new Set([...prev, current])))
  }, [current])

  function toggle(key: string) {
    setOpen((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify([...next])) } catch { /* private mode */ }
      return next
    })
  }

  const linkCls = (active: boolean) => clsx(
    'flex items-center gap-2 rounded px-3 py-1.5 text-sm',
    active ? 'bg-white/20 font-medium' : 'hover:bg-white/10'
  )

  return (
    <aside className="w-64 shrink-0 flex flex-col text-white bg-brand h-screen sticky top-0">
      <div className="px-5 py-5">
        <div className="font-semibold text-lg leading-tight">Hartmann Planning</div>
        <div className="text-xs opacity-75">Practice portal</div>
      </div>
      <nav className="flex-1 overflow-y-auto px-3 pb-3 space-y-0.5">
        <Link href="/home" className={linkCls(isActive(pathname, '/home'))}>
          <Home size={16} /> Home
        </Link>
        <Link href="/calendar" className={linkCls(isActive(pathname, '/calendar'))}>
          <CalendarClock size={16} /> Compliance calendar
        </Link>
        {NAV_SECTIONS.map((s) => {
          const Icon = s.icon
          const expanded = open.has(s.key)
          return (
            <div key={s.key}>
              <button
                type="button"
                onClick={() => toggle(s.key)}
                aria-expanded={expanded}
                className={clsx(
                  'w-full flex items-center gap-2 rounded px-3 py-2 text-sm text-left hover:bg-white/10',
                  current === s.key && !expanded && 'bg-white/20'
                )}
              >
                <Icon size={16} />
                <span className="flex-1 font-medium">{s.label}</span>
                <ChevronRight size={14} className={clsx('transition-transform opacity-70', expanded && 'rotate-90')} />
              </button>
              {expanded && (
                <div className="ml-4 pl-2 border-l border-white/20 space-y-0.5 my-0.5">
                                    {s.items.map(({ href, label }) => (
                    <Link key={href} href={href} className={linkCls(activeItem === href)}>
                      {label}
                    </Link>
                  ))}
                </div>
              )}
            </div>
          )
        })}
        <Link href="/settings" className={clsx(linkCls(isActive(pathname, '/settings')), 'py-2 mt-2')}>
          <Settings size={16} /> Settings
        </Link>
      </nav>
      <div className="px-5 py-4 border-t border-white/20 text-sm">
        <div className="font-medium truncate">{userName ?? userEmail}</div>
        <form action="/api/auth/logout" method="post">
          <button type="submit" className="mt-2 flex items-center gap-2 opacity-80 hover:opacity-100">
            <LogOut size={14} /> Sign out
          </button>
        </form>
      </div>
    </aside>
  )
}

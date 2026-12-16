// Sidebar structure. Each heading after Revenue Management mirrors a capitalised
// folder in the firm's SharePoint COMPLIANCE library, in the same order, so the
// portal reads like the folders people already know.
import {
  BarChart3, BookOpen, Building2, CalendarCheck, ClipboardCheck, FileSpreadsheet, FileText, FolderKanban,
  GraduationCap, Landmark, LayoutDashboard, ListChecks, NotebookPen, PiggyBank, ScrollText, ShieldCheck,
  UserRound, Users, Wrench, type LucideIcon,
} from 'lucide-react'

export interface NavItem { href: string; label: string; icon?: LucideIcon }
export interface NavSection { key: string; label: string; icon: LucideIcon; items: NavItem[] }

export const NAV_SECTIONS: NavSection[] = [
  {
    key: 'revenue', label: 'Revenue Management', icon: PiggyBank, items: [
      { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { href: '/statements', label: 'Statements', icon: FileSpreadsheet },
      { href: '/bank', label: 'Bank reconciliation', icon: Landmark },
      { href: '/review', label: 'Review queue', icon: ListChecks },
      { href: '/close', label: 'Month-end close', icon: CalendarCheck },
      { href: '/reports', label: 'Reports', icon: BarChart3 },
      { href: '/households', label: 'Households', icon: Users },
      { href: '/providers', label: 'Providers', icon: Building2 },
      { href: '/advisers', label: 'Advisers', icon: UserRound },
    ],
  },
  {
    key: 'aml', label: 'AML', icon: ShieldCheck, items: [
      { href: '/aml/aml-customers', label: 'Customer due diligence' },
      { href: '/aml/suspicious-matters', label: 'Suspicious matters' },
      { href: '/forms/aml', label: 'AML checklists' },
      { href: '/library/aml', label: 'AML/CTF program & documents' },
    ],
  },
  {
    key: 'audits', label: 'Audits', icon: ClipboardCheck, items: [
      { href: '/forms/audits', label: 'Audit checklists' },
      { href: '/library/audits', label: 'Audit documents' },
    ],
  },
  {
    key: 'cpd', label: 'CPD', icon: GraduationCap, items: [
      { href: '/cpd', label: 'CPD tracker' },
      { href: '/library/cpd', label: 'CPD documents' },
    ],
  },
  {
    key: 'financials', label: 'Financials', icon: BarChart3, items: [
      { href: '/library/financials', label: 'Financial documents' },
    ],
  },
  {
    key: 'fsg', label: 'FSG & Adviser Profiles', icon: FileText, items: [
      { href: '/fsg', label: 'Licensee & adviser profiles' },
      { href: '/library/fsg', label: 'FSG documents' },
    ],
  },
  {
    key: 'procedures', label: 'Procedures & Manuals', icon: BookOpen, items: [
      { href: '/library/procedures', label: 'Policies & procedures' },
      { href: '/forms/procedures', label: 'Checklists & assessments' },
    ],
  },
  {
    key: 'projects', label: 'Projects', icon: FolderKanban, items: [
      { href: '/library/projects', label: 'Project documents' },
    ],
  },
  {
    key: 'registers', label: 'Registers', icon: NotebookPen, items: [
      { href: '/registers', label: 'Overview' },
      { href: '/registers/breaches', label: 'Breaches' },
      { href: '/registers/complaints', label: 'Complaints' },
      { href: '/registers/conflicts', label: 'Conflicts of interest' },
      { href: '/registers/risks', label: 'Risks' },
      { href: '/registers/benefits', label: 'Gifts & benefits' },
    ],
  },
  {
    key: 'strategy', label: 'Strategy Text', icon: ScrollText, items: [
      { href: '/library/strategy', label: 'Strategy text library' },
    ],
  },
  {
    key: 'tech', label: 'Tech and Tools', icon: Wrench, items: [
      { href: '/library/tech', label: 'Tech & tools documents' },
    ],
  },
]

export function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(href + '/')
}

const ALL_HREFS = NAV_SECTIONS.flatMap((s) => s.items.map((i) => i.href))

/** The most specific menu item for this page (/registers/breaches/x → Breaches, not Overview). */
export function activeHref(pathname: string): string | null {
  let best: string | null = null
  for (const h of ALL_HREFS) if (isActive(pathname, h) && (!best || h.length > best.length)) best = h
  return best
}

/** The section holding the current page (open by default in the sidebar). */
export function activeSection(pathname: string): string | null {
  for (const s of NAV_SECTIONS) if (s.items.some((i) => isActive(pathname, i.href))) return s.key
  // Pages reached from a section (a checklist record, a document) carry no section
  // in the path; the Forms/Library URLs do.
  const m = /^\/(?:forms|library)\/([a-z]+)/.exec(pathname)
  return m && NAV_SECTIONS.some((s) => s.key === m[1]) ? m[1] : null
}

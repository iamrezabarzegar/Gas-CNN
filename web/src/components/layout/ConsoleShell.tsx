import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import {
  Activity, AlertTriangle, BookOpen, Boxes, Brain, ChevronDown, ClipboardCheck,
  Database, FlaskConical, Gauge, LineChart, LogOut, Menu, Radio, ScrollText,
  Sparkles, Stethoscope, X,
} from 'lucide-react'
import { cn } from '@/lib/format'
import { useAuth, useUi } from '@/lib/store'
import { api, type Role } from '@/lib/api'
import { Badge } from '@/components/ui'
import { Logo } from '@/components/Logo'

const SECTIONS: {
  title: string
  items: { to: string; label: string; icon: typeof Gauge; end?: boolean; min?: Role }[]
}[] = [
  {
    title: 'Monitor',
    items: [
      { to: '/console', label: 'Overview', icon: Gauge, end: true },
      { to: '/console/live', label: 'Live view', icon: Radio },
      { to: '/console/trends', label: 'Historical trends', icon: LineChart },
      { to: '/console/alerts', label: 'Alerts & thresholds', icon: AlertTriangle },
    ],
  },
  {
    title: 'Assess',
    items: [
      { to: '/console/diagnostics', label: 'Diagnostics', icon: Stethoscope },
      { to: '/console/advisory', label: 'AI advisory', icon: Sparkles },
      { to: '/console/compliance', label: 'Compliance', icon: ClipboardCheck },
    ],
  },
  {
    title: 'Research',
    items: [
      { to: '/console/calibration', label: 'Calibration lab', icon: FlaskConical },
      { to: '/console/model', label: 'Model studio', icon: Brain },
      { to: '/console/dataset', label: 'Dataset', icon: Database },
      { to: '/console/knowledge', label: 'Knowledge base', icon: BookOpen },
    ],
  },
  {
    title: 'Fleet',
    items: [
      { to: '/console/devices', label: 'Devices', icon: Boxes },
      { to: '/console/audit', label: 'Audit log', icon: ScrollText, min: 'admin' },
    ],
  },
]

interface Scenario { key: string; label: string; description: string; expects: string }

export function ConsoleShell() {
  const [open, setOpen] = useState(false)
  const [scenarios, setScenarios] = useState<Scenario[]>([])
  const [picker, setPicker] = useState(false)
  const { pathname } = useLocation()
  const user = useAuth((s) => s.user)
  const can = useAuth((s) => s.can)
  const signOut = useAuth((s) => s.signOut)
  const { scenario, setScenario } = useUi()

  useEffect(() => {
    api.get<Scenario[]>('/api/scenarios').then(setScenarios).catch(() => {})
  }, [])
  // Block body: an effect must return a cleanup function or nothing at all.
  useEffect(() => {
    setOpen(false)
  }, [pathname])

  const active = scenarios.find((s) => s.key === scenario)

  return (
    <div className="min-h-screen bg-canvas">
      {/* ── Sidebar ───────────────────────────────────────────────────── */}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-50 w-[264px] border-r border-[--color-hairline] bg-ink-950',
          'flex flex-col transition-transform duration-[--duration-base] ease-[--ease-out-expo]',
          'lg:translate-x-0',
          open ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="flex h-16 shrink-0 items-center justify-between px-4">
          <Link to="/" className="flex items-center gap-2.5">
            <Logo className="size-8" />
            <div className="leading-none">
              <div className="font-mono text-[14px] font-semibold tracking-[0.16em] text-ink-050">
                SPECTRA
              </div>
              <div className="mt-0.5 text-[10px] text-ink-400">Console</div>
            </div>
          </Link>
          <button
            onClick={() => setOpen(false)}
            className="flex size-9 cursor-pointer items-center justify-center rounded-lg text-ink-300 hover:bg-ink-800 lg:hidden"
            aria-label="Close navigation"
          >
            <X className="size-4.5" />
          </button>
        </div>

        <nav className="no-scrollbar flex-1 overflow-y-auto px-3 pb-4" aria-label="Console">
          {SECTIONS.map((section) => {
            const items = section.items.filter((i) => !i.min || can(i.min))
            if (!items.length) return null
            return (
              <div key={section.title} className="mb-5">
                <p className="label-eyebrow px-3 pb-1.5">{section.title}</p>
                <ul className="space-y-0.5">
                  {items.map((item) => (
                    <li key={item.to}>
                      <NavLink
                        to={item.to}
                        end={item.end}
                        className={({ isActive }) =>
                          cn(
                            'group flex min-h-10 items-center gap-2.5 rounded-lg px-3 text-[13.5px]',
                            'transition-all duration-[--duration-fast] ease-[--ease-out-expo]',
                            isActive
                              ? 'bg-beam-400/12 font-medium text-beam-200 shadow-[inset_0_0_0_1px_rgba(34,211,238,0.22)]'
                              : 'text-ink-200 hover:bg-ink-850 hover:text-ink-050',
                          )
                        }
                      >
                        {({ isActive }) => (
                          <>
                            <item.icon
                              className={cn('size-4 shrink-0', isActive ? 'text-beam-300' : 'text-ink-400')}
                              aria-hidden
                            />
                            {item.label}
                          </>
                        )}
                      </NavLink>
                    </li>
                  ))}
                </ul>
              </div>
            )
          })}
        </nav>

        <div className="shrink-0 border-t border-[--color-hairline] p-3">
          <div className="flex items-center gap-2.5 rounded-lg px-2 py-2">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-beam-400/15 font-mono text-[12px] font-semibold text-beam-200">
              {user?.name?.split(' ').map((w) => w[0]).slice(0, 2).join('')}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium text-ink-050">{user?.name}</p>
              <p className="truncate text-[11px] text-ink-400">{user?.jobTitle}</p>
            </div>
            <button
              onClick={() => void signOut()}
              className="flex size-9 cursor-pointer items-center justify-center rounded-lg text-ink-400 hover:bg-ink-800 hover:text-bad-400"
              aria-label="Sign out"
              title="Sign out"
            >
              <LogOut className="size-4" />
            </button>
          </div>
          <div className="px-2 pb-1">
            <Badge tone="accent">{user?.role}</Badge>
          </div>
        </div>
      </aside>

      {open && (
        <div
          className="fixed inset-0 z-40 bg-ink-950/70 backdrop-blur-sm lg:hidden"
          onClick={() => setOpen(false)}
          aria-hidden
        />
      )}

      {/* ── Main column ───────────────────────────────────────────────── */}
      <div className="lg:pl-[264px]">
        <header className="sticky top-0 z-30 border-b border-[--color-hairline] bg-ink-900/85 backdrop-blur-xl">
          <div className="flex h-16 items-center gap-3 px-4 lg:px-7">
            <button
              onClick={() => setOpen(true)}
              className="flex size-10 cursor-pointer items-center justify-center rounded-lg text-ink-100 hover:bg-ink-800 lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="size-5" />
            </button>

            <div className="flex items-center gap-2 text-[12px] text-ink-400">
              <Activity className="size-3.5 text-ok-400" aria-hidden />
              <span className="hidden sm:inline">Live simulation</span>
            </div>

            <div className="ml-auto flex items-center gap-2">
              {/* Scenario selector — the demo's main control. It drives the plume
                  simulator, so every page downstream reflects the change. */}
              <div className="relative">
                <button
                  onClick={() => setPicker((p) => !p)}
                  aria-expanded={picker}
                  aria-haspopup="listbox"
                  className={cn(
                    'flex h-10 cursor-pointer items-center gap-2 rounded-lg border px-3',
                    'border-[--color-hairline-strong] bg-ink-850 text-[13px] text-ink-050',
                    'transition-colors duration-[--duration-fast] hover:border-beam-600',
                  )}
                >
                  <span className="size-1.5 rounded-full bg-beam-400" aria-hidden />
                  <span className="max-w-[9rem] truncate sm:max-w-none">
                    {active?.label ?? 'Scenario'}
                  </span>
                  <ChevronDown className={cn('size-3.5 text-ink-400 transition-transform', picker && 'rotate-180')} />
                </button>

                {picker && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setPicker(false)} aria-hidden />
                    <ul
                      role="listbox"
                      className="absolute right-0 z-50 mt-2 w-[22rem] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-[--color-hairline-strong] bg-ink-850/98 shadow-2xl backdrop-blur-xl"
                    >
                      <li className="border-b border-[--color-hairline] px-3 py-2">
                        <p className="label-eyebrow">Operating scenario</p>
                        <p className="mt-1 text-[11.5px] leading-snug text-ink-400">
                          Drives the plume simulator feeding the model. Every page follows.
                        </p>
                      </li>
                      {scenarios.map((s) => (
                        <li key={s.key}>
                          <button
                            role="option"
                            aria-selected={s.key === scenario}
                            onClick={() => { setScenario(s.key); setPicker(false) }}
                            className={cn(
                              'w-full cursor-pointer px-3 py-2.5 text-left transition-colors',
                              s.key === scenario ? 'bg-beam-400/10' : 'hover:bg-ink-800',
                            )}
                          >
                            <div className="flex items-center gap-2">
                              <span
                                className={cn(
                                  'size-1.5 shrink-0 rounded-full',
                                  s.key === scenario ? 'bg-beam-400' : 'bg-ink-500',
                                )}
                                aria-hidden
                              />
                              <span className={cn('text-[13px] font-medium', s.key === scenario ? 'text-beam-200' : 'text-ink-050')}>
                                {s.label}
                              </span>
                            </div>
                            <p className="mt-0.5 pl-3.5 text-[11.5px] leading-snug text-ink-400 text-pretty">
                              {s.description}
                            </p>
                            {s.expects && (
                              <p className="mt-1 pl-3.5 font-mono text-[10.5px] text-ink-400">
                                → {s.expects}
                              </p>
                            )}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            </div>
          </div>
        </header>

        <main id="main" className="mx-auto max-w-[1500px] px-4 py-6 lg:px-7 lg:py-8">
          <Outlet />
        </main>
      </div>
    </div>
  )
}

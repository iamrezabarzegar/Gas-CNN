import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { ArrowRight, Menu, X } from 'lucide-react'
import { cn } from '@/lib/format'
import { useAuth } from '@/lib/store'
import { Button } from '@/components/ui'
import { Logo } from '@/components/Logo'

const NAV = [
  { to: '/', label: 'Overview', end: true },
  { to: '/science', label: 'The physics' },
  { to: '/roadmap', label: 'Research plan' },
]

export function MarketingShell() {
  const [scrolled, setScrolled] = useState(false)
  const [open, setOpen] = useState(false)
  const { pathname } = useLocation()
  const user = useAuth((s) => s.user)

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  // Block body: an effect must return a cleanup function or nothing at all.
  useEffect(() => {
    setOpen(false)
  }, [pathname])

  return (
    <div className="min-h-screen bg-canvas">
      <header
        className={cn(
          'fixed inset-x-0 top-0 z-50 transition-all duration-[--duration-base] ease-[--ease-out-expo]',
          scrolled
            ? 'border-b border-[--color-hairline] bg-ink-900/80 backdrop-blur-xl'
            : 'border-b border-transparent',
        )}
      >
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-6 px-5 lg:px-8">
          <Link to="/" className="flex items-center gap-2.5" aria-label="SPECTRA home">
            <Logo className="size-8" />
            <div className="leading-none">
              <div className="font-mono text-[15px] font-semibold tracking-[0.16em] text-ink-050">
                SPECTRA
              </div>
              <div className="mt-0.5 text-[10px] tracking-wide text-ink-400">
                Optical Multi-Gas Sensing
              </div>
            </div>
          </Link>

          <nav className="hidden items-center gap-1 md:flex" aria-label="Main">
            {NAV.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                end={n.end}
                className={({ isActive }) =>
                  cn(
                    'rounded-lg px-3 py-2 text-[14px] transition-colors duration-[--duration-fast]',
                    isActive ? 'text-beam-300' : 'text-ink-200 hover:text-ink-050',
                  )
                }
              >
                {n.label}
              </NavLink>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <Link to={user ? '/console' : '/login'} className="hidden sm:block">
              <Button variant="primary" size="sm" icon={<ArrowRight className="size-4" />}>
                {user ? 'Open console' : 'Launch demo'}
              </Button>
            </Link>
            <button
              onClick={() => setOpen((o) => !o)}
              aria-label={open ? 'Close menu' : 'Open menu'}
              aria-expanded={open}
              className="flex size-11 cursor-pointer items-center justify-center rounded-lg text-ink-100 hover:bg-ink-800 md:hidden"
            >
              {open ? <X className="size-5" /> : <Menu className="size-5" />}
            </button>
          </div>
        </div>

        {open && (
          <nav className="border-t border-[--color-hairline] bg-ink-900/95 px-5 py-3 backdrop-blur-xl md:hidden" aria-label="Mobile">
            {NAV.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                end={n.end}
                className={({ isActive }) =>
                  cn(
                    'flex min-h-11 items-center rounded-lg px-3 text-[15px]',
                    isActive ? 'text-beam-300' : 'text-ink-100',
                  )
                }
              >
                {n.label}
              </NavLink>
            ))}
            <Link to={user ? '/console' : '/login'} className="mt-2 block">
              <Button variant="primary" className="w-full">
                {user ? 'Open console' : 'Launch demo'}
              </Button>
            </Link>
          </nav>
        )}
      </header>

      <main id="main">
        <Outlet />
      </main>

      <footer className="border-t border-[--color-hairline] bg-ink-950">
        <div className="mx-auto max-w-7xl px-5 py-12 lg:px-8">
          <div className="grid gap-10 md:grid-cols-[1.6fr_1fr_1fr]">
            <div>
              <div className="flex items-center gap-2.5">
                <Logo className="size-7" />
                <span className="font-mono text-[14px] font-semibold tracking-[0.16em] text-ink-050">
                  SPECTRA
                </span>
              </div>
              <p className="mt-3 max-w-sm text-[13px] leading-relaxed text-ink-300 text-pretty">
                A camera-based, CNN-driven system for identifying and quantifying industrial gas
                emissions where conventional sensors are absent, incomplete, or too costly.
              </p>
              <p className="mt-4 text-[12px] text-ink-400">
                Sharif University of Technology — Mechanical Engineering
              </p>
            </div>
            <div>
              <h3 className="label-eyebrow mb-3">Product</h3>
              <ul className="text-[13px] text-ink-300">
                {[...NAV, { to: '/login', label: 'Console demo' }].map((n) => (
                  <li key={n.to}>
                    <Link
                      to={n.to}
                      className="inline-flex min-h-10 items-center hover:text-beam-300"
                    >
                      {n.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="label-eyebrow mb-3">Scope</h3>
              <p className="text-[12px] leading-relaxed text-ink-400 text-pretty">
                A monitoring and advisory layer that augments certified point sensors. Not a
                certified replacement for a compliance instrument, and not a control system —
                every recommendation goes to a human operator.
              </p>
            </div>
          </div>
          <div className="mt-10 flex flex-col gap-3 border-t border-[--color-hairline] pt-6 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-[12px] text-ink-400">
              Research demonstrator. Telemetry is generated by a physics simulator, not a live plant.
            </p>
            <p className="font-mono text-[11px] tracking-wide text-ink-400">
              spectranet-1.0 · 8-band MWIR/LWIR
            </p>
          </div>
        </div>
      </footer>
    </div>
  )
}

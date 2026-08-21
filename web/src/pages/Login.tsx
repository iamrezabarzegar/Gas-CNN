import { useEffect, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { ArrowRight, Eye, EyeOff, KeyRound, ShieldCheck } from 'lucide-react'
import { Badge, Button, Callout, Field, inputClass } from '@/components/ui'
import { Logo } from '@/components/Logo'
import { useAuth } from '@/lib/store'
import { cn } from '@/lib/format'

interface DemoAccount {
  email: string
  password: string
  role: string
  name: string
  jobTitle: string
}

const ROLE_NOTE: Record<string, string> = {
  admin: 'Everything, plus the audit log.',
  engineer: 'Research pages, calibration rig, model studio.',
  operator: 'Can change alarm thresholds and acknowledge alerts.',
  viewer: 'Read-only. Threshold controls are rejected by the API.',
}

export default function Login() {
  const [email, setEmail] = useState('engineer@example.com')
  const [password, setPassword] = useState('Demo!Engineer2026')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [accounts, setAccounts] = useState<DemoAccount[]>([])

  const navigate = useNavigate()
  const location = useLocation() as { state?: { from?: string } }
  const { signIn, error, status } = useAuth()

  useEffect(() => {
    fetch('/api/auth/demo-accounts')
      .then((r) => r.json())
      .then(setAccounts)
      .catch(() => {})
  }, [])

  if (status === 'authenticated') return <Navigate to={location.state?.from ?? '/console'} replace />

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      await signIn(email, password)
      navigate(location.state?.from ?? '/console', { replace: true })
    } catch {
      /* surfaced via the store's error field */
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-[1fr_1.05fr]">
      {/* ── Form ──────────────────────────────────────────────────────── */}
      <div className="flex items-center justify-center px-5 py-12 sm:px-10">
        <div className="w-full max-w-sm">
          <Link to="/" className="mb-10 inline-flex items-center gap-2.5">
            <Logo className="size-9" />
            <div className="leading-none">
              <div className="font-mono text-[15px] font-semibold tracking-[0.16em] text-ink-050">
                SPECTRA
              </div>
              <div className="mt-0.5 text-[10px] text-ink-400">Optical Multi-Gas Sensing</div>
            </div>
          </Link>

          <h1 className="text-2xl font-semibold text-ink-050">Sign in to the console</h1>
          <p className="mt-2 text-[14px] text-ink-300">
            Pick any demo account below — each one lands on a different permission tier.
          </p>

          <form onSubmit={submit} className="mt-8 space-y-5" noValidate>
            <Field label="Email" htmlFor="email">
              <input
                id="email"
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={inputClass}
              />
            </Field>

            <Field label="Password" htmlFor="password">
              <div className="relative">
                <input
                  id="password"
                  type={show ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={cn(inputClass, 'pr-11')}
                />
                <button
                  type="button"
                  onClick={() => setShow((s) => !s)}
                  aria-label={show ? 'Hide password' : 'Show password'}
                  className="absolute inset-y-0 right-0 flex w-11 cursor-pointer items-center justify-center text-ink-400 hover:text-ink-100"
                >
                  {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </Field>

            {error && (
              <div role="alert" className="rounded-lg border border-bad-500/30 bg-bad-500/10 px-3 py-2.5 text-[13px] text-bad-400">
                {error}
              </div>
            )}

            <Button type="submit" variant="primary" size="lg" loading={busy} className="w-full"
              icon={!busy ? <ArrowRight className="size-4" /> : undefined}>
              Sign in
            </Button>
          </form>

          <div className="mt-8 space-y-2">
            <p className="label-eyebrow">Demo accounts</p>
            {accounts.map((a) => (
              <button
                key={a.email}
                onClick={() => { setEmail(a.email); setPassword(a.password) }}
                className={cn(
                  'flex w-full cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5 text-left',
                  'transition-colors duration-[--duration-fast]',
                  email === a.email
                    ? 'border-beam-500/40 bg-beam-500/[0.08]'
                    : 'border-[--color-hairline] hover:border-ink-500 hover:bg-ink-850',
                )}
              >
                <KeyRound className="size-3.5 shrink-0 text-ink-400" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium text-ink-050">{a.name}</p>
                  <p className="truncate text-[11.5px] text-ink-400">{ROLE_NOTE[a.role]}</p>
                </div>
                <Badge tone={a.role === 'admin' ? 'accent' : 'neutral'}>{a.role}</Badge>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* ── Aside ─────────────────────────────────────────────────────── */}
      <aside className="aurora relative hidden overflow-hidden border-l border-[--color-hairline] bg-ink-950 lg:block">
        <div className="grid-lines absolute inset-0 opacity-30" aria-hidden />
        <div className="relative z-10 flex h-full flex-col justify-center px-14 py-16">
          <Badge tone="accent" dot className="mb-6 self-start">Security posture</Badge>
          <h2 className="max-w-md text-3xl leading-tight font-semibold text-balance text-ink-050">
            The auth in this demo is real, not a mock
          </h2>
          <p className="mt-4 max-w-md text-[15px] leading-relaxed text-ink-200 text-pretty">
            It is a working implementation because a monitoring system that touches compliance data
            has to be — and because a demo that fakes the boring parts is not a demo of a product.
          </p>

          <ul className="mt-10 max-w-md space-y-4">
            {[
              ['bcrypt password hashing', 'Cost factor 12, verified even for unknown accounts so response timing does not reveal which addresses exist.'],
              ['Short-lived access tokens', 'Held in memory only. The refresh token is an httpOnly cookie bound to a revocable server-side record, so a session can actually be ended.'],
              ['Ordered role hierarchy', 'Enforced by the API on every route. The sidebar hides what you cannot reach, but hiding a button is not access control — try the audit log as an engineer.'],
              ['Rate limiting and audit trail', 'Six failed attempts per account and IP triggers a lockout; threshold edits, exports and acknowledgements are all written to an append-only log.'],
            ].map(([t, b]) => (
              <li key={t} className="flex gap-3">
                <ShieldCheck className="mt-0.5 size-4 shrink-0 text-beam-300" aria-hidden />
                <div>
                  <p className="text-[14px] font-medium text-ink-050">{t}</p>
                  <p className="mt-0.5 text-[13px] leading-relaxed text-ink-300 text-pretty">{b}</p>
                </div>
              </li>
            ))}
          </ul>

          <Callout tone="warn" title="One deliberate exception" >
            The <code className="font-mono text-[12px] text-warn-400">/api/auth/demo-accounts</code>{' '}
            endpoint serves those credentials in plaintext so the console can be explored. It exists
            only because this is a demonstration build and would be removed before any deployment.
          </Callout>
        </div>
      </aside>
    </div>
  )
}

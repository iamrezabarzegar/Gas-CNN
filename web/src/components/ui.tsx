import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { cn } from '@/lib/format'

/* ── Panel ─────────────────────────────────────────────────────────────── */
export function Panel({
  title, eyebrow, action, children, className, bodyClass, dense,
}: {
  title?: ReactNode
  eyebrow?: ReactNode
  action?: ReactNode
  children: ReactNode
  className?: string
  bodyClass?: string
  dense?: boolean
}) {
  return (
    <section className={cn('panel-raised overflow-hidden', className)}>
      {(title || action) && (
        <>
          <header className="flex items-start justify-between gap-4 px-5 pt-4 pb-3">
            <div className="min-w-0">
              {eyebrow && <div className="label-eyebrow mb-1">{eyebrow}</div>}
              {title && <h2 className="text-[15px] font-semibold text-ink-050">{title}</h2>}
            </div>
            {action && <div className="shrink-0">{action}</div>}
          </header>
          <div className="seam" />
        </>
      )}
      <div className={cn(dense ? 'p-3' : 'p-5', bodyClass)}>{children}</div>
    </section>
  )
}

/* ── Button ────────────────────────────────────────────────────────────── */
type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  size?: 'sm' | 'md' | 'lg'
  loading?: boolean
  icon?: ReactNode
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', loading, icon, className, children, disabled, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cn(
        'inline-flex items-center justify-center gap-2 rounded-lg font-medium whitespace-nowrap',
        'transition-all duration-[--duration-fast] ease-[--ease-out-expo]',
        'disabled:cursor-not-allowed disabled:opacity-45',
        !disabled && !loading && 'cursor-pointer active:scale-[0.975]',
        // 44px minimum target on the default size, per touch guidance.
        size === 'sm' && 'h-9 px-3 text-[13px]',
        size === 'md' && 'h-11 px-4 text-sm',
        size === 'lg' && 'h-12 px-6 text-[15px]',
        variant === 'primary' &&
          'bg-beam-400 text-ink-950 font-semibold hover:bg-beam-300 shadow-[0_0_24px_-6px_rgba(34,211,238,0.6)]',
        variant === 'secondary' &&
          'bg-ink-750 text-ink-050 border border-[--color-hairline-strong] hover:bg-ink-700 hover:border-beam-600',
        variant === 'ghost' && 'text-ink-200 hover:text-ink-050 hover:bg-ink-800',
        variant === 'danger' && 'bg-bad-500/15 text-bad-400 border border-bad-500/35 hover:bg-bad-500/25',
        className,
      )}
      {...rest}
    >
      {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  )
})

/* ── Badge ─────────────────────────────────────────────────────────────── */
export function Badge({
  tone = 'neutral', children, className, dot,
}: {
  tone?: 'neutral' | 'ok' | 'warn' | 'bad' | 'info' | 'accent'
  children: ReactNode
  className?: string
  dot?: boolean
}) {
  const tones = {
    neutral: 'bg-ink-750 text-ink-100 border-[--color-hairline-strong]',
    ok: 'bg-ok-500/12 text-ok-400 border-ok-500/30',
    warn: 'bg-warn-500/12 text-warn-400 border-warn-500/30',
    bad: 'bg-bad-500/12 text-bad-400 border-bad-500/30',
    info: 'bg-beam-500/12 text-beam-300 border-beam-500/30',
    accent: 'bg-beam-400/15 text-beam-200 border-beam-400/35',
  }
  const dots = {
    neutral: 'bg-ink-300', ok: 'bg-ok-400', warn: 'bg-warn-400',
    bad: 'bg-bad-400', info: 'bg-beam-300', accent: 'bg-beam-300',
  }
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5',
        'font-mono text-[11px] font-medium tracking-wide whitespace-nowrap',
        tones[tone], className,
      )}
    >
      {dot && <span className={cn('size-1.5 rounded-full', dots[tone])} aria-hidden />}
      {children}
    </span>
  )
}

/* ── Stat ──────────────────────────────────────────────────────────────── */
export function Stat({
  label, value, unit, sub, tone, icon, className,
}: {
  label: string
  value: ReactNode
  unit?: string
  sub?: ReactNode
  tone?: 'ok' | 'warn' | 'bad'
  icon?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('panel-raised p-4', className)}>
      <div className="flex items-center justify-between gap-2">
        <span className="label-eyebrow">{label}</span>
        {icon && <span className="text-ink-400">{icon}</span>}
      </div>
      <div className="mt-2 flex items-baseline gap-1.5">
        <span
          className={cn(
            'tnum font-mono text-[26px] leading-none font-semibold',
            tone === 'ok' && 'text-ok-400',
            tone === 'warn' && 'text-warn-400',
            tone === 'bad' && 'text-bad-400',
            !tone && 'text-ink-050',
          )}
        >
          {value}
        </span>
        {unit && <span className="text-[13px] text-ink-300">{unit}</span>}
      </div>
      {sub && <div className="mt-1.5 text-[12px] leading-snug text-ink-300">{sub}</div>}
    </div>
  )
}

/* ── Field ─────────────────────────────────────────────────────────────── */
export function Field({
  label, hint, htmlFor, children, error,
}: {
  label: string
  hint?: string
  htmlFor?: string
  children: ReactNode
  error?: string
}) {
  return (
    <div className="space-y-1.5">
      {/* Visible label with a real `for` — never a placeholder standing in for one. */}
      <label htmlFor={htmlFor} className="block text-[13px] font-medium text-ink-100">
        {label}
      </label>
      {children}
      {/* Error sits next to its field, not collected at the top of the form. */}
      {error ? (
        <p role="alert" className="text-[12px] text-bad-400">{error}</p>
      ) : hint ? (
        <p className="text-[12px] text-ink-400">{hint}</p>
      ) : null}
    </div>
  )
}

export const inputClass =
  'w-full h-11 rounded-lg bg-ink-900/80 border border-[--color-hairline-strong] px-3 ' +
  'text-sm text-ink-050 placeholder:text-ink-400 transition-colors duration-[--duration-fast] ' +
  'hover:border-ink-500 focus:border-beam-400 focus:outline-none focus:ring-2 focus:ring-beam-400/25'

/* ── Segmented control ─────────────────────────────────────────────────── */
export function Segmented<T extends string>({
  options, value, onChange, size = 'md', label,
}: {
  options: { value: T; label: string; icon?: ReactNode }[]
  value: T
  onChange: (v: T) => void
  size?: 'sm' | 'md'
  label: string
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="inline-flex items-center gap-0.5 rounded-lg border border-[--color-hairline] bg-ink-900/70 p-0.5"
    >
      {options.map((o) => {
        const active = o.value === value
        return (
          <button
            key={o.value}
            role="tab"
            aria-selected={active}
            onClick={() => onChange(o.value)}
            className={cn(
              'inline-flex cursor-pointer items-center gap-1.5 rounded-[7px] font-medium',
              'transition-all duration-[--duration-fast] ease-[--ease-out-expo]',
              size === 'sm' ? 'h-8 px-2.5 text-[12px]' : 'h-9 px-3 text-[13px]',
              active
                ? 'bg-beam-400/15 text-beam-200 shadow-[inset_0_0_0_1px_rgba(34,211,238,0.3)]'
                : 'text-ink-300 hover:text-ink-100 hover:bg-ink-800',
            )}
          >
            {o.icon}
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

/* ── Table ─────────────────────────────────────────────────────────────── */
export function Table({ head, children, className }: { head: ReactNode[]; children: ReactNode; className?: string }) {
  return (
    <div className={cn('overflow-x-auto', className)}>
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-[--color-hairline]">
            {head.map((h, i) => (
              <th
                key={i}
                scope="col"
                className={cn(
                  'label-eyebrow py-2 pr-4 text-left font-medium whitespace-nowrap',
                  i === 0 && 'pl-1',
                )}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  )
}

export function Tr({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <tr
      className={cn(
        'border-b border-[--color-hairline] last:border-0',
        'transition-colors duration-[--duration-fast] hover:bg-ink-800/60',
        className,
      )}
    >
      {children}
    </tr>
  )
}

export function Td({
  children, mono, className, align = 'left',
}: {
  children: ReactNode
  mono?: boolean
  className?: string
  align?: 'left' | 'right' | 'center'
}) {
  return (
    <td
      className={cn(
        'py-2.5 pr-4 first:pl-1 align-middle',
        mono && 'tnum font-mono text-[13px]',
        align === 'right' && 'text-right',
        align === 'center' && 'text-center',
        className,
      )}
    >
      {children}
    </td>
  )
}

/* ── Misc ──────────────────────────────────────────────────────────────── */
export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('skeleton rounded-lg', className)} aria-hidden />
}

export function EmptyState({ icon, title, body }: { icon?: ReactNode; title: string; body?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      {icon && <div className="text-ink-400">{icon}</div>}
      <p className="text-sm font-medium text-ink-100">{title}</p>
      {body && <p className="max-w-sm text-[13px] text-ink-400">{body}</p>}
    </div>
  )
}

export function Callout({
  tone = 'info', title, children, icon,
}: {
  tone?: 'info' | 'warn' | 'bad' | 'ok'
  title?: string
  children: ReactNode
  icon?: ReactNode
}) {
  const tones = {
    info: 'border-beam-500/30 bg-beam-500/[0.07]',
    warn: 'border-warn-500/30 bg-warn-500/[0.07]',
    bad: 'border-bad-500/30 bg-bad-500/[0.07]',
    ok: 'border-ok-500/30 bg-ok-500/[0.07]',
  }
  const text = { info: 'text-beam-300', warn: 'text-warn-400', bad: 'text-bad-400', ok: 'text-ok-400' }
  return (
    <div className={cn('rounded-xl border p-4', tones[tone])}>
      <div className="flex gap-3">
        {icon && <div className={cn('mt-0.5 shrink-0', text[tone])}>{icon}</div>}
        <div className="min-w-0 space-y-1">
          {title && <p className={cn('text-[13px] font-semibold', text[tone])}>{title}</p>}
          <div className="text-[13px] leading-relaxed text-ink-100 text-pretty">{children}</div>
        </div>
      </div>
    </div>
  )
}

/** Live-status dot with an accessible text label — never colour alone. */
export function StatusDot({ status }: { status: string }) {
  const map: Record<string, { tone: string; label: string }> = {
    online: { tone: 'bg-ok-400', label: 'Online' },
    degraded: { tone: 'bg-warn-400', label: 'Degraded' },
    offline: { tone: 'bg-bad-400', label: 'Offline' },
    maintenance: { tone: 'bg-beam-300', label: 'Maintenance' },
  }
  const s = map[status] ?? { tone: 'bg-ink-400', label: status }
  return (
    <span className="inline-flex items-center gap-1.5 text-[12px] text-ink-100">
      <span
        className={cn('size-2 rounded-full', s.tone, status === 'online' && 'animate-pulse-ring')}
        aria-hidden
      />
      {s.label}
    </span>
  )
}

export function Tooltip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="group/tt relative inline-flex">
      {children}
      <span
        role="tooltip"
        className={cn(
          'pointer-events-none absolute bottom-full left-1/2 z-50 mb-2 hidden -translate-x-1/2',
          'rounded-lg border border-[--color-hairline-strong] bg-ink-950/95 px-2.5 py-1.5',
          'text-[12px] leading-snug font-normal text-ink-100 shadow-xl backdrop-blur',
          'w-max max-w-[16rem] whitespace-normal group-hover/tt:block',
        )}
      >
        {label}
      </span>
    </span>
  )
}

import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * Concentration formatting.
 *
 * The suite spans single ppm (H2S) to percent-level (CO2), so a fixed decimal
 * count is wrong at one end or the other: "0 ppm" for 0.4 ppm of H2S hides a
 * reading that matters, and "68432.19 ppm" of CO2 is noise pretending to be
 * precision. Significant figures scale with magnitude instead.
 */
export function ppm(value: number | null | undefined, opts: { unit?: boolean } = {}) {
  if (value == null || Number.isNaN(value)) return '—'
  const u = opts.unit === false ? '' : ' ppm'
  const a = Math.abs(value)
  if (a >= 10000) return `${(value / 1000).toFixed(1)}k${u}`
  if (a >= 100) return `${value.toFixed(0)}${u}`
  if (a >= 10) return `${value.toFixed(1)}${u}`
  if (a >= 1) return `${value.toFixed(2)}${u}`
  if (a === 0) return `0${u}`
  return `${value.toFixed(2)}${u}`
}

/** CO2 and other percent-level species read better as % volume. */
export function ppmOrPct(value: number, gas: string) {
  if (gas === 'CO2' && value >= 5000) return `${(value / 10000).toFixed(2)}%`
  return ppm(value)
}

export function num(value: number | null | undefined, digits = 1) {
  if (value == null || Number.isNaN(value)) return '—'
  return value.toLocaleString(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
}

export function pct(value: number | null | undefined, digits = 1) {
  if (value == null || Number.isNaN(value)) return '—'
  return `${(value * 100).toFixed(digits)}%`
}

export function compact(n: number) {
  return Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n)
}

export function timeAgo(iso: string) {
  const then = new Date(iso.endsWith('Z') || iso.includes('+') ? iso : `${iso}Z`).getTime()
  const secs = Math.max(0, (Date.now() - then) / 1000)
  if (secs < 60) return `${Math.round(secs)}s ago`
  if (secs < 3600) return `${Math.round(secs / 60)}m ago`
  if (secs < 86400) return `${Math.round(secs / 3600)}h ago`
  return `${Math.round(secs / 86400)}d ago`
}

export function dateTime(iso: string) {
  const d = new Date(iso.endsWith('Z') || iso.includes('+') ? iso : `${iso}Z`)
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function dateOnly(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

/** Subscript digits so chemical formulae render correctly without markup. */
export function formula(gas: string) {
  return gas.replace(/(\d+)/g, (d) => String.fromCharCode(...[...d].map((c) => 0x2080 + +c)))
}

export function severityTone(s: string) {
  return s === 'urgent' || s === 'critical'
    ? 'bad'
    : s === 'advisory' || s === 'warning'
      ? 'warn'
      : 'info'
}

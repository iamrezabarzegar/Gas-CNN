/**
 * Chart primitives — hand-built SVG.
 *
 * Built to the dataviz method: form chosen by the data's job, colour assigned by
 * role (the 8-species categorical palette is validated for CVD separation and
 * lightness band against the dark surface), thin marks, recessive grid, a hover
 * layer on every plotted form, and identity never carried by colour alone —
 * every series is labelled as well as coloured.
 *
 * One axis, always. Where two quantities of different scale need comparing
 * (concentration against excess O2, say) they get two stacked charts sharing an
 * x-domain rather than a second y-axis.
 */
import { Fragment, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/lib/format'

const GRID = 'rgba(139,154,180,0.10)'
const AXIS = 'rgba(139,154,180,0.30)'
const TICK = '#6B7C9E'

export interface Series {
  key: string
  label: string
  color: string
  points: { x: number; y: number }[]
  dashed?: boolean
}

function niceTicks(min: number, max: number, count = 5): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || min === max) {
    return [min || 0, (min || 0) + 1]
  }
  const raw = (max - min) / count
  const mag = Math.pow(10, Math.floor(Math.log10(raw)))
  const norm = raw / mag
  const step = (norm >= 7.5 ? 10 : norm >= 3.5 ? 5 : norm >= 1.5 ? 2 : 1) * mag
  const start = Math.ceil(min / step) * step
  const out: number[] = []
  for (let v = start; v <= max + step * 0.001; v += step) out.push(+v.toFixed(10))
  return out
}

/* ── Line / area chart ─────────────────────────────────────────────────── */
export function LineChart({
  series, height = 260, yLabel, xFormat, yFormat, area, limits, className, xLabelEvery = 6,
}: {
  series: Series[]
  height?: number
  yLabel?: string
  xFormat?: (x: number) => string
  yFormat?: (y: number) => string
  area?: boolean
  limits?: { value: number; label: string; color?: string }[]
  className?: string
  xLabelEvery?: number
}) {
  const uid = useId().replace(/:/g, '')
  const ref = useRef<SVGSVGElement>(null)
  const [hover, setHover] = useState<number | null>(null)
  const W = 900
  const H = height
  const M = { t: 14, r: 16, b: 30, l: 56 }

  const live = series.filter((s) => s.points.length > 0)
  const domain = useMemo(() => {
    if (!live.length) return { x0: 0, x1: 1, y0: 0, y1: 1 }
    const xs = live.flatMap((s) => s.points.map((p) => p.x))
    const ys = live.flatMap((s) => s.points.map((p) => p.y))
    const limitYs = limits?.map((l) => l.value) ?? []
    const y1 = Math.max(...ys, ...limitYs)
    const y0 = Math.min(...ys, 0)
    const pad = (y1 - y0) * 0.12 || 1
    return { x0: Math.min(...xs), x1: Math.max(...xs), y0, y1: y1 + pad }
  }, [live, limits])

  const sx = (x: number) =>
    M.l + ((x - domain.x0) / (domain.x1 - domain.x0 || 1)) * (W - M.l - M.r)
  const sy = (y: number) =>
    H - M.b - ((y - domain.y0) / (domain.y1 - domain.y0 || 1)) * (H - M.t - M.b)

  const yTicks = niceTicks(domain.y0, domain.y1, 5)
  const xs = live[0]?.points.map((p) => p.x) ?? []

  function onMove(e: React.PointerEvent<SVGSVGElement>) {
    const svg = ref.current
    if (!svg || !xs.length) return
    const rect = svg.getBoundingClientRect()
    const px = ((e.clientX - rect.left) / rect.width) * W
    const xv = domain.x0 + ((px - M.l) / (W - M.l - M.r)) * (domain.x1 - domain.x0)
    let best = 0
    let bd = Infinity
    xs.forEach((x, i) => {
      const d = Math.abs(x - xv)
      if (d < bd) { bd = d; best = i }
    })
    setHover(best)
  }

  const hx = hover != null && xs[hover] != null ? sx(xs[hover]) : null

  return (
    <div className={cn('w-full', className)}>
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        className="w-full touch-none"
        style={{ height }}
        role="img"
        aria-label={`${yLabel ?? 'Value'} over time for ${live.map((s) => s.label).join(', ')}`}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          {live.map((s) => (
            <linearGradient key={s.key} id={`g-${uid}-${s.key}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={s.color} stopOpacity="0.26" />
              <stop offset="100%" stopColor={s.color} stopOpacity="0" />
            </linearGradient>
          ))}
        </defs>

        {/* Recessive grid — present for reading values, never competing with the marks */}
        {yTicks.map((t) => (
          <line key={t} x1={M.l} x2={W - M.r} y1={sy(t)} y2={sy(t)} stroke={GRID} strokeWidth="1" />
        ))}
        <line x1={M.l} x2={W - M.r} y1={H - M.b} y2={H - M.b} stroke={AXIS} strokeWidth="1" />

        {yTicks.map((t) => (
          <text
            key={t} x={M.l - 8} y={sy(t) + 4} textAnchor="end"
            fill={TICK} fontSize="11" fontFamily="var(--font-mono)"
          >
            {yFormat ? yFormat(t) : t}
          </text>
        ))}
        {xs.map((x, i) =>
          i % Math.max(1, Math.round(xs.length / xLabelEvery)) === 0 ? (
            <text
              key={i} x={sx(x)} y={H - M.b + 17} textAnchor="middle"
              fill={TICK} fontSize="11" fontFamily="var(--font-mono)"
            >
              {xFormat ? xFormat(x) : x}
            </text>
          ) : null,
        )}

        {/* Threshold lines carry a label, so the rule is never an unexplained mark */}
        {limits?.map((l) => (
          <g key={l.label}>
            <line
              x1={M.l} x2={W - M.r} y1={sy(l.value)} y2={sy(l.value)}
              stroke={l.color ?? '#F59E0B'} strokeWidth="1.5" strokeDasharray="5 4" opacity="0.75"
            />
            <text
              x={W - M.r - 4} y={sy(l.value) - 5} textAnchor="end"
              fill={l.color ?? '#F59E0B'} fontSize="10.5" fontFamily="var(--font-mono)"
            >
              {l.label}
            </text>
          </g>
        ))}

        {live.map((s) => {
          const d = s.points.map((p, i) => `${i ? 'L' : 'M'}${sx(p.x)},${sy(p.y)}`).join('')
          return (
            <g key={s.key}>
              {area && (
                <path
                  d={`${d}L${sx(s.points.at(-1)!.x)},${sy(domain.y0)}L${sx(s.points[0].x)},${sy(domain.y0)}Z`}
                  fill={`url(#g-${uid}-${s.key})`}
                />
              )}
              <path
                d={d} fill="none" stroke={s.color} strokeWidth="2"
                strokeLinejoin="round" strokeLinecap="round"
                strokeDasharray={s.dashed ? '6 4' : undefined}
              />
            </g>
          )
        })}

        {/* Crosshair + markers. A 2px surface ring keeps overlapping dots readable. */}
        {hx != null && (
          <g pointerEvents="none">
            <line x1={hx} x2={hx} y1={M.t} y2={H - M.b} stroke="rgba(34,211,238,0.5)" strokeWidth="1" />
            {live.map((s) => {
              const p = s.points[hover!]
              return p ? (
                <circle
                  key={s.key} cx={sx(p.x)} cy={sy(p.y)} r="4.5"
                  fill={s.color} stroke="#0D1220" strokeWidth="2"
                />
              ) : null
            })}
          </g>
        )}
      </svg>

      {/* Tooltip in HTML rather than SVG — real text wrapping, real fonts */}
      {hover != null && live.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-[--color-hairline] bg-ink-900/80 px-3 py-2">
          <span className="tnum font-mono text-[11px] text-ink-300">
            {xFormat ? xFormat(xs[hover]) : xs[hover]}
          </span>
          {live.map((s) => (
            <span key={s.key} className="inline-flex items-center gap-1.5 text-[12px]">
              <span className="size-2 rounded-[2px]" style={{ background: s.color }} aria-hidden />
              <span className="text-ink-300">{s.label}</span>
              <span className="tnum font-mono font-medium text-ink-050">
                {yFormat ? yFormat(s.points[hover]?.y ?? 0) : (s.points[hover]?.y ?? 0).toFixed(1)}
              </span>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

/* ── Legend ────────────────────────────────────────────────────────────── */
export function Legend({
  items, active, onToggle,
}: {
  items: { key: string; label: string; color: string }[]
  active?: Set<string>
  onToggle?: (k: string) => void
}) {
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
      {items.map((i) => {
        const on = !active || active.has(i.key)
        const Tag = onToggle ? 'button' : 'span'
        return (
          <li key={i.key}>
            <Tag
              {...(onToggle
                ? { onClick: () => onToggle(i.key), 'aria-pressed': on, type: 'button' as const }
                : {})}
              className={cn(
                'inline-flex items-center gap-1.5 text-[12px] transition-opacity duration-[--duration-fast]',
                // Toggling a series is a real control, so it gets a real touch
                // target — 44px tall even though the label itself is 19px.
                onToggle && 'min-h-11 cursor-pointer px-1 hover:opacity-100',
                on ? 'opacity-100' : 'opacity-35',
              )}
            >
              <span className="size-2.5 rounded-[3px]" style={{ background: i.color }} aria-hidden />
              <span className="text-ink-100">{i.label}</span>
            </Tag>
          </li>
        )
      })}
    </ul>
  )
}

/* ── Sparkline ─────────────────────────────────────────────────────────── */
export function Sparkline({
  values, color, width = 110, height = 30, limit,
}: {
  values: number[]
  color: string
  width?: number
  height?: number
  limit?: number | null
}) {
  if (values.length < 2) return <div style={{ width, height }} aria-hidden />
  const min = Math.min(...values, limit ?? Infinity)
  const max = Math.max(...values, limit ?? -Infinity)
  const span = max - min || 1
  const sx = (i: number) => (i / (values.length - 1)) * width
  const sy = (v: number) => height - 2 - ((v - min) / span) * (height - 4)
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${sx(i).toFixed(1)},${sy(v).toFixed(1)}`).join('')
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden className="overflow-visible">
      {limit != null && (
        <line x1="0" x2={width} y1={sy(limit)} y2={sy(limit)} stroke="#F59E0B" strokeWidth="1" strokeDasharray="3 3" opacity="0.6" />
      )}
      <path d={d} fill="none" stroke={color} strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={sx(values.length - 1)} cy={sy(values.at(-1)!)} r="2.5" fill={color} />
    </svg>
  )
}

/* ── Horizontal bars ───────────────────────────────────────────────────── */
export function BarRows({
  rows, format, max: forcedMax,
}: {
  rows: { key: string; label: string; value: number; color: string; sub?: string }[]
  format?: (v: number) => string
  max?: number
}) {
  const max = forcedMax ?? Math.max(...rows.map((r) => r.value), 1e-9)
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => (
        <li key={r.key} className="grid grid-cols-[auto_1fr_auto] items-center gap-3">
          <span className="w-14 shrink-0 font-mono text-[12px] text-ink-100">{r.label}</span>
          <span className="relative h-2.5 overflow-hidden rounded-full bg-ink-750">
            <span
              className="absolute inset-y-0 left-0 rounded-full transition-[width] duration-[--duration-slow] ease-[--ease-out-expo]"
              style={{ width: `${Math.max(1.5, (r.value / max) * 100)}%`, background: r.color }}
            />
          </span>
          <span className="tnum w-20 shrink-0 text-right font-mono text-[12px] text-ink-050">
            {format ? format(r.value) : r.value.toFixed(1)}
          </span>
        </li>
      ))}
    </ul>
  )
}

/* ── Confusion matrix ──────────────────────────────────────────────────── */
export function ConfusionMatrix({
  labels, matrix,
}: {
  labels: string[]
  matrix: number[][]
}) {
  const [hover, setHover] = useState<[number, number] | null>(null)
  const rowTotals = matrix.map((r) => r.reduce((a, b) => a + b, 0))
  return (
    <div className="overflow-x-auto">
      <div className="inline-block min-w-full">
        <div
          className="grid gap-[2px]"
          style={{ gridTemplateColumns: `56px repeat(${labels.length}, minmax(34px, 1fr))` }}
        >
          <div />
          {labels.map((l) => (
            <div key={l} className="pb-1 text-center font-mono text-[10px] text-ink-300">{l}</div>
          ))}
          {matrix.map((row, i) => (
            // Keyed Fragment: the row label and its cells are siblings of one grid,
            // so they cannot be wrapped in a div without breaking the layout — and a
            // bare <> carries no key, which React warns about on every render.
            <Fragment key={`row-${i}`}>
              <div className="flex items-center justify-end pr-2 font-mono text-[10px] text-ink-300">
                {labels[i]}
              </div>
              {row.map((v, j) => {
                const frac = rowTotals[i] ? v / rowTotals[i] : 0
                const correct = i === j
                const on = hover?.[0] === i && hover?.[1] === j
                return (
                  <div
                    key={`${i}-${j}`}
                    onMouseEnter={() => setHover([i, j])}
                    onMouseLeave={() => setHover(null)}
                    title={`true ${labels[i]} → predicted ${labels[j]}: ${v} (${(frac * 100).toFixed(1)}%)`}
                    className={cn(
                      'tnum flex aspect-square items-center justify-center rounded-[3px]',
                      'font-mono text-[10px] transition-transform duration-[--duration-fast]',
                      on && 'scale-110 ring-1 ring-beam-400',
                      frac > 0.5 ? 'text-ink-950' : 'text-ink-100',
                    )}
                    style={{
                      // Sequential single-hue ramp: correct cells green, errors red.
                      // Two hues here encode a category (right vs wrong), not a scale.
                      background: correct
                        ? `rgba(34,197,94,${0.10 + frac * 0.85})`
                        : v === 0
                          ? 'rgba(139,154,180,0.05)'
                          : `rgba(239,68,68,${0.12 + frac * 0.8})`,
                    }}
                  >
                    {v || ''}
                  </div>
                )
              })}
            </Fragment>
          ))}
        </div>
        <p className="mt-3 text-[11px] text-ink-400">
          Rows are the true dominant species, columns the predicted one. The diagonal is correct;
          everything off it is a confusion, and the cell that matters most is CO against CO₂.
        </p>
      </div>
    </div>
  )
}

/* ── Parity plot ───────────────────────────────────────────────────────── */
export function ParityPlot({
  points, color, label, unit = 'ppm', height = 260,
}: {
  points: [number, number][]
  color: string
  label: string
  unit?: string
  height?: number
}) {
  const W = 420
  const H = height
  const M = { t: 12, r: 14, b: 34, l: 52 }
  if (!points.length) {
    return <div className="flex h-40 items-center justify-center text-[13px] text-ink-400">No samples</div>
  }
  const all = points.flat()
  const hi = Math.max(...all) * 1.06 || 1
  const sx = (v: number) => M.l + (v / hi) * (W - M.l - M.r)
  const sy = (v: number) => H - M.b - (v / hi) * (H - M.t - M.b)
  const ticks = niceTicks(0, hi, 4)
  const fmt = (v: number) => (v >= 10000 ? `${(v / 1000).toFixed(0)}k` : v >= 100 ? v.toFixed(0) : v.toFixed(1))

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ height }} role="img"
      aria-label={`Predicted versus reference ${label} concentration`}>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={M.l} x2={W - M.r} y1={sy(t)} y2={sy(t)} stroke={GRID} />
          <text x={M.l - 7} y={sy(t) + 4} textAnchor="end" fill={TICK} fontSize="10" fontFamily="var(--font-mono)">
            {fmt(t)}
          </text>
          <text x={sx(t)} y={H - M.b + 15} textAnchor="middle" fill={TICK} fontSize="10" fontFamily="var(--font-mono)">
            {fmt(t)}
          </text>
        </g>
      ))}
      {/* Perfect-agreement diagonal: the reference the scatter is read against */}
      <line x1={sx(0)} y1={sy(0)} x2={sx(hi)} y2={sy(hi)} stroke={AXIS} strokeWidth="1.5" strokeDasharray="5 4" />
      <text x={sx(hi) - 6} y={sy(hi) + 14} textAnchor="end" fill={TICK} fontSize="10" fontFamily="var(--font-mono)">
        y = x
      </text>
      {points.map(([t, p], i) => (
        <circle key={i} cx={sx(t)} cy={sy(p)} r="3" fill={color} fillOpacity="0.55"
          stroke={color} strokeWidth="0.75" />
      ))}
      <text x={W / 2} y={H - 3} textAnchor="middle" fill={TICK} fontSize="10.5">
        Reference analyzer ({unit})
      </text>
      <text x={11} y={H / 2} textAnchor="middle" fill={TICK} fontSize="10.5"
        transform={`rotate(-90 11 ${H / 2})`}>
        CNN estimate ({unit})
      </text>
    </svg>
  )
}

/* ── Spectral signature chart ──────────────────────────────────────────── */
export function SpectrumChart({
  bands, gases, active, height = 300,
}: {
  bands: { key: string; centerUm: number; fwhmUm: number; purpose: string }[]
  gases: { key: string; color: string; absorptivity: Record<string, number> }[]
  active: Set<string>
  height?: number
}) {
  const W = 900
  const H = height
  const M = { t: 18, r: 18, b: 42, l: 56 }
  const lo = 3.0
  const hi = 11.2
  const sx = (um: number) => M.l + ((um - lo) / (hi - lo)) * (W - M.l - M.r)

  const shown = gases.filter((g) => active.has(g.key))
  // Log scale: absorptivities span four orders of magnitude, so a linear axis
  // renders every trace species as a flat line on the floor.
  const maxA = Math.max(...shown.flatMap((g) => Object.values(g.absorptivity)), 1e-6)
  const minA = 1e-6
  const sy = (a: number) => {
    const t = (Math.log10(Math.max(a, minA)) - Math.log10(minA)) / (Math.log10(maxA) - Math.log10(minA))
    return H - M.b - t * (H - M.t - M.b)
  }

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ height }} role="img"
      aria-label="Infrared absorptivity of each gas across the eight filter bands">
      {/* Filter passbands as vertical zones — the physical channels of the camera */}
      {bands.map((b) => {
        const x0 = sx(b.centerUm - b.fwhmUm * 1.6)
        const x1 = sx(b.centerUm + b.fwhmUm * 1.6)
        return (
          <g key={b.key}>
            <rect x={x0} y={M.t} width={Math.max(x1 - x0, 2.5)} height={H - M.t - M.b}
              fill="rgba(34,211,238,0.09)" stroke="rgba(34,211,238,0.24)" strokeWidth="0.75" />
            <text x={(x0 + x1) / 2} y={M.t - 5} textAnchor="middle" fill="#67E8F9"
              fontSize="9.5" fontFamily="var(--font-mono)">
              {b.key}
            </text>
          </g>
        )
      })}
      <line x1={M.l} x2={W - M.r} y1={H - M.b} y2={H - M.b} stroke={AXIS} />
      {[3, 4, 5, 6, 7, 8, 9, 10, 11].map((um) => (
        <text key={um} x={sx(um)} y={H - M.b + 16} textAnchor="middle" fill={TICK}
          fontSize="10.5" fontFamily="var(--font-mono)">
          {um}
        </text>
      ))}
      <text x={W / 2} y={H - 6} textAnchor="middle" fill={TICK} fontSize="11">
        Wavelength (μm)
      </text>
      <text x={13} y={H / 2} textAnchor="middle" fill={TICK} fontSize="11"
        transform={`rotate(-90 13 ${H / 2})`}>
        Absorptivity (ppm·m)⁻¹ — log
      </text>

      {shown.map((g) => {
        const pts = bands.map((b) => ({ x: sx(b.centerUm), y: sy(g.absorptivity[b.key] ?? 0) }))
        const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p.x},${p.y}`).join('')
        return (
          <g key={g.key}>
            <path d={d} fill="none" stroke={g.color} strokeWidth="2" strokeLinejoin="round" opacity="0.92" />
            {pts.map((p, i) => (
              <circle key={i} cx={p.x} cy={p.y} r="3.5" fill={g.color} stroke="#0D1220" strokeWidth="1.5" />
            ))}
          </g>
        )
      })}
    </svg>
  )
}

/* ── Meter ─────────────────────────────────────────────────────────────── */
export function Meter({
  value, max, thresholds, label, format,
}: {
  value: number
  max: number
  thresholds?: { warn?: number | null; crit?: number | null }
  label?: ReactNode
  format?: (v: number) => string
}) {
  const pct = Math.min(100, Math.max(0, (value / (max || 1)) * 100))
  const crit = thresholds?.crit
  const warn = thresholds?.warn
  const tone =
    crit != null && value >= crit ? '#EF4444' : warn != null && value >= warn ? '#F59E0B' : '#22C55E'
  return (
    <div className="space-y-1">
      {label && <div className="flex items-baseline justify-between gap-2 text-[12px]">{label}</div>}
      <div className="relative h-2 overflow-hidden rounded-full bg-ink-750">
        <div
          className="absolute inset-y-0 left-0 rounded-full transition-[width] duration-[--duration-base] ease-[--ease-out-expo]"
          style={{ width: `${pct}%`, background: tone }}
        />
        {warn != null && (
          <span className="absolute inset-y-0 w-px bg-warn-400/70" style={{ left: `${(warn / max) * 100}%` }} aria-hidden />
        )}
        {crit != null && (
          <span className="absolute inset-y-0 w-px bg-bad-400/80" style={{ left: `${(crit / max) * 100}%` }} aria-hidden />
        )}
      </div>
    </div>
  )
}

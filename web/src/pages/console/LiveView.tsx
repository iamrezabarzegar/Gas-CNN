import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity, AlertTriangle, Crosshair, Eye, EyeOff, Info, Pause, Play, Thermometer, WifiOff,
} from 'lucide-react'
import { Badge, Button, Callout, Panel, Segmented, Stat, Tooltip } from '@/components/ui'
import { Sparkline } from '@/components/charts'
import { useLive, useHistory } from '@/lib/useLive'
import { useUi } from '@/lib/store'
import { cn, formula, ppm, ppmOrPct } from '@/lib/format'
import { gasRamp, inferno, paintGrayscale, rampCss } from '@/lib/colormap'
import type { LiveFrame } from '@/lib/api'

/* ── Composited camera view ────────────────────────────────────────────── */
function FrameCanvas({
  frame, overlay, showReticle,
}: {
  frame: LiveFrame
  overlay: string | null
  showReticle: boolean
}) {
  const base = useRef<HTMLCanvasElement>(null)
  const over = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const c = base.current
    if (!c) return
    const { width, height, data } = frame.thermal
    c.width = width
    c.height = height
    c.getContext('2d')?.putImageData(paintGrayscale(data, width, height, inferno), 0, 0)
  }, [frame])

  useEffect(() => {
    const c = over.current
    if (!c) return
    const ctx = c.getContext('2d')
    if (!ctx) return
    const res = frame.overlays.resolution
    c.width = res
    c.height = res
    ctx.clearRect(0, 0, res, res)
    if (!overlay) return
    const g = frame.gases.find((x) => x.gas === overlay)
    const map = frame.overlays.gases[overlay]
    if (!g || !map) return
    // alphaFloor keeps the low tail transparent so the thermal scene stays visible
    // underneath — an opaque wash would hide the very structure the overlay is for.
    ctx.putImageData(
      paintGrayscale(map.data, res, res, gasRamp(g.color), { alphaFloor: 0.28, gamma: 0.8 }),
      0, 0,
    )
  }, [frame, overlay])

  return (
    <div className="relative aspect-square overflow-hidden rounded-xl bg-ink-950">
      <canvas
        ref={base}
        className="absolute inset-0 h-full w-full"
        style={{ imageRendering: 'pixelated' }}
        aria-label="Infrared camera frame, false-coloured by apparent temperature"
        role="img"
      />
      <canvas
        ref={over}
        className="absolute inset-0 h-full w-full mix-blend-screen transition-opacity duration-[--duration-base]"
        style={{ imageRendering: 'auto', opacity: overlay ? 0.92 : 0 }}
        aria-hidden
      />
      {showReticle && (
        <svg className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
          <defs>
            <pattern id="lv-grid" width="12.5%" height="12.5%" patternUnits="userSpaceOnUse">
              <path d="M 999 0 L 0 0 0 999" fill="none" stroke="rgba(34,211,238,0.10)" strokeWidth="1" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#lv-grid)" />
          <line x1="50%" y1="46%" x2="50%" y2="54%" stroke="rgba(34,211,238,0.45)" strokeWidth="1" />
          <line x1="46%" y1="50%" x2="54%" y2="50%" stroke="rgba(34,211,238,0.45)" strokeWidth="1" />
        </svg>
      )}
      {showReticle && (
        <>
          <span className="pointer-events-none absolute top-2.5 left-2.5 size-5 border-t-2 border-l-2 border-beam-400/55" aria-hidden />
          <span className="pointer-events-none absolute top-2.5 right-2.5 size-5 border-t-2 border-r-2 border-beam-400/55" aria-hidden />
          <span className="pointer-events-none absolute bottom-2.5 left-2.5 size-5 border-b-2 border-l-2 border-beam-400/55" aria-hidden />
          <span className="pointer-events-none absolute right-2.5 bottom-2.5 size-5 border-r-2 border-b-2 border-beam-400/55" aria-hidden />
        </>
      )}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 bg-gradient-to-t from-ink-950/85 to-transparent p-3">
        <span className="font-mono text-[10.5px] text-ink-200">
          frame {frame.frame} · {frame.thermal.width}×{frame.thermal.height}
        </span>
        <span className="font-mono text-[10.5px] text-ink-200">
          {frame.thermal.minK.toFixed(1)}–{frame.thermal.maxK.toFixed(1)} K
        </span>
      </div>
    </div>
  )
}

/* ═════════════════════════════════════════════════════════════════════════ */
export default function LiveView() {
  const { scenario } = useUi()
  const { frame, connected, paused, setPaused } = useLive(scenario)
  const history = useHistory(frame)
  const [overlay, setOverlay] = useState<string | null>('CO')
  const [reticle, setReticle] = useState(true)

  const contrastLow = frame ? Math.abs(frame.diagnostics.thermalContrastK) < 2.5 : false
  const ood = frame?.diagnostics.oodScore ?? 0

  if (!frame) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3">
        {connected ? (
          <>
            <div className="size-8 animate-spin rounded-full border-2 border-ink-600 border-t-beam-400" />
            <p className="label-eyebrow">Waiting for first frame</p>
          </>
        ) : (
          <>
            <WifiOff className="size-8 text-ink-400" />
            <p className="text-[14px] text-ink-200">Connecting to the inference stream…</p>
            <p className="max-w-sm text-center text-[12.5px] text-ink-400">
              The API must be running on port 8000 with a trained model in <code>artifacts/</code>.
            </p>
          </>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* ── Header ──────────────────────────────────────────────────── */}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="label-eyebrow mb-1">Live view</div>
          <h1 className="text-2xl font-semibold text-ink-050">{frame.scenario.label}</h1>
          <p className="mt-1 max-w-2xl text-[14px] text-ink-300 text-pretty">
            {frame.scenario.description}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={connected ? 'ok' : 'bad'} dot>
            {connected ? 'streaming 8 Hz' : 'disconnected'}
          </Badge>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setPaused(!paused)}
            icon={paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
          >
            {paused ? 'Resume' : 'Pause'}
          </Button>
        </div>
      </header>

      {/* Physics guard: this must be impossible to miss, because a low reading
          here means nothing at all. */}
      {contrastLow && (
        <Callout tone="warn" title="Thermal contrast near zero — readings are not evidence"
          icon={<Thermometer className="size-4" />}>
          Gas and background are within {Math.abs(frame.diagnostics.thermalContrastK).toFixed(1)} K
          of each other. The measured signal scales with the radiance difference between them, so at
          zero contrast it vanishes for <em>any</em> concentration. Low numbers below are the physics
          erasing the gas, not a clean stack. Fall back to the fused point sensors.
        </Callout>
      )}
      {ood > 1 && !contrastLow && (
        <Callout tone="bad" title="Out-of-distribution — live conditions unlike the calibration set"
          icon={<AlertTriangle className="size-4" />}>
          The detector scores {ood.toFixed(2)} against a calibration 99th percentile of 1.00.
          Estimates in this state are extrapolation. Automated advisories are suspended.
        </Callout>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
        {/* ── Camera ────────────────────────────────────────────────── */}
        <Panel
          eyebrow="Camera feed"
          title="Spatial concentration overlay"
          action={
            <Segmented
              label="Reticle"
              size="sm"
              value={reticle ? 'on' : 'off'}
              onChange={(v) => setReticle(v === 'on')}
              options={[
                { value: 'on', label: 'Reticle', icon: <Crosshair className="size-3.5" /> },
                { value: 'off', label: 'Clean', icon: <Eye className="size-3.5" /> },
              ]}
            />
          }
        >
          <FrameCanvas frame={frame} overlay={overlay} showReticle={reticle} />

          <div className="mt-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => setOverlay(null)}
                className={cn(
                  'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-[12px] transition-colors',
                  overlay === null
                    ? 'border-beam-500/45 bg-beam-500/12 text-beam-200'
                    : 'border-[--color-hairline] text-ink-300 hover:text-ink-050',
                )}
              >
                <EyeOff className="size-3.5" aria-hidden /> Thermal only
              </button>
              {frame.gases.map((g) => (
                <button
                  key={g.gas}
                  onClick={() => setOverlay(g.gas === overlay ? null : g.gas)}
                  aria-pressed={g.gas === overlay}
                  className={cn(
                    'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-[12px] transition-colors',
                    g.gas === overlay
                      ? 'border-beam-500/45 bg-beam-500/12 text-ink-050'
                      : 'border-[--color-hairline] text-ink-300 hover:text-ink-050',
                  )}
                >
                  <span className="size-2 rounded-[2px]" style={{ background: g.color }} aria-hidden />
                  {formula(g.gas)}
                </button>
              ))}
            </div>

            {overlay && (
              <div className="flex items-center gap-3 rounded-lg border border-[--color-hairline] bg-ink-900/60 px-3 py-2">
                <span className="label-eyebrow shrink-0">{formula(overlay)} column</span>
                <div
                  className="h-2 flex-1 rounded-full"
                  style={{
                    background: rampCss(
                      gasRamp(frame.gases.find((g) => g.gas === overlay)!.color),
                    ),
                  }}
                  aria-hidden
                />
                <span className="tnum shrink-0 font-mono text-[11px] text-ink-200">
                  0 – {ppm(frame.overlays.gases[overlay]?.peakPpm)}
                </span>
              </div>
            )}

            <p className="text-[12px] leading-relaxed text-ink-400 text-pretty">
              The overlay is produced by the unmixing head, which is 1×1-convolutional and therefore
              runs at any resolution — trained on 32×32 chamber frames, evaluated here at{' '}
              {frame.overlays.resolution}×{frame.overlays.resolution}. This is the capability a
              point sensor structurally cannot have: it localises <em>where</em> in the frame the gas is.
            </p>
          </div>
        </Panel>

        {/* ── Readings ──────────────────────────────────────────────── */}
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat
              label="Thermal Δ"
              value={frame.diagnostics.thermalContrastK.toFixed(1)}
              unit="K"
              tone={contrastLow ? 'bad' : Math.abs(frame.diagnostics.thermalContrastK) < 6 ? 'warn' : 'ok'}
            />
            <Stat label="Excess O₂" value={frame.process.excessO2Pct.toFixed(1)} unit="%"
              sub="fused sensor" />
            <Stat label="Flue temp" value={frame.process.flueTempC.toFixed(0)} unit="°C" />
            <Stat label="OOD" value={ood.toFixed(2)} tone={ood > 1 ? 'bad' : ood > 0.7 ? 'warn' : 'ok'}
              sub="1.00 = p99" />
          </div>

          <Panel eyebrow="Real-time concentration" title="Per-gas estimate" bodyClass="p-0">
            <ul className="divide-y divide-[--color-hairline]">
              {frame.gases.map((g) => {
                const over = g.limitPpm != null && g.ppm > g.limitPpm
                const err = g.truthPpm > 1 ? ((g.ppm - g.truthPpm) / g.truthPpm) * 100 : null
                return (
                  <li key={g.gas} className="grid grid-cols-[auto_1fr_auto] items-center gap-3 px-5 py-2.5">
                    <span
                      className="size-2.5 shrink-0 rounded-[3px]"
                      style={{ background: g.color }}
                      aria-hidden
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[13px] font-medium text-ink-050">
                          {formula(g.gas)}
                        </span>
                        {/* Status is never colour-alone: it carries a word. */}
                        {over && <Badge tone="bad">over limit</Badge>}
                        {!g.detected && <Badge tone="neutral">not detected</Badge>}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 text-[11px] text-ink-400">
                        <span>conf {(g.confidence * 100).toFixed(0)}%</span>
                        <span aria-hidden>·</span>
                        <span>±{ppm(g.sigmaPpm, { unit: false })}</span>
                        {err != null && (
                          <>
                            <span aria-hidden>·</span>
                            <Tooltip label={`Ground truth from the simulator: ${ppm(g.truthPpm)}. Shown because in a real deployment you would not have it — here it makes the error measurable.`}>
                              <span className={cn(Math.abs(err) > 35 ? 'text-warn-400' : 'text-ink-400')}>
                                {err >= 0 ? '+' : ''}{err.toFixed(0)}% vs truth
                              </span>
                            </Tooltip>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      <Sparkline
                        values={history[g.gas] ?? []}
                        color={g.color}
                        limit={g.limitPpm}
                        width={72}
                        height={26}
                      />
                      <span className="tnum w-[4.6rem] text-right font-mono text-[14px] font-semibold text-ink-050">
                        {ppmOrPct(g.ppm, g.gas)}
                      </span>
                    </div>
                  </li>
                )
              })}
            </ul>
          </Panel>

          <Panel eyebrow="Excluded by physics" title="Oxygen — sourced elsewhere" dense>
            <div className="flex items-start gap-3 px-2 py-1">
              <span className="mt-0.5 size-2.5 shrink-0 rounded-[3px] bg-ink-300" aria-hidden />
              <div>
                <div className="flex items-baseline gap-2">
                  <span className="font-mono text-[13px] text-ink-050">O₂</span>
                  <span className="tnum font-mono text-[14px] font-semibold text-ink-050">
                    {frame.process.excessO2Pct.toFixed(1)}%
                  </span>
                  <Badge tone="neutral">electrochemical</Badge>
                </div>
                <p className="mt-1 text-[12px] leading-relaxed text-ink-400 text-pretty">
                  A homonuclear diatomic has no dipole-moment change on vibration, so O₂ is
                  IR-inactive and cannot be sensed optically at any concentration. It is measured by
                  a conventional point sensor and fused here — which is what makes the excess-air
                  advisories on the next page possible.
                </p>
              </div>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  )
}

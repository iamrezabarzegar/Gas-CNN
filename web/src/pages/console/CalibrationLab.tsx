import { useEffect, useMemo, useRef, useState } from 'react'
import { Beaker, FlaskConical, Info, Play, RotateCcw, Thermometer } from 'lucide-react'
import { Badge, Button, Callout, Panel, Segmented, Skeleton, Table, Td, Tooltip, Tr } from '@/components/ui'
import { api } from '@/lib/api'
import { cn, dateTime, formula, ppm } from '@/lib/format'
import { inferno, paintGrayscale, viridis } from '@/lib/colormap'

const GASES = ['CO', 'CO2', 'NO', 'NO2', 'SO2', 'CH4', 'NH3', 'H2S']
const BACKGROUNDS = [
  { key: 'painted_steel', label: 'Painted steel', eps: 0.92 },
  { key: 'refractory', label: 'Refractory brick', eps: 0.75 },
  { key: 'oxidised', label: 'Oxidised steel', eps: 0.61 },
  { key: 'bare_metal', label: 'Bare stainless', eps: 0.16 },
]

const PRESETS: { label: string; gases: Record<string, number>; dt: number; L: number; bg: string; water: number; why: string }[] = [
  { label: 'CO single', gases: { CO: 900 }, dt: 22, L: 1.0, bg: 'painted_steel', water: 0, why: 'The Phase 1 anchor: strong, well-separated band.' },
  { label: 'CO + CO₂ (CO₂-dominated)', gases: { CO: 200, CO2: 80000 }, dt: 22, L: 1.0, bg: 'painted_steel', water: 0, why: 'The hardest recovery case — CO₂ bleeds into the CO channel.' },
  { label: 'Zero contrast', gases: { CO: 900, CO2: 60000 }, dt: 0, L: 1.0, bg: 'painted_steel', water: 0, why: 'Gas is present and physically invisible. Watch every estimate collapse.' },
  { label: 'Wet flue gas', gases: { CO2: 40000, NO2: 120 }, dt: 22, L: 1.0, bg: 'refractory', water: 22000, why: 'Water vapour interferes directly with the NO₂ band.' },
  { label: 'Trace H₂S', gases: { H2S: 60 }, dt: 30, L: 2.0, bg: 'painted_steel', water: 0, why: 'Weak absorber at long path — the acknowledged hard case.' },
  { label: 'Empty chamber', gases: {}, dt: 25, L: 1.0, bg: 'oxidised', water: 0, why: 'Strong thermal gradient, zero gas. The classic false positive.' },
]

function BandImage({ src, res, ramp, label, value }: { src: string; res: number; ramp: (t: number) => [number, number, number]; label: string; value?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current
    if (!c) return
    c.width = res
    c.height = res
    c.getContext('2d')?.putImageData(paintGrayscale(src, res, res, ramp), 0, 0)
  }, [src, res, ramp])
  return (
    <div className="space-y-1">
      <canvas
        ref={ref}
        className="aspect-square w-full rounded-lg border border-[--color-hairline]"
        style={{ imageRendering: 'pixelated' }}
        aria-label={`${label} band image`}
        role="img"
      />
      <div className="flex items-baseline justify-between gap-1">
        <span className="font-mono text-[10px] text-ink-400">{label}</span>
        {value && <span className="tnum font-mono text-[10px] text-ink-300">{value}</span>}
      </div>
    </div>
  )
}

export default function CalibrationLab() {
  const [gases, setGases] = useState<Record<string, number>>({ CO: 900 })
  const [pathLength, setPathLength] = useState(1.0)
  const [deltaT, setDeltaT] = useState(22)
  const [background, setBackground] = useState('painted_steel')
  const [water, setWater] = useState(0)
  const [view, setView] = useState<'opticalDepth' | 'corrected' | 'raw'>('opticalDepth')
  const [result, setResult] = useState<any>(null)
  const [busy, setBusy] = useState(false)
  const [runs, setRuns] = useState<any[]>([])

  useEffect(() => {
    api.get<any[]>('/api/calibration/runs').then((r) => setRuns(r.slice(0, 12))).catch(() => {})
  }, [])

  async function run() {
    setBusy(true)
    try {
      const r = await api.post<any>('/api/calibration/simulate', {
        gases, path_length_m: pathLength, delta_t_k: deltaT,
        background, water_vapour_ppm: water,
      })
      setResult(r)
    } catch {
      /* validation errors surface as a 400; the form constrains inputs already */
    } finally {
      setBusy(false)
    }
  }

  // Run once on mount so the page is never an empty form.
  useEffect(() => { void run() }, [])

  function applyPreset(p: (typeof PRESETS)[number]) {
    setGases(p.gases)
    setDeltaT(p.dt)
    setPathLength(p.L)
    setBackground(p.bg)
    setWater(p.water)
  }

  const active = Object.entries(gases).filter(([, v]) => v > 0)
  const ramp = view === 'opticalDepth' ? viridis : inferno

  return (
    <div className="space-y-6">
      <header>
        <div className="label-eyebrow mb-1">Calibration lab</div>
        <h1 className="text-2xl font-semibold text-ink-050">The gas chamber, as an interactive rig</h1>
        <p className="mt-1 max-w-3xl text-[14px] text-ink-300 text-pretty">
          Set a mixture, a path length, a thermal contrast and a background coupon. The chamber is
          rendered through the radiative-transfer model, degraded by the camera model, preprocessed
          into a difference image, and handed to the trained CNN. Because the true answer is known,
          the error shown is real.
        </p>
      </header>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
        {/* ── Controls ──────────────────────────────────────────────── */}
        <div className="space-y-4">
          <Panel eyebrow="Presets" title="Start from a known case" dense>
            <div className="grid gap-1.5">
              {PRESETS.map((p) => (
                <button
                  key={p.label}
                  onClick={() => applyPreset(p)}
                  className="cursor-pointer rounded-lg border border-[--color-hairline] px-3 py-2 text-left transition-colors hover:border-beam-600 hover:bg-ink-800"
                >
                  <p className="text-[13px] font-medium text-ink-050">{p.label}</p>
                  <p className="mt-0.5 text-[11.5px] leading-snug text-ink-400 text-pretty">{p.why}</p>
                </button>
              ))}
            </div>
          </Panel>

          <Panel eyebrow="Gas mixture" title="Concentration (ppm)">
            <div className="space-y-3">
              {GASES.map((g) => (
                <div key={g} className="grid grid-cols-[3rem_1fr_4.5rem] items-center gap-2">
                  <label htmlFor={`g-${g}`} className="font-mono text-[13px] text-ink-100">
                    {formula(g)}
                  </label>
                  <input
                    id={`g-${g}`}
                    type="range"
                    min={0}
                    max={g === 'CO2' ? 120000 : g === 'CH4' ? 5000 : g === 'CO' ? 1800 : g === 'H2S' ? 120 : g === 'NH3' ? 200 : 1200}
                    step={g === 'CO2' ? 1000 : g === 'H2S' || g === 'NH3' ? 1 : 10}
                    value={gases[g] ?? 0}
                    onChange={(e) => setGases((p) => ({ ...p, [g]: Number(e.target.value) }))}
                    className="h-11 cursor-pointer accent-[--color-beam-400]"
                  />
                  <span className="tnum text-right font-mono text-[12px] text-ink-200">
                    {(gases[g] ?? 0).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          </Panel>

          <Panel eyebrow="Rig configuration" title="Controlled variables">
            <div className="space-y-4">
              <div>
                <div className="mb-1.5 flex items-baseline justify-between">
                  <label htmlFor="dt" className="text-[13px] font-medium text-ink-100">
                    Thermal contrast ΔT
                  </label>
                  <span className={cn('tnum font-mono text-[13px]', Math.abs(deltaT) < 3 ? 'text-bad-400' : 'text-ink-050')}>
                    {deltaT > 0 ? '+' : ''}{deltaT} K
                  </span>
                </div>
                <input
                  id="dt" type="range" min={-30} max={70} step={1}
                  value={deltaT}
                  onChange={(e) => setDeltaT(Number(e.target.value))}
                  className="h-11 w-full cursor-pointer accent-[--color-beam-400]"
                />
                <p className="mt-1 text-[11.5px] text-ink-400">
                  Drag to zero and every estimate collapses — that is the physics, not a bug.
                </p>
              </div>

              <div>
                <div className="mb-1.5 flex items-baseline justify-between">
                  <label htmlFor="pl" className="text-[13px] font-medium text-ink-100">
                    Optical path length
                  </label>
                  <span className="tnum font-mono text-[13px] text-ink-050">{pathLength.toFixed(2)} m</span>
                </div>
                <input
                  id="pl" type="range" min={0.1} max={4} step={0.05}
                  value={pathLength}
                  onChange={(e) => setPathLength(Number(e.target.value))}
                  className="h-11 w-full cursor-pointer accent-[--color-beam-400]"
                />
                <p className="mt-1 text-[11.5px] text-ink-400">
                  Only the product c×L is observable, so path length must be recorded, not estimated.
                </p>
              </div>

              <div>
                <div className="mb-1.5 flex items-baseline justify-between">
                  <label htmlFor="wv" className="text-[13px] font-medium text-ink-100">
                    Water vapour
                  </label>
                  <span className="tnum font-mono text-[13px] text-ink-050">{water.toLocaleString()} ppm</span>
                </div>
                <input
                  id="wv" type="range" min={0} max={40000} step={1000}
                  value={water}
                  onChange={(e) => setWater(Number(e.target.value))}
                  className="h-11 w-full cursor-pointer accent-[--color-beam-400]"
                />
              </div>

              <div>
                <span className="mb-1.5 block text-[13px] font-medium text-ink-100">Background coupon</span>
                <div className="grid grid-cols-2 gap-1.5">
                  {BACKGROUNDS.map((b) => (
                    <button
                      key={b.key}
                      onClick={() => setBackground(b.key)}
                      aria-pressed={background === b.key}
                      className={cn(
                        'cursor-pointer rounded-lg border px-2.5 py-2 text-left transition-colors',
                        background === b.key
                          ? 'border-beam-500/45 bg-beam-500/10'
                          : 'border-[--color-hairline] hover:border-ink-500',
                      )}
                    >
                      <p className="text-[12px] text-ink-050">{b.label}</p>
                      <p className="tnum font-mono text-[10.5px] text-ink-400">ε {b.eps}</p>
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex gap-2">
                <Button variant="primary" loading={busy} onClick={run} icon={<Play className="size-4" />} className="flex-1">
                  Run the chamber
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => { setGases({}); setWater(0); setDeltaT(22); setPathLength(1) }}
                  icon={<RotateCcw className="size-4" />}
                  aria-label="Reset"
                />
              </div>
            </div>
          </Panel>
        </div>

        {/* ── Results ───────────────────────────────────────────────── */}
        <div className="space-y-6">
          {!result ? (
            <Skeleton className="h-96" />
          ) : (
            <>
              <Panel
                eyebrow="Model output"
                title="Prediction against known truth"
                action={
                  <Badge tone={result.oodScore > 1 ? 'bad' : 'ok'}>
                    OOD {result.oodScore.toFixed(2)}
                  </Badge>
                }
                bodyClass="p-0"
              >
                <div className="px-5">
                  <Table head={['Gas', 'Truth', 'CNN estimate', 'Error', 'Confidence', 'Identity']}>
                    {result.results
                      .filter((r: any) => r.presentTruth || r.presentPredicted)
                      .map((r: any) => (
                        <Tr key={r.gas}>
                          <Td>
                            <span className="inline-flex items-center gap-2">
                              <span className="size-2.5 rounded-[3px]" style={{ background: r.color }} aria-hidden />
                              <span className="font-mono text-[13px] text-ink-050">{formula(r.gas)}</span>
                            </span>
                          </Td>
                          <Td mono>{ppm(r.truePpm)}</Td>
                          <Td mono>{ppm(r.predictedPpm)}</Td>
                          <Td mono className={cn(
                            r.errorPct == null ? 'text-ink-400'
                              : Math.abs(r.errorPct) < 25 ? 'text-ok-400'
                                : Math.abs(r.errorPct) < 60 ? 'text-warn-400' : 'text-bad-400',
                          )}>
                            {r.errorPct == null ? '—' : `${r.errorPct > 0 ? '+' : ''}${r.errorPct.toFixed(0)}%`}
                          </Td>
                          <Td mono className="text-ink-300">{(r.confidence * 100).toFixed(0)}%</Td>
                          <Td>
                            {r.presentTruth && r.presentPredicted && <Badge tone="ok">correct</Badge>}
                            {r.presentTruth && !r.presentPredicted && <Badge tone="bad">missed</Badge>}
                            {!r.presentTruth && r.presentPredicted && <Badge tone="warn">false positive</Badge>}
                          </Td>
                        </Tr>
                      ))}
                    {result.results.every((r: any) => !r.presentTruth && !r.presentPredicted) && (
                      <Tr>
                        <Td className="py-6 text-center text-[13px] text-ink-400" >
                          <span className="block">
                            Nothing present and nothing predicted — a correct negative.
                          </span>
                        </Td>
                      </Tr>
                    )}
                  </Table>
                </div>
                <div className="border-t border-[--color-hairline] px-5 py-3">
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[12px] text-ink-400">
                    <span>
                      Recovered ΔT:{' '}
                      <span className="tnum font-mono text-ink-100">
                        {result.estimatedContrastK.toFixed(1)} K
                      </span>{' '}
                      <span className="text-ink-400">(set: {deltaT} K)</span>
                    </span>
                    <span>
                      Path:{' '}
                      <span className="tnum font-mono text-ink-100">{pathLength.toFixed(2)} m</span>
                    </span>
                  </div>
                </div>
              </Panel>

              {Math.abs(deltaT) < 3 && (
                <Callout tone="warn" title="This is the zero-contrast case" icon={<Thermometer className="size-4" />}>
                  Gas is in the cell. The camera cannot see it, and neither can any model downstream
                  of the camera, because the radiance difference driving the signal is zero. No
                  amount of network capacity recovers information the optics never captured — which
                  is exactly why thermal contrast is a swept variable in the calibration protocol
                  rather than whatever the lab happened to be that day.
                </Callout>
              )}

              <Panel
                eyebrow="Preprocessing pipeline"
                title="What the network actually receives"
                action={
                  <Segmented
                    label="Stage"
                    size="sm"
                    value={view}
                    onChange={setView}
                    options={[
                      { value: 'raw', label: 'Raw' },
                      { value: 'corrected', label: 'After NUC' },
                      { value: 'opticalDepth', label: 'Optical depth' },
                    ]}
                  />
                }
              >
                <div className="grid grid-cols-4 gap-2.5 sm:grid-cols-8">
                  {result.bands.map((b: any) => (
                    <BandImage
                      key={b.key}
                      src={b[view].data}
                      res={result.resolution}
                      ramp={ramp}
                      label={b.key}
                      value={view === 'opticalDepth' ? b.meanOd.toFixed(3) : undefined}
                    />
                  ))}
                </div>
                <p className="mt-4 text-[12.5px] leading-relaxed text-ink-400 text-pretty">
                  {view === 'raw' &&
                    'Straight off the focal plane: fixed-pattern non-uniformity and 1/f drift dominate, and the gas signal is buried underneath them.'}
                  {view === 'corrected' &&
                    'After blackbody non-uniformity correction. The scene is now radiometrically meaningful, but the static background still overwhelms the gas.'}
                  {view === 'opticalDepth' &&
                    'The difference image against a purge-cycle reference, in optical-depth space. This linearises Beer–Lambert and cancels the static scene — the eight channels here are the CNN input tensor.'}
                </p>
              </Panel>
            </>
          )}

          <Panel eyebrow="Protocol log" title="Recent chamber runs" bodyClass="p-0">
            <div className="px-5">
              <Table head={['Run', 'Recipe', 'Path', 'ΔT', 'Background', 'Frames', 'Operator']}>
                {runs.map((r) => (
                  <Tr key={r.id}>
                    <Td className="whitespace-nowrap text-[12px] text-ink-300">{dateTime(r.ran_at)}</Td>
                    <Td className="text-[13px] text-ink-050">{r.recipe}</Td>
                    <Td mono>{r.path_length_m} m</Td>
                    <Td mono className={Math.abs(r.delta_t_k) < 3 ? 'text-warn-400' : ''}>
                      {r.delta_t_k > 0 ? '+' : ''}{r.delta_t_k} K
                    </Td>
                    <Td className="text-[12px] text-ink-300">{r.background.replace('_', ' ')}</Td>
                    <Td mono className="text-ink-300">{r.frames}</Td>
                    <Td className="text-[12px] text-ink-300">{r.operator}</Td>
                  </Tr>
                ))}
              </Table>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  )
}

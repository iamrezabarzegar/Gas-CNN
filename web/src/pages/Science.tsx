import { useEffect, useMemo, useState } from 'react'
import { Ban, Radio, Sigma, Thermometer, Waves } from 'lucide-react'
import { Badge, Callout, Panel, Table, Td, Tr } from '@/components/ui'
import { Legend, SpectrumChart } from '@/components/charts'
import { cn, formula, num } from '@/lib/format'

/** Interactive Beer–Lambert explorer — the equation, made draggable. */
function TransmittanceExplorer({ gases }: { gases: any[] }) {
  const [gasKey, setGasKey] = useState('CO')
  const [conc, setConc] = useState(500)
  const [path, setPath] = useState(1.0)
  const [dt, setDt] = useState(20)

  const gas = gases.find((g) => g.key === gasKey)
  if (!gas) return null

  const alpha = Math.max(...(Object.values(gas.absorptivity) as number[]))
  const band = Object.entries(gas.absorptivity).find(([, v]) => v === alpha)?.[0]
  const od = alpha * conc * path
  const tau = Math.exp(-od)
  const absorptance = 1 - tau

  // Planck contrast factor at the strongest band, same form the decoder uses.
  const C2 = 0.014387768775
  const lamUm = { B1: 3.31, B2: 3.9, B3: 4.26, B4: 4.67, B5: 5.26, B6: 6.17, B7: 7.35, B8: 10.45 }[band ?? 'B4']!
  const u = (t: number) => C2 / (lamUm * 1e-6 * t)
  const k = 1 - Math.expm1(u(295)) / Math.expm1(u(295 + dt))
  const signal = -Math.log(Math.max(1 - absorptance * k, 1e-4))

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
      <div className="space-y-4">
        <div>
          <label htmlFor="ex-gas" className="mb-1.5 block text-[13px] font-medium text-ink-100">Species</label>
          <select
            id="ex-gas"
            value={gasKey}
            onChange={(e) => setGasKey(e.target.value)}
            className="h-10 w-full cursor-pointer rounded-lg border border-[--color-hairline-strong] bg-ink-900 px-3 text-[13px] text-ink-050"
          >
            {gases.map((g) => <option key={g.key} value={g.key}>{g.name}</option>)}
          </select>
        </div>

        {[
          { id: 'ex-c', label: 'Concentration', value: conc, set: setConc, min: 0, max: gas.key === 'CO2' ? 120000 : 2000, step: gas.key === 'CO2' ? 1000 : 10, unit: 'ppm' },
          { id: 'ex-l', label: 'Path length', value: path, set: setPath, min: 0.05, max: 4, step: 0.05, unit: 'm' },
          { id: 'ex-t', label: 'Thermal contrast ΔT', value: dt, set: setDt, min: -30, max: 70, step: 1, unit: 'K' },
        ].map((s) => (
          <div key={s.id}>
            <div className="mb-1.5 flex items-baseline justify-between">
              <label htmlFor={s.id} className="text-[13px] font-medium text-ink-100">{s.label}</label>
              <span className={cn('tnum font-mono text-[13px]',
                s.id === 'ex-t' && Math.abs(dt) < 3 ? 'text-bad-400' : 'text-ink-050')}>
                {s.value.toLocaleString()} {s.unit}
              </span>
            </div>
            <input
              id={s.id} type="range" min={s.min} max={s.max} step={s.step} value={s.value}
              onChange={(e) => s.set(Number(e.target.value))}
              className="h-11 w-full cursor-pointer accent-[--color-beam-400]"
            />
          </div>
        ))}
      </div>

      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ['Column density', `${(conc * path).toLocaleString(undefined, { maximumFractionDigits: 0 })}`, 'ppm·m'],
            ['Optical depth', od.toFixed(3), 'τ_od'],
            ['Transmittance', (tau * 100).toFixed(1), '%'],
            ['Measured signal', signal.toFixed(4), '−ln'],
          ].map(([l, v, u], i) => (
            <div key={l} className={cn('rounded-lg border p-3',
              i === 3 && Math.abs(signal) < 0.005
                ? 'border-bad-500/40 bg-bad-500/[0.08]'
                : 'border-[--color-hairline] bg-ink-900/50')}>
              <div className="label-eyebrow">{l}</div>
              <div className="tnum mt-1 font-mono text-[17px] font-semibold text-ink-050">{v}</div>
              <div className="font-mono text-[10px] text-ink-400">{u}</div>
            </div>
          ))}
        </div>

        {/* Transmittance bar: the physical picture behind the numbers */}
        <div>
          <div className="mb-1.5 flex items-baseline justify-between text-[12px]">
            <span className="text-ink-300">Photons through the column at {band} ({lamUm} μm)</span>
            <span className="tnum font-mono text-ink-100">{(tau * 100).toFixed(1)}% transmitted</span>
          </div>
          <div className="flex h-7 overflow-hidden rounded-lg border border-[--color-hairline]">
            <div className="flex items-center justify-center transition-[width] duration-[--duration-base]"
              style={{ width: `${tau * 100}%`, background: 'rgba(34,211,238,0.35)' }}>
              {tau > 0.14 && <span className="font-mono text-[10px] text-beam-200">transmitted</span>}
            </div>
            <div className="flex items-center justify-center transition-[width] duration-[--duration-base]"
              style={{ width: `${absorptance * 100}%`, background: 'rgba(220,38,38,0.35)' }}>
              {absorptance > 0.14 && <span className="font-mono text-[10px] text-bad-400">absorbed</span>}
            </div>
          </div>
        </div>

        {Math.abs(signal) < 0.005 ? (
          <Callout tone="bad" title="Signal has vanished" icon={<Thermometer className="size-4" />}>
            The gas is still there and still absorbing — transmittance is{' '}
            <span className="tnum font-mono">{(tau * 100).toFixed(1)}%</span>. But at ΔT ={' '}
            {dt} K the gas and the background radiate almost identically, so what the camera
            measures is the difference between two nearly equal quantities: zero. This is why
            thermal contrast is a swept, controlled variable in the calibration protocol rather than
            whatever the lab happened to be that day.
          </Callout>
        ) : (
          <p className="text-[13px] leading-relaxed text-ink-300 text-pretty">
            Drag <strong className="text-ink-100">ΔT</strong> toward zero and watch the measured
            signal collapse while transmittance stays exactly where it is. Concentration and thermal
            contrast are entangled in every measurement — which is why the network has to recover
            both at once, and why it cannot be trained on concentration alone.
          </p>
        )}
      </div>
    </div>
  )
}

export default function Science() {
  const [p, setP] = useState<any>(null)
  const [active, setActive] = useState<Set<string>>(new Set(['CO', 'CO2', 'CH4', 'SO2']))

  useEffect(() => {
    fetch('/api/physics').then((r) => r.json()).then(setP).catch(() => {})
  }, [])

  if (!p) {
    return (
      <div className="mx-auto max-w-7xl px-5 py-40 text-center lg:px-8">
        <div className="mx-auto size-8 animate-spin rounded-full border-2 border-ink-600 border-t-beam-400" />
      </div>
    )
  }

  return (
    <>
      <section className="aurora relative overflow-hidden border-b border-[--color-hairline]">
        <div className="grid-lines absolute inset-0 opacity-30" aria-hidden />
        <div className="relative z-10 mx-auto max-w-4xl px-5 pt-32 pb-16 text-center lg:px-8 lg:pt-40">
          <Badge tone="accent" dot className="mb-5">The physics</Badge>
          <h1 className="text-4xl leading-tight font-semibold text-balance text-ink-050 sm:text-5xl">
            Why a camera can measure a gas at all
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-[17px] leading-relaxed text-ink-200 text-pretty">
            Every molecule with a changing dipole moment absorbs infrared light at wavelengths set by
            its vibrational modes. Sample enough of those wavelengths and the absorption pattern
            becomes a fingerprint. That is the whole idea — and its limits are as important as its
            reach.
          </p>
        </div>
      </section>

      {/* ── Beer–Lambert ─────────────────────────────────────────────── */}
      <section className="mx-auto max-w-7xl px-5 py-20 lg:px-8">
        <div className="mb-10 max-w-3xl">
          <div className="label-eyebrow mb-3">Beer–Lambert, and the term everyone forgets</div>
          <h2 className="text-3xl font-semibold text-balance text-ink-050">The governing equation</h2>
        </div>

        <div className="panel-raised mb-8 overflow-x-auto p-7">
          <div className="min-w-max space-y-5 font-mono">
            <div>
              <p className="mb-2 text-[11px] tracking-widest text-ink-400 uppercase">Transmittance through the column</p>
              <p className="text-[19px] text-ink-050">
                τ<sub className="text-[13px]">b</sub> = exp( − Σ<sub className="text-[13px]">g</sub>{' '}
                α<sub className="text-[13px]">g,b</sub> · c<sub className="text-[13px]">g</sub> · L )
              </p>
            </div>
            <div className="seam" />
            <div>
              <p className="mb-2 text-[11px] tracking-widest text-ink-400 uppercase">What the camera actually receives</p>
              <p className="text-[19px] text-ink-050">
                L<sub className="text-[13px]">obs</sub> = τ · B(T<sub className="text-[13px]">bg</sub>)
                <span className="text-beam-300"> + (1 − τ) · B(T<sub className="text-[13px]">gas</sub>)</span>
              </p>
              <p className="mt-2 text-[12px] text-ink-400">
                The highlighted term is the gas's own thermal emission — by Kirchhoff, its
                emissivity equals its absorptivity, 1 − τ.
              </p>
            </div>
            <div className="seam" />
            <div>
              <p className="mb-2 text-[11px] tracking-widest text-ink-400 uppercase">Therefore the measurable contrast is</p>
              <p className="text-[19px] text-thermal-300">
                ΔL = (1 − τ) · [ B(T<sub className="text-[13px]">gas</sub>) − B(T<sub className="text-[13px]">bg</sub>) ]
              </p>
            </div>
          </div>
        </div>

        <Callout tone="warn" title="Read the last line carefully" icon={<Sigma className="size-4" />}>
          The signal is a <em>product</em>. One factor is the gas — concentration times path length.
          The other is the temperature difference between the gas and whatever is behind it. If
          either factor is zero, the product is zero. A dense plume against a background at exactly
          its own temperature is invisible, and no amount of model capacity recovers information the
          optics never captured.
        </Callout>

        <Panel className="mt-8" eyebrow="Interactive" title="Move the variables yourself">
          <TransmittanceExplorer gases={p.gases} />
        </Panel>
      </section>

      {/* ── Spectral fingerprints ────────────────────────────────────── */}
      <section className="border-y border-[--color-hairline] bg-ink-950/60">
        <div className="mx-auto max-w-7xl px-5 py-20 lg:px-8">
          <div className="mb-10 max-w-3xl">
            <div className="label-eyebrow mb-3">Separability</div>
            <h2 className="text-3xl font-semibold text-balance text-ink-050">
              Eight filters, eight fingerprints — and a lot of overlap
            </h2>
            <p className="mt-4 text-[16px] leading-relaxed text-ink-200 text-pretty">
              Each curve is one species' absorptivity across the filter bank. Where curves cross, the
              gases interfere, and a single-band measurement cannot tell them apart. Toggle species
              on and off to see which pairs are genuinely hard.
            </p>
          </div>

          <Panel
            eyebrow="Absorptivity across the filter bank"
            title="Spectral signatures"
            action={
              <Legend
                items={p.gases.map((g: any) => ({ key: g.key, label: formula(g.key), color: g.color }))}
                active={active}
                onToggle={(k) =>
                  setActive((prev) => {
                    const n = new Set(prev)
                    n.has(k) ? n.delete(k) : n.add(k)
                    return n
                  })
                }
              />
            }
          >
            <SpectrumChart bands={p.bands} gases={p.gases} active={active} />
            <div className="mt-4 grid gap-4 border-t border-[--color-hairline] pt-4 sm:grid-cols-2">
              <p className="text-[13px] leading-relaxed text-ink-300 text-pretty">
                The vertical bands are the physical filter passbands. Two of them — B2 at 3.90 μm
                and B8 at 10.45 μm — carry no primary target and exist as references, so the network
                can distinguish "the scene got warmer" from "a gas appeared".
              </p>
              <p className="text-[13px] leading-relaxed text-ink-300 text-pretty">
                The absorptivity matrix has a condition number of{' '}
                <strong className="tnum font-mono text-ink-050">
                  {p.conditionNumber.toExponential(1)}
                </strong>
                . That near-collinearity is why a naive matrix inversion amplifies measurement noise
                into large concentration errors, and why a learned unmixing stage earns its place.
              </p>
            </div>
          </Panel>
        </div>
      </section>

      {/* ── Gas suite ────────────────────────────────────────────────── */}
      <section className="mx-auto max-w-7xl px-5 py-20 lg:px-8">
        <div className="mb-10 max-w-3xl">
          <div className="label-eyebrow mb-3">Target suite</div>
          <h2 className="text-3xl font-semibold text-balance text-ink-050">
            Eight species, phased by difficulty and by safety
          </h2>
          <p className="mt-4 text-[16px] leading-relaxed text-ink-200 text-pretty">
            Ordered by how strongly they absorb in a band a camera can realistically be filtered to,
            and by how safely they can be handled in a university lab chamber.
          </p>
        </div>

        <div className="space-y-4">
          {[1, 2, 3].map((phase) => (
            <Panel key={phase} eyebrow={`Phase ${phase}`}
              title={phase === 1 ? 'Starting pair' : phase === 2 ? 'Second cohort' : 'Deferred / hard cases'}
              bodyClass="p-0">
              <div className="px-5">
                <Table head={['Gas', 'Why it matters', 'Typical source', 'Optical feasibility', 'Alarm ref.']}>
                  {p.gases.filter((g: any) => g.phase === phase).map((g: any) => (
                    <Tr key={g.key}>
                      <Td>
                        <span className="inline-flex items-center gap-2">
                          <span className="size-2.5 rounded-[3px]" style={{ background: g.color }} aria-hidden />
                          <span>
                            <span className="block font-mono text-[13px] text-ink-050">{formula(g.formula)}</span>
                            <span className="block text-[11px] text-ink-400">{g.name}</span>
                          </span>
                        </span>
                      </Td>
                      <Td className="max-w-[15rem] text-[12.5px] text-ink-200 text-pretty">{g.whyItMatters}</Td>
                      <Td className="max-w-[12rem] text-[12.5px] text-ink-300 text-pretty">{g.source}</Td>
                      <Td className="max-w-[18rem] text-[12.5px] text-ink-300 text-pretty">{g.opticalNote}</Td>
                      <Td mono className="text-ink-300">{g.limitPpm ? `${g.limitPpm} ppm` : '—'}</Td>
                    </Tr>
                  ))}
                </Table>
              </div>
            </Panel>
          ))}
        </div>

        {/* ── Exclusions ─────────────────────────────────────────────── */}
        <div className="mt-8 grid gap-5 lg:grid-cols-2">
          {p.excluded.map((g: any) => (
            <div key={g.key} className={cn('panel-raised p-6',
              g.key === 'O2' ? 'border-warn-500/30 bg-warn-500/[0.04]' : '')}>
              <div className="mb-3 flex items-center gap-2">
                <Ban className={cn('size-4', g.key === 'O2' ? 'text-warn-400' : 'text-ink-400')} aria-hidden />
                <span className="font-mono text-[15px] font-semibold text-ink-050">{formula(g.formula)}</span>
                <Badge tone={g.key === 'O2' ? 'warn' : 'neutral'}>
                  {g.key === 'O2' ? 'physically impossible' : 'deferred'}
                </Badge>
              </div>
              <p className="text-[13.5px] leading-relaxed text-ink-100 text-pretty">{g.opticalNote}</p>
              <p className="mt-3 border-t border-[--color-hairline] pt-3 text-[12.5px] leading-relaxed text-ink-300 text-pretty">
                <strong className="text-ink-100">Why:</strong> {g.reason}
              </p>
              {g.key === 'O2' && (
                <p className="mt-3 text-[12.5px] leading-relaxed text-ink-300 text-pretty">
                  It still appears on the dashboard — read from a fused electrochemical sensor — because
                  excess O₂ is the single most useful lever for combustion tuning, and the advisory
                  rules need it to tell an air-quantity problem from a mixing problem.
                </p>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* ── Detection limits ─────────────────────────────────────────── */}
      <section className="border-t border-[--color-hairline] bg-ink-950/60">
        <div className="mx-auto max-w-7xl px-5 py-20 lg:px-8">
          <div className="mb-10 max-w-3xl">
            <div className="label-eyebrow mb-3">Instrument limits</div>
            <h2 className="text-3xl font-semibold text-balance text-ink-050">
              What the Phase-1 camera can and cannot resolve
            </h2>
            <p className="mt-4 text-[16px] leading-relaxed text-ink-200 text-pretty">
              These floors are derived, not asserted: the radiance change from a given column density
              must exceed the camera's noise-equivalent temperature difference at that band.
            </p>
          </div>

          <Panel eyebrow={p.camera.label} title="Minimum resolvable column density (ppm·m)" bodyClass="p-0">
            <div className="px-5">
              <Table head={['Gas', 'ΔT = 15 K', 'ΔT = 5 K', 'ΔT = 0 K', 'Assessment']}>
                {p.gases.map((g: any) => {
                  const f15 = g.detectionFloorPpmM.dt15
                  const f5 = g.detectionFloorPpmM.dt5
                  return (
                    <Tr key={g.key}>
                      <Td>
                        <span className="inline-flex items-center gap-2">
                          <span className="size-2.5 rounded-[3px]" style={{ background: g.color }} aria-hidden />
                          <span className="font-mono text-[13px] text-ink-050">{formula(g.formula)}</span>
                        </span>
                      </Td>
                      <Td mono>{num(f15, 1)}</Td>
                      <Td mono>{num(f5, 1)}</Td>
                      <Td mono className="text-bad-400">∞</Td>
                      <Td>
                        <Badge tone={f15 < 5 ? 'ok' : f15 < 20 ? 'warn' : 'bad'}>
                          {f15 < 5 ? 'comfortable' : f15 < 20 ? 'workable' : 'hard case'}
                        </Badge>
                      </Td>
                    </Tr>
                  )
                })}
              </Table>
            </div>
            <div className="border-t border-[--color-hairline] p-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <p className="text-[12.5px] leading-relaxed text-ink-400 text-pretty">
                  The ΔT = 0 column is infinity for every species without exception. That is not a
                  hardware limitation to be engineered away — it is what the governing equation says.
                </p>
                <p className="text-[12.5px] leading-relaxed text-ink-400 text-pretty">
                  Upgrade path: {p.cameraUpgrade.label}, at NETD{' '}
                  <span className="tnum font-mono text-ink-200">{(p.cameraUpgrade.netdK * 1000).toFixed(0)} mK</span>{' '}
                  against the current{' '}
                  <span className="tnum font-mono text-ink-200">{(p.camera.netdK * 1000).toFixed(0)} mK</span>,
                  and simultaneous rather than sequential band capture — which removes the filter-wheel
                  time skew that costs registration on a moving plume.
                </p>
              </div>
            </div>
          </Panel>
        </div>
      </section>
    </>
  )
}

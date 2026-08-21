import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight, Ban, Camera, Check, Cpu, Eye, GitBranch, Layers, LineChart,
  Radio, ShieldCheck, Sparkles, Target, Thermometer, TriangleAlert, Wind,
} from 'lucide-react'
import { Badge, Button, Callout, Panel, Stat } from '@/components/ui'
import { cn, formula } from '@/lib/format'
import { inferno } from '@/lib/colormap'

/* ═════════════════════════════════════════════════════════════════════════
   Hero visual — a live plume rendered on canvas.

   Not a video and not a GIF: the same Gaussian-plume-with-turbulence model the
   backend simulator uses, evaluated per frame. It costs a few hundred
   microseconds, respects prefers-reduced-motion, and stops when scrolled out of
   view so it never burns battery behind the fold.
   ═════════════════════════════════════════════════════════════════════════ */
function PlumeCanvas({ className }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const W = 340
    const H = 200
    canvas.width = W
    canvas.height = H

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let raf = 0
    let t = 0
    let visible = true

    const io = new IntersectionObserver(([e]) => (visible = e.isIntersecting), { threshold: 0.05 })
    io.observe(canvas)

    // Small value-noise lattice, bilinearly sampled — cheap turbulence.
    const NG = 24
    const lattice = Array.from({ length: 4 }, () =>
      Float32Array.from({ length: NG * NG }, () => Math.random()),
    )
    const noise = (x: number, y: number, layer: number) => {
      const gx = ((x % 1) + 1) % 1 * (NG - 1)
      const gy = ((y % 1) + 1) % 1 * (NG - 1)
      const x0 = Math.floor(gx), y0 = Math.floor(gy)
      const fx = gx - x0, fy = gy - y0
      const g = lattice[layer % lattice.length]
      const a = g[y0 * NG + x0], b = g[y0 * NG + Math.min(x0 + 1, NG - 1)]
      const c = g[Math.min(y0 + 1, NG - 1) * NG + x0]
      const d = g[Math.min(y0 + 1, NG - 1) * NG + Math.min(x0 + 1, NG - 1)]
      const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy)
      return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy
    }

    const img = ctx.createImageData(W, H)

    const draw = () => {
      for (let py = 0; py < H; py++) {
        const v = 1 - py / H                        // 0 at stack mouth, 1 at top
        for (let px = 0; px < W; px++) {
          const u = px / W

          // Sky gradient behind everything
          let temp = 0.10 + 0.16 * (1 - v)

          const centre = 0.30 + 0.30 * Math.pow(v, 1.6) + 0.05 * Math.sin(t * 0.6 + v * 3.1)
          const sigma = 0.035 + 0.26 * v
          const off = (u - centre) / sigma
          const core = Math.exp(-0.5 * off * off)
          const rising = Math.min(1, Math.max(0, (v - 0.02) / 0.08))
          const dilution = 1 / (1 + 5 * Math.pow(v, 1.2))

          const eddies =
            0.55 * noise(u * 2.2 + t * 0.05, v * 1.6 - t * 0.16, 0) +
            0.30 * noise(u * 4.4 - t * 0.03, v * 3.4 - t * 0.30, 1) +
            0.18 * noise(u * 8.0, v * 6.5 - t * 0.46, 2)

          const gas = core * rising * dilution * (0.55 + 1.5 * eddies)
          temp += Math.max(0, gas) * 1.5

          // Stack silhouette
          if (Math.abs(u - 0.30) < 0.055 && v < 0.05) temp = 0.30

          const [r, g, b] = inferno(Math.min(1, Math.max(0, temp)))
          const o = (py * W + px) * 4
          img.data[o] = r
          img.data[o + 1] = g
          img.data[o + 2] = b
          img.data[o + 3] = 255
        }
      }
      ctx.putImageData(img, 0, 0)
    }

    const loop = () => {
      if (visible) {
        t += 0.05
        draw()
      }
      raf = requestAnimationFrame(loop)
    }
    draw()
    if (!reduce) loop()

    return () => {
      cancelAnimationFrame(raf)
      io.disconnect()
    }
  }, [])

  return (
    <canvas
      ref={ref}
      className={cn('h-full w-full object-cover', className)}
      style={{ imageRendering: 'auto' }}
      role="img"
      aria-label="Simulated infrared view of a turbulent gas plume rising from an industrial stack, false-coloured by apparent temperature"
    />
  )
}

/* ═════════════════════════════════════════════════════════════════════════ */
function Section({
  eyebrow, title, lead, children, className, id,
}: {
  eyebrow?: string
  title?: string
  lead?: string
  children?: React.ReactNode
  className?: string
  id?: string
}) {
  return (
    <section id={id} className={cn('mx-auto max-w-7xl px-5 py-20 lg:px-8 lg:py-28', className)}>
      {(eyebrow || title) && (
        <div className="mb-12 max-w-3xl">
          {eyebrow && <div className="label-eyebrow mb-3">{eyebrow}</div>}
          {title && (
            <h2 className="text-3xl font-semibold text-balance text-ink-050 sm:text-4xl">{title}</h2>
          )}
          {lead && <p className="mt-4 text-[17px] leading-relaxed text-ink-200 text-pretty">{lead}</p>}
        </div>
      )}
      {children}
    </section>
  )
}

const PIPELINE = [
  { icon: Camera, title: 'Multi-band capture', body: 'An IR camera behind a filter wheel samples eight narrowband channels, each tuned to a molecular absorption feature.' },
  { icon: Layers, title: 'Radiometric preprocessing', body: 'Blackbody non-uniformity correction, then background subtraction into optical-depth space — which linearises Beer–Lambert.' },
  { icon: Cpu, title: 'Physics-decoded unmixing', body: 'A 1×1-convolutional encoder inverts the radiative-transfer equation per pixel, separating overlapping bands and recovering thermal contrast.' },
  { icon: Target, title: 'Identity + quantity', body: 'A shared CNN backbone drives two heads: which gases are present, and at what concentration, with a predictive error bar on each.' },
  { icon: LineChart, title: 'Factory dashboard', body: 'Live overlay, per-gas trends, configurable alarms, calibration health, and exportable compliance reporting.' },
  { icon: Sparkles, title: 'Grounded advisory', body: 'A rules engine plus retrieval over verified combustion references proposes operator actions — cited, advisory-only, never autonomous.' },
]

export default function Landing() {
  const [physics, setPhysics] = useState<any>(null)
  const [report, setReport] = useState<any>(null)

  useEffect(() => {
    fetch('/api/physics').then((r) => r.json()).then(setPhysics).catch(() => {})
    fetch('/api/model/report').then((r) => (r.ok ? r.json() : null)).then(setReport).catch(() => {})
  }, [])

  const stageD = report?.stages?.at(-1)
  const stageA = report?.stages?.[0]

  return (
    <>
      {/* ══ Hero ══════════════════════════════════════════════════════ */}
      <section className="aurora relative overflow-hidden border-b border-[--color-hairline]">
        <div className="grid-lines absolute inset-0 opacity-40" aria-hidden />
        <div className="relative z-10 mx-auto grid max-w-7xl items-center gap-14 px-5 pt-32 pb-20 lg:grid-cols-[1.05fr_0.95fr] lg:px-8 lg:pt-40 lg:pb-28">
          <div className="animate-rise">
            <Badge tone="accent" dot className="mb-5">
              Sharif University of Technology · Mechanical Engineering
            </Badge>
            <h1 className="text-4xl leading-[1.06] font-semibold text-balance text-ink-050 sm:text-5xl lg:text-[3.4rem]">
              See the gas your{' '}
              <span className="bg-gradient-to-r from-beam-300 via-beam-400 to-thermal-300 bg-clip-text text-transparent">
                sensors can't
              </span>
            </h1>
            <p className="mt-6 max-w-xl text-[17px] leading-relaxed text-ink-200 text-pretty">
              Industrial furnaces, reactors and engine benches emit gas mixtures whose composition
              the operator often simply does not know — because the right sensor doesn't exist
              affordably, or because one instrument per species is prohibitive.
              SPECTRA replaces that suite with a multi-wavelength infrared camera and a
              convolutional neural network that names the species and reports the concentration.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link to="/login">
                <Button variant="primary" size="lg" icon={<Radio className="size-4" />}>
                  Open the live console
                </Button>
              </Link>
              <Link to="/science">
                <Button variant="secondary" size="lg" icon={<ArrowRight className="size-4" />}>
                  How the physics works
                </Button>
              </Link>
            </div>

            <dl className="mt-10 grid max-w-lg grid-cols-3 gap-6 border-t border-[--color-hairline] pt-6">
              {[
                ['8', 'IR bands sampled'],
                ['8', 'gas species resolved'],
                [report ? `${(stageD?.heldoutF1 * 100).toFixed(0)}%` : '—', 'held-out F1'],
              ].map(([v, l]) => (
                <div key={l}>
                  <dt className="tnum font-mono text-2xl font-semibold text-ink-050">{v}</dt>
                  <dd className="mt-0.5 text-[12px] leading-tight text-ink-400">{l}</dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="animate-rise [animation-delay:120ms]">
            <div className="panel-raised overflow-hidden">
              <div className="flex items-center justify-between px-4 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="size-2 animate-pulse-ring rounded-full bg-ok-400" aria-hidden />
                  <span className="label-eyebrow">Simulated IR feed</span>
                </div>
                <span className="font-mono text-[10.5px] text-ink-400">3.90 μm · broadband</span>
              </div>
              <div className="seam" />
              <div className="relative aspect-[17/10] overflow-hidden bg-ink-950">
                <PlumeCanvas />
                {/* Instrument overlay — reticle and scanline sell "this is a camera" */}
                <div className="pointer-events-none absolute inset-0">
                  <div className="scanline animate-sweep absolute inset-x-0 h-px opacity-50" />
                  {/* Corner brackets as bordered boxes. SVG transform takes no CSS
                      calc(), so percentage-offset rects are not an option here. */}
                  <span className="absolute top-2 left-2 size-6 border-t border-l border-beam-400/50" />
                  <span className="absolute top-2 right-2 size-6 border-t border-r border-beam-400/50" />
                  <span className="absolute bottom-2 left-2 size-6 border-b border-l border-beam-400/50" />
                  <div className="absolute bottom-3 left-3 flex flex-wrap gap-1.5">
                    {['CO', 'CO2', 'CH4'].map((g) => (
                      <span key={g} className="rounded border border-beam-400/30 bg-ink-950/75 px-1.5 py-0.5 font-mono text-[10px] text-beam-200 backdrop-blur">
                        {formula(g)} detected
                      </span>
                    ))}
                  </div>
                  <div className="absolute right-3 bottom-3 rounded border border-[--color-hairline] bg-ink-950/75 px-1.5 py-0.5 font-mono text-[10px] text-ink-200 backdrop-blur">
                    ΔT +38 K
                  </div>
                </div>
              </div>
              <div className="seam" />
              <div className="grid grid-cols-3 divide-x divide-[--color-hairline]">
                {[
                  ['CO', '780', 'ppm'],
                  ['CO₂', '8.4', '%'],
                  ['CH₄', '190', 'ppm'],
                ].map(([g, v, u]) => (
                  <div key={g} className="px-3 py-2.5">
                    <div className="font-mono text-[10.5px] text-ink-400">{g}</div>
                    <div className="tnum mt-0.5 font-mono text-[17px] font-semibold text-ink-050">
                      {v}
                      <span className="ml-1 text-[11px] font-normal text-ink-400">{u}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <p className="mt-3 text-center text-[11.5px] text-ink-400">
              The plume is rendered live in your browser from the same model the backend runs. The
              readout is an example from the air-starved scenario — the console streams the real one.
            </p>
          </div>
        </div>
      </section>

      {/* ══ Problem ═══════════════════════════════════════════════════ */}
      <Section
        eyebrow="The monitoring gap"
        title="A facility can be fully compliant on paper and still not know what it is emitting"
        lead="Point-contact sensors solve one gas at one location. Covering a real plant means one instrument per species per outlet — and the cost curve stops most sites long before coverage is complete."
      >
        <div className="grid gap-5 md:grid-cols-3">
          {[
            {
              icon: Ban,
              title: 'No sensor exists at the price',
              body: 'For several combustion-relevant species there is no affordable continuous point sensor at all. Those gases simply go unmeasured.',
            },
            {
              icon: TriangleAlert,
              title: 'One instrument per gas per outlet',
              body: 'A full suite across every stack is a capital project. Most facilities instrument a fraction of their outlets and infer the rest.',
            },
            {
              icon: Eye,
              title: 'A point measurement is one point',
              body: 'A probe in a duct reports what passed the probe. It cannot localise a leak, map a plume, or tell you the emission is on the far side of the stack.',
            },
          ].map((c) => (
            <div key={c.title} className="panel-raised p-6">
              <div className="mb-4 flex size-10 items-center justify-center rounded-lg bg-bad-500/12 text-bad-400">
                <c.icon className="size-5" aria-hidden />
              </div>
              <h3 className="text-[15px] font-semibold text-ink-050">{c.title}</h3>
              <p className="mt-2 text-[14px] leading-relaxed text-ink-300 text-pretty">{c.body}</p>
            </div>
          ))}
        </div>
      </Section>

      {/* ══ Novelty ═══════════════════════════════════════════════════ */}
      <Section
        className="border-y border-[--color-hairline] bg-ink-950/60"
        eyebrow="Where the novelty actually is"
        title="The camera is not the invention"
        lead="Optical gas imaging hardware is a commercial product, and CNN-based spectral unmixing is active published research. Being specific about what is genuinely new is what makes the rest of the plan credible."
      >
        <div className="grid gap-8 lg:grid-cols-2">
          <div className="panel-raised p-7">
            <div className="label-eyebrow mb-4 text-ink-400">Already exists</div>
            <ul className="space-y-4">
              {[
                ['Optical gas imaging cameras', 'Cooled narrowband units tuned to methane, CO₂, CO or SF₆ are sold today for leak detection. They visualise a leak — they mostly do not auto-classify or auto-quantify it.'],
                ['CNN and autoencoder spectral unmixing', 'An active literature, but concentrated on one or two hazardous species at a time, and usually validated on simulated radiative-transfer data or remote-sensing scenes.'],
              ].map(([t, b]) => (
                <li key={t}>
                  <p className="text-[14px] font-medium text-ink-100">{t}</p>
                  <p className="mt-1 text-[13.5px] leading-relaxed text-ink-400 text-pretty">{b}</p>
                </li>
              ))}
            </ul>
          </div>

          <div className="panel-raised border-beam-500/25 bg-beam-500/[0.04] p-7">
            <div className="label-eyebrow mb-4 text-beam-300">Genuinely new here</div>
            <ul className="space-y-4">
              {[
                ['A broad combustion-relevant suite in one pipeline', 'Not one hazardous species — CO, CO₂, NO, NO₂, SO₂, CH₄, NH₃ and H₂S through a single imaging and inference path.'],
                ['A physically built calibration dataset', 'Real ground truth from a constructed chamber: concentration, path length, thermal contrast and background all recorded as controlled variables. This dataset is the defensible asset.'],
                ['An end-to-end product loop', 'Sensing → classification and quantification → factory dashboard → grounded emission-reduction advisory. Not a detection algorithm in isolation.'],
              ].map(([t, b]) => (
                <li key={t} className="flex gap-3">
                  <Check className="mt-0.5 size-4 shrink-0 text-beam-300" aria-hidden />
                  <div>
                    <p className="text-[14px] font-medium text-ink-050">{t}</p>
                    <p className="mt-1 text-[13.5px] leading-relaxed text-ink-300 text-pretty">{b}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <Callout
          tone="warn"
          title="The physics correction that shapes the entire plan"
          icon={<Wind className="size-4" />}
        >
          <p>
            O₂ is a homonuclear diatomic molecule. It has no dipole-moment change on vibration, so
            it is <strong className="text-ink-050">infrared-inactive</strong> and cannot appear in
            this optical pipeline the way CO₂ or CO do — at any concentration, with any camera.
            It is therefore excluded from the CNN gas suite entirely and read instead from a fused
            electrochemical sensor. That is why the target list starts at CO and CO₂, and it is
            enforced in the code: O₂ absorptivity is a hard zero in every band.
          </p>
        </Callout>
      </Section>

      {/* ══ Pipeline ══════════════════════════════════════════════════ */}
      <Section
        eyebrow="End to end"
        title="From photons to a recommendation an engineer can act on"
        lead="Every stage below runs in this demo. The frames are simulated by a radiative-transfer model; everything downstream of them is the real pipeline."
      >
        <ol className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {PIPELINE.map((s, i) => (
            <li key={s.title} className="panel-raised group relative overflow-hidden p-6">
              <span
                className="absolute -top-3 -right-1 font-mono text-[64px] leading-none font-bold text-ink-800 select-none"
                aria-hidden
              >
                {i + 1}
              </span>
              <div className="relative">
                <div className="mb-4 flex size-10 items-center justify-center rounded-lg bg-beam-400/12 text-beam-300">
                  <s.icon className="size-5" aria-hidden />
                </div>
                <h3 className="text-[15px] font-semibold text-ink-050">{s.title}</h3>
                <p className="mt-2 text-[13.5px] leading-relaxed text-ink-300 text-pretty">{s.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </Section>

      {/* ══ Evidence ══════════════════════════════════════════════════ */}
      <Section
        className="border-y border-[--color-hairline] bg-ink-950/60"
        eyebrow="Measured, not asserted"
        title="Numbers from the model that is running right now"
        lead="These are read from the training artefact this deployment loaded. If a stage underperforms, the figure below says so."
      >
        {report ? (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Stat
                label={`Stage ${stageA?.key} — single band`}
                value={(stageA?.heldoutF1 * 100).toFixed(0)}
                unit="% F1"
                sub="One narrowband image. The honest baseline before any complexity."
              />
              <Stat
                label={`Stage ${stageD?.key} — deployed model`}
                value={(stageD?.heldoutF1 * 100).toFixed(0)}
                unit="% F1"
                tone="ok"
                sub="Eight bands, physics-decoded unmixing, multi-task heads, field-adapted."
              />
              <Stat
                label="Calibration frames"
                value={report.dataset.frames.toLocaleString()}
                sub={`${report.dataset.conditions.toLocaleString()} distinct sweep conditions`}
              />
              <Stat
                label="Blind-test F1"
                value={(report.blindTest.meanF1 * 100).toFixed(0)}
                unit="%"
                sub="Unknown mixtures generated after training, outside the recipe book."
              />
            </div>

            <Callout tone="info" title="Evaluation is split by condition, not by frame" icon={<GitBranch className="size-4" />}>
              <p>
                Adjacent frames of one clip are near-duplicates, so splitting them at random leaks
                test conditions into training. To measure how much that matters here, the identical
                architecture was trained twice, changing only the split rule.
              </p>
              <p className="mt-3">
                On <strong className="text-ink-050">identification</strong> the two land close
                together —{' '}
                <strong className="tnum font-mono text-ink-050">
                  {(report.splitHonesty.randomFrameSplit.f1 * 100).toFixed(1)}%
                </strong>{' '}
                against{' '}
                <strong className="tnum font-mono text-ink-050">
                  {(report.splitHonesty.conditionWiseSplit.f1 * 100).toFixed(1)}%
                </strong>{' '}
                F1. At this dataset size classification is near saturation, so leakage has little
                headroom left to inflate.
              </p>
              <p className="mt-3">
                On <strong className="text-ink-050">quantification</strong> — the harder task — it
                shows plainly. Concentration error reads{' '}
                <strong className="tnum font-mono text-ink-050">
                  {report.splitHonesty.randomFrameSplit.maePct.toFixed(1)}%
                </strong>{' '}
                under the random split and{' '}
                <strong className="tnum font-mono text-warn-400">
                  {report.splitHonesty.conditionWiseSplit.maePct.toFixed(1)}%
                </strong>{' '}
                under the honest one:{' '}
                {report.splitHonesty.maeInflationPct.toFixed(1)} points of error a naive evaluation
                would never have reported. Every figure on this site is the second number.
              </p>
            </Callout>

            {report.domainGap?.rows?.length === 2 && (
              <Callout
                tone="warn"
                title="The lab-to-field gap, measured rather than assumed"
                icon={<Wind className="size-4" />}
              >
                <p>
                  A model calibrated in a sealed cell does not automatically transfer to a
                  turbulent plume against open sky. Trained on chamber data alone it scores{' '}
                  <strong className="tnum font-mono text-ink-050">
                    {(report.domainGap.rows[0].chamberF1 * 100).toFixed(1)}%
                  </strong>{' '}
                  F1 in the chamber and collapses to{' '}
                  <strong className="tnum font-mono text-bad-400">
                    {(report.domainGap.rows[0].fieldF1 * 100).toFixed(1)}%
                  </strong>{' '}
                  on held-out plumes.
                </p>
                <p className="mt-3">
                  Folding field scenes into the calibration sweep — the Phase 5 fine-tuning step —
                  recovers it to{' '}
                  <strong className="tnum font-mono text-ok-400">
                    {(report.domainGap.rows[1].fieldF1 * 100).toFixed(1)}%
                  </strong>{' '}
                  and cuts concentration error from{' '}
                  <strong className="tnum font-mono text-ink-050">
                    {report.domainGap.rows[0].fieldMaePct?.toFixed(0)}%
                  </strong>{' '}
                  to{' '}
                  <strong className="tnum font-mono text-ink-050">
                    {report.domainGap.rows[1].fieldMaePct?.toFixed(0)}%
                  </strong>
                  , while chamber accuracy holds at{' '}
                  <strong className="tnum font-mono text-ink-050">
                    {(report.domainGap.rows[1].chamberF1 * 100).toFixed(1)}%
                  </strong>
                  . The fix was not a better network — it was more representative calibration data,
                  which is why the chamber protocol is written to be re-runnable.
                </p>
              </Callout>
            )}
          </>
        ) : (
          <Callout tone="warn" title="Training artefact not built yet">
            Run <code className="font-mono text-beam-300">python ml/run_training.py</code> to
            populate these figures. The site reads them from the artefact rather than hard-coding them.
          </Callout>
        )}
      </Section>

      {/* ══ Honesty ═══════════════════════════════════════════════════ */}
      <Section eyebrow="Scope and limits" title="What this system is, and what it is not">
        <div className="grid gap-5 lg:grid-cols-3">
          <div className="panel-raised p-6">
            <ShieldCheck className="mb-4 size-6 text-ok-400" aria-hidden />
            <h3 className="text-[15px] font-semibold text-ink-050">A monitoring and advisory layer</h3>
            <p className="mt-2 text-[13.5px] leading-relaxed text-ink-300 text-pretty">
              It provides spatial coverage and rapid indication that point sensors cannot, at a
              fraction of the per-species instrument cost. It augments and cross-checks certified
              instruments.
            </p>
          </div>
          <div className="panel-raised p-6">
            <Ban className="mb-4 size-6 text-warn-400" aria-hidden />
            <h3 className="text-[15px] font-semibold text-ink-050">Not a certified CEMS</h3>
            <p className="mt-2 text-[13.5px] leading-relaxed text-ink-300 text-pretty">
              Regulatory limits are mass concentrations at a reference oxygen level averaged over a
              defined period. Positioning this as a certified replacement would create liability
              without adding assurance.
            </p>
          </div>
          <div className="panel-raised p-6">
            <Thermometer className="mb-4 size-6 text-thermal-300" aria-hidden />
            <h3 className="text-[15px] font-semibold text-ink-050">Bounded by physics, and it says so</h3>
            <p className="mt-2 text-[13.5px] leading-relaxed text-ink-300 text-pretty">
              At zero thermal contrast a gas is invisible to this method regardless of
              concentration. The console detects that state and refuses to report a low reading as a
              clean stack.
            </p>
          </div>
        </div>
      </Section>

      {/* ══ CTA ═══════════════════════════════════════════════════════ */}
      <section className="relative overflow-hidden border-t border-[--color-hairline] bg-ink-950">
        <div className="aurora absolute inset-0 opacity-60" aria-hidden />
        <div className="relative z-10 mx-auto max-w-3xl px-5 py-24 text-center lg:px-8">
          <h2 className="text-3xl font-semibold text-balance text-ink-050 sm:text-4xl">
            The whole system is running behind this page
          </h2>
          <p className="mt-4 text-[16px] leading-relaxed text-ink-200 text-pretty">
            Live inference on simulated plume frames, the calibration chamber as an interactive rig,
            the full training report, and a grounded advisory engine you can drive through nine
            operating scenarios.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Link to="/login">
              <Button variant="primary" size="lg" icon={<Radio className="size-4" />}>
                Open the console
              </Button>
            </Link>
            <Link to="/roadmap">
              <Button variant="secondary" size="lg">See the phased research plan</Button>
            </Link>
          </div>
          <p className="mt-6 font-mono text-[11.5px] text-ink-400">
            Demo credentials are shown on the sign-in screen.
          </p>
        </div>
      </section>
    </>
  )
}

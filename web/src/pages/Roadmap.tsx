import { useState } from 'react'
import {
  AlertTriangle, Boxes, Brain, Camera, CheckCircle2, CircleDot, ClipboardList,
  FlaskConical, HelpCircle, LayoutDashboard, ShieldCheck, Wrench,
} from 'lucide-react'
import { Badge, Callout, Panel } from '@/components/ui'
import { cn } from '@/lib/format'

const PHASES = [
  {
    id: 0, icon: ClipboardList, title: 'Scoping & safety planning',
    objectives: [
      'Confirm the starting gas pair (CO, CO₂) and the deferred hard cases (H₂S, HF/HCl).',
      'Confirm what imaging hardware the lab already has access to, versus what must be purchased or borrowed.',
    ],
    milestone:
      'A written, signed-off safety protocol; a finalised phase-1 gas list; a hardware access and procurement plan with concrete part numbers or supplier quotes.',
    demo: null,
  },
  {
    id: 1, icon: Wrench, title: 'Test-rig construction',
    objectives: [
      'Sealed chamber: 316L stainless (or PTFE-lined for the early CO/CO₂ phase), ZnSe windows for 0.6–14 μm transmission, Viton or Kalrez seals.',
      'Variable path length — a motorised window-spacing mechanism or a set of fixed-length cells — so absorption depth can be swept independently of concentration.',
      'One mass flow controller per gas line into a shared mixing manifold, with regulators, check valves and a dedicated purge/vent line.',
      'Resistive heater band with PID control and thermocouples on wall and gas volume, so thermal contrast is a controlled variable rather than an accident.',
      'A rail of interchangeable background coupons: bare metal, painted steel, textured refractory brick.',
      'Fume hood or dedicated scrubber, fixed toxic-gas detectors, personal CO/H₂S monitors, solenoid emergency shut-offs.',
      'A certified NDIR or FTIR analyzer plumbed in-line, logging simultaneously with the camera.',
      'Phase-1 camera: uncooled microbolometer with swappable narrowband filters over the CO and CO₂ lines.',
    ],
    milestone:
      'A fully assembled, leak-tested, safety-approved rig with working gas delivery, variable path length, controllable thermal contrast, swappable backgrounds, a reference analyzer in-line, and a camera calibrated against a blackbody.',
    demo: { to: '/console/calibration', label: 'The rig is driveable in the console' },
  },
  {
    id: 2, icon: FlaskConical, title: 'Data collection',
    objectives: [
      'For each single gas, sweep concentration in defined steps across multiple path lengths, thermal contrasts and backgrounds — a full factorial, not a handful of convenience samples.',
      'Capture short video clips rather than single frames, every frame time-synced to the reference analyzer reading.',
      'Move to binary mixtures (CO + CO₂) early rather than late: separating overlapping absorption signatures is the hardest part of the problem, and it is better to discover mixture issues in the first collection pass than after a model exists.',
      'Deliberately collect negatives and nuisance cases: empty chamber, water vapour, pure thermal gradients with no gas.',
    ],
    milestone:
      'A labelled, synchronised dataset — images plus ground-truth concentration, path length, thermal contrast and background metadata — plus a written, reproducible collection protocol that can be re-run for each new gas.',
    demo: { to: '/console/dataset', label: 'Sweep composition and split rationale' },
  },
  {
    id: 3, icon: Camera, title: 'Preprocessing pipeline',
    objectives: [
      'Radiometric calibration of raw camera output to radiance and apparent temperature against a blackbody reference (non-uniformity correction).',
      'Frame alignment across filter swaps, since a filter wheel captures bands sequentially rather than simultaneously.',
      'Background-subtracted difference images — empty chamber versus gas-filled — which linearise Beer–Lambert and make the gas signal tractable.',
    ],
    milestone:
      'A reproducible, version-controlled preprocessing codebase that turns raw camera and analyzer logs into training-ready tensors, runnable on any newly collected batch without manual rework.',
    demo: { to: '/console/calibration', label: 'Raw → NUC → optical depth, per band' },
  },
  {
    id: 4, icon: Brain, title: 'CNN / model development',
    objectives: [
      'Stage A — a small CNN doing gas-present versus gas-absent, then gas-type classification, on single-band images. Prove this works before adding complexity.',
      'Stage B — stack multiple filter-band images as channels into one multi-channel input, so the network can use spectral shape rather than one band in isolation.',
      'Stage C — a multi-task network with a shared backbone: one head for gas identity, one for concentration.',
      'Stage D — an autoencoder-based spectral unmixing stage ahead of classification, since a plain CNN classifier struggles to disentangle overlapping bands on its own.',
      'Physics-informed regularisation: soft-constrain the regression head with the Beer–Lambert relationship between concentration, path length and absorption depth.',
      'Split by condition, never by random frame — adjacent video frames are near-duplicates, and random splitting produces an accuracy number far better than the model actually generalises.',
    ],
    milestone:
      'Trained and validated models at each stage, with reported benchmarks: classification accuracy and confusion matrices for gas identity, MAE and RMSE against the reference analyzer for concentration.',
    demo: { to: '/console/model', label: 'Stage ablation, confusion, parity plots' },
  },
  {
    id: 5, icon: ShieldCheck, title: 'Evaluation & domain-gap testing',
    objectives: [
      'Report concentration error against the reference analyzer as the primary metric.',
      'Test against held-out conditions — background and thermal-contrast combinations never seen in training — for an honest generalisation estimate.',
      'A blind test: a third party sets an unknown mixture and the model is evaluated before the reference reading is revealed.',
      'A pilot against a real fuel-burning setup to measure the domain gap between the clean lab chamber and a real turbulent exhaust plume, and to define a fine-tuning plan for closing it.',
    ],
    milestone:
      'A documented generalisation report: performance on held-out lab conditions, blind-test results, and an initial domain-gap assessment with a concrete fine-tuning plan.',
    demo: { to: '/console/model', label: 'Split-honesty control and blind test' },
  },
  {
    id: 6, icon: LayoutDashboard, title: 'Dashboard & field deployment',
    objectives: [
      'A multi-band IR camera mounted at the gas outlet or stack, with an NVIDIA Jetson-class edge unit running the trained model locally so inference does not depend on a constant cloud connection.',
      'Optional fusion with existing conventional point sensors already installed at the site, cross-checked against the CNN output for confidence and calibration-drift detection.',
      'Data flow: camera frames → edge preprocessing → CNN inference → local buffering and logging → periodic sync to a server → dashboard.',
      'Dashboard sections: live view with per-gas overlay, real-time concentration panel, historical trends, configurable alerts, a diagnostics and confidence panel, the AI advisory panel, and compliance reporting.',
    ],
    milestone:
      'A working end-to-end demo: live camera feed at a test source, on-device inference, and a functioning dashboard reflecting every section above, validated against the reference analyzer during a pilot run before any standalone use.',
    demo: { to: '/console', label: 'This console is that dashboard' },
  },
]

const RISKS = [
  ['Lab-to-field domain gap', 'Dedicated field-pilot phase; deliberately vary background, thermal contrast and path length during lab collection so the model is not overfit to one clean setting.'],
  ['Handling highly toxic gases (H₂S, HF, HCl)', 'Defer to a later phase with upgraded chamber materials and safety sign-off; consider safer surrogates or simulated spectra before physically handling the most hazardous species.'],
  ['Overlapping IR bands make mixtures hard to separate', 'Autoencoder-based unmixing stage; prioritise well-separated bands (CO, CO₂) before closely overlapping species.'],
  ['Hardware cost and access', 'Phased upgrade path — start with an inexpensive uncooled camera, move to cooled or multispectral only once the proof of concept is validated.'],
  ['LLM advisory hallucination in a safety-relevant domain', 'Retrieval-augmented grounding against verified sources, human-in-the-loop, advisory-only framing, no autonomous control actions.'],
  ['Liability if treated as a certified safety instrument', 'Position explicitly as a monitoring and advisory layer alongside certified point sensors, not a replacement for them.'],
]

const QUESTIONS = [
  'Which gases should the lab prioritise handling directly, given current safety infrastructure — is H₂S or HF/HCl handling realistic here, or should those stay deferred or simulated indefinitely?',
  'Do we have, or can we get short-term access to, a cooled IR or hyperspectral camera to benchmark against the inexpensive uncooled proof-of-concept setup?',
  'Is there budget for a certified reference gas analyzer?',
]

export default function Roadmap() {
  const [open, setOpen] = useState<number | null>(1)

  return (
    <>
      <section className="aurora relative overflow-hidden border-b border-[--color-hairline]">
        <div className="grid-lines absolute inset-0 opacity-30" aria-hidden />
        <div className="relative z-10 mx-auto max-w-4xl px-5 pt-32 pb-16 text-center lg:px-8 lg:pt-40">
          <Badge tone="accent" dot className="mb-5">Phased research &amp; build plan</Badge>
          <h1 className="text-4xl leading-tight font-semibold text-balance text-ink-050 sm:text-5xl">
            Seven phases, each ending in something checkable
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-[17px] leading-relaxed text-ink-200 text-pretty">
            Phases are sequential in dependency, not necessarily in duration — data collection for
            CO and CO₂ can continue while NOx handling is being safety-approved. Every phase produces
            a concrete output rather than a promise.
          </p>
        </div>
      </section>

      <section className="mx-auto max-w-5xl px-5 py-16 lg:px-8">
        <ol className="relative space-y-3">
          {/* Spine */}
          <div className="absolute top-4 bottom-4 left-[19px] w-px bg-[--color-hairline]" aria-hidden />

          {PHASES.map((p) => {
            const expanded = open === p.id
            return (
              <li key={p.id} className="relative pl-14">
                <span
                  className={cn(
                    'absolute top-3 left-0 flex size-10 items-center justify-center rounded-full border-2 transition-colors',
                    expanded
                      ? 'border-beam-400 bg-beam-400/15 text-beam-300'
                      : 'border-ink-600 bg-ink-900 text-ink-400',
                  )}
                >
                  <p.icon className="size-4.5" aria-hidden />
                </span>

                <div className={cn('panel-raised overflow-hidden transition-colors', expanded && 'border-beam-500/30')}>
                  <button
                    onClick={() => setOpen(expanded ? null : p.id)}
                    aria-expanded={expanded}
                    className="flex w-full cursor-pointer items-center justify-between gap-4 px-5 py-4 text-left"
                  >
                    <span className="min-w-0">
                      <span className="label-eyebrow">Phase {p.id}</span>
                      <span className="mt-0.5 block text-[16px] font-semibold text-ink-050">{p.title}</span>
                    </span>
                    <CircleDot
                      className={cn('size-4 shrink-0 transition-transform', expanded ? 'text-beam-300' : 'text-ink-400')}
                      aria-hidden
                    />
                  </button>

                  {expanded && (
                    <>
                      <div className="seam" />
                      <div className="space-y-5 p-5">
                        <div>
                          <div className="label-eyebrow mb-2">Objectives</div>
                          <ul className="space-y-2">
                            {p.objectives.map((o, i) => (
                              <li key={i} className="flex gap-2.5 text-[13.5px] leading-relaxed text-ink-200">
                                <span className="mt-[7px] size-1 shrink-0 rounded-full bg-beam-400" aria-hidden />
                                <span className="text-pretty">{o}</span>
                              </li>
                            ))}
                          </ul>
                        </div>

                        <div className="rounded-lg border border-ok-500/25 bg-ok-500/[0.06] p-4">
                          <div className="mb-1.5 flex items-center gap-1.5">
                            <CheckCircle2 className="size-3.5 text-ok-400" aria-hidden />
                            <span className="label-eyebrow text-ok-400">Milestone / phase output</span>
                          </div>
                          <p className="text-[13.5px] leading-relaxed text-ink-100 text-pretty">{p.milestone}</p>
                        </div>

                        {p.demo && (
                          <a
                            href={p.demo.to}
                            className="inline-flex items-center gap-2 rounded-lg border border-beam-500/30 bg-beam-500/[0.07] px-3 py-2 text-[13px] text-beam-200 transition-colors hover:bg-beam-500/15"
                          >
                            <Boxes className="size-3.5" aria-hidden />
                            {p.demo.label}
                          </a>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </li>
            )
          })}
        </ol>
      </section>

      {/* ── Advisory module ──────────────────────────────────────────── */}
      <section className="border-y border-[--color-hairline] bg-ink-950/60">
        <div className="mx-auto max-w-5xl px-5 py-16 lg:px-8">
          <div className="mb-8 max-w-3xl">
            <div className="label-eyebrow mb-3">Section 6</div>
            <h2 className="text-3xl font-semibold text-balance text-ink-050">
              The AI advisory module, and its deliberate constraints
            </h2>
            <p className="mt-4 text-[16px] leading-relaxed text-ink-200 text-pretty">
              An optional layer, gated behind whether a client is willing to share process
              parameters. It is not required for the core sensing product to function, and it is
              scoped to ship <em>after</em> the sensing pipeline is validated.
            </p>
          </div>

          <div className="grid gap-5 md:grid-cols-3">
            {[
              { t: 'Inputs', b: 'Live and historical gas composition from the CNN pipeline; process operating parameters if the company provides them — fuel type, air-fuel ratio, temperature profile, flow rates; and known equipment context such as burner type and any emission-control hardware already installed.' },
              { t: 'Outputs', b: 'Prioritised, plain-language suggestions: adjust air-fuel ratio toward a target window, flag a maintenance pattern correlating with emission spikes, recommend a category of control hardware suited to the observed profile. Each carries a confidence and severity indicator and a link back to the readings that triggered it.' },
              { t: 'How it is built', b: 'Retrieval-augmented generation against a curated base of established combustion-optimisation techniques, regulatory guidance and control technologies, plus a rules engine for the standard interventions. The language model explains and prioritises; it does not invent recommendations.' },
            ].map((c) => (
              <div key={c.t} className="panel-raised p-5">
                <p className="text-[14px] font-semibold text-ink-050">{c.t}</p>
                <p className="mt-2 text-[13px] leading-relaxed text-ink-300 text-pretty">{c.b}</p>
              </div>
            ))}
          </div>

          <Callout tone="warn" title="Advisory only, human in the loop" icon={<AlertTriangle className="size-4" />}>
            This is a safety- and regulation-adjacent domain, so hallucinated suggestions are not
            acceptable. The module issues no control commands to plant equipment, and every
            suggestion is traceable to both the sensor data and the reference material behind it.
          </Callout>
        </div>
      </section>

      {/* ── Equipment ────────────────────────────────────────────────── */}
      <section className="mx-auto max-w-5xl px-5 py-16 lg:px-8">
        <div className="mb-8">
          <div className="label-eyebrow mb-3">Section 7</div>
          <h2 className="text-3xl font-semibold text-ink-050">Resource &amp; equipment requirements</h2>
          <p className="mt-3 max-w-2xl text-[15px] text-ink-200 text-pretty">
            What has to be bought, borrowed or built. The imaging line has a deliberate two-step
            path: prove the concept on inexpensive uncooled hardware, and only upgrade once it is
            validated.
          </p>
        </div>
        <Panel bodyClass="p-0">
          <ul className="divide-y divide-[--color-hairline]">
            {[
              ['Chamber & optics', 'ZnSe (or CaF₂/BaF₂) IR-transmissive windows; corrosion-resistant body in 316L stainless or PTFE-lined; Viton or Kalrez seals; adjustable path-length mechanism, or a White/Herriott multi-pass cell to fold a long optical path into a small footprint.'],
              ['Gas handling', 'One mass flow controller per gas line; cylinders in a hazard-class-appropriate cabinet; pressure regulators; one-way check valves on every line to prevent back-flow and cross-contamination; a dedicated purge/vent line.'],
              ['Thermal control', 'Resistive heater band or heat gun with PID controller; thermocouples on both the chamber wall and the gas volume.'],
              ['Reference instrumentation', 'A certified NDIR or FTIR multi-gas analyzer plumbed in-line. This is what turns the dataset from "gas present/absent" into real ground-truth concentration.'],
              ['Imaging — phase 1', 'Uncooled microbolometer plus a narrowband bandpass filter set centred on the CO and CO₂ absorption lines. Enough for a working proof of concept at a fraction of the cost of a cooled OGI camera.'],
              ['Imaging — upgrade path', 'Cooled InSb or HgCdTe narrowband camera, or a snapshot multispectral camera with a microlens filter array for simultaneous multi-band capture.'],
              ['Safety', 'Fume hood or dedicated exhaust scrubber sized for the most hazardous gas in use; fixed room detectors plus personal CO/H₂S monitors; solenoid emergency shut-off valves.'],
              ['Compute', 'GPU workstation or cluster access for model training; a Jetson-class edge unit for field deployment.'],
              ['Software', 'Python, PyTorch, OpenCV for the model pipeline; a dashboard framework; API access for the advisory module.'],
            ].map(([cat, items]) => (
              <li key={cat} className="grid gap-2 p-5 md:grid-cols-[minmax(0,1fr)_minmax(0,2.2fr)] md:gap-6">
                <p className="text-[13.5px] font-medium text-ink-050">{cat}</p>
                <p className="text-[13.5px] leading-relaxed text-ink-300 text-pretty">{items}</p>
              </li>
            ))}
          </ul>
        </Panel>
        <Callout tone="info" title="Why the cheap camera comes first" icon={<Wrench className="size-4" />}>
          The uncooled detector's limitations — roughly 50 mK NETD, fixed-pattern non-uniformity,
          slow focal-plane drift, and sequential rather than simultaneous band capture — are
          simulated rather than wished away in this demonstrator, because they set the real
          detection floor. The Science page derives what that hardware can and cannot resolve, per
          species, at each thermal contrast.
        </Callout>
      </section>

      {/* ── Risks ────────────────────────────────────────────────────── */}
      <section className="mx-auto max-w-5xl px-5 py-16 lg:px-8">
        <div className="mb-8">
          <div className="label-eyebrow mb-3">Section 8</div>
          <h2 className="text-3xl font-semibold text-ink-050">Risks and mitigations</h2>
        </div>
        <Panel bodyClass="p-0">
          <ul className="divide-y divide-[--color-hairline]">
            {RISKS.map(([risk, mit]) => (
              <li key={risk} className="grid gap-2 p-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] md:gap-6">
                <p className="text-[13.5px] font-medium text-ink-050 text-pretty">{risk}</p>
                <p className="text-[13.5px] leading-relaxed text-ink-300 text-pretty">{mit}</p>
              </li>
            ))}
          </ul>
        </Panel>
      </section>

      {/* ── Open questions ───────────────────────────────────────────── */}
      <section className="border-t border-[--color-hairline] bg-ink-950">
        <div className="mx-auto max-w-5xl px-5 py-16 lg:px-8">
          <div className="mb-8">
            <div className="label-eyebrow mb-3">Section 9</div>
            <h2 className="text-3xl font-semibold text-ink-050">Open questions</h2>
            <p className="mt-3 max-w-2xl text-[15px] text-ink-200 text-pretty">
              These need to be resolved before or during Phase 0. They materially affect scope and
              equipment decisions, and they are the main gating items before the work can start in
              earnest.
            </p>
          </div>
          <ol className="space-y-3">
            {QUESTIONS.map((q, i) => (
              <li key={i} className="panel-raised flex gap-3 p-5">
                <HelpCircle className="mt-0.5 size-4 shrink-0 text-warn-400" aria-hidden />
                <p className="text-[14px] leading-relaxed text-ink-100 text-pretty">{q}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>
    </>
  )
}

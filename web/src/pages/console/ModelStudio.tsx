import { useEffect, useMemo, useState } from 'react'
import { Brain, GitBranch, Info, Layers, Microscope, TriangleAlert } from 'lucide-react'
import { Badge, Callout, Panel, Segmented, Skeleton, Stat, Table, Td, Tooltip, Tr } from '@/components/ui'
import { ConfusionMatrix, Legend, LineChart, ParityPlot, type Series } from '@/components/charts'
import { api } from '@/lib/api'
import { cn, formula, num, ppm } from '@/lib/format'

const GAS_COLOR: Record<string, string> = {
  CO: '#EA580C', CO2: '#0891B2', NO: '#7C3AED', NO2: '#DB2777',
  SO2: '#B57F04', CH4: '#0D9488', NH3: '#2563EB', H2S: '#DC2626',
}

export default function ModelStudio() {
  const [r, setR] = useState<any>(null)
  const [err, setErr] = useState<string | null>(null)
  const [split, setSplit] = useState<'val' | 'heldout'>('heldout')
  const [parityGas, setParityGas] = useState('CO')

  useEffect(() => {
    api.get('/api/model/report').then(setR).catch((e) => setErr(e.message))
  }, [])

  const stageSeries: Series[] = useMemo(() => {
    if (!r) return []
    return r.stages.map((s: any, i: number) => ({
      key: s.key,
      label: `Stage ${s.key}`,
      // Sequential, not categorical: the stages are an ordered progression, so the
      // ramp runs muted -> saturated rather than five unrelated hues.
      color: ['#6B7C9E', '#B57F04', '#0891B2', '#22C55E', '#67E8F9'][i] ?? '#67E8F9',
      points: s.history.map((h: any, j: number) => ({ x: j, y: h.valF1 ?? 0 })),
    }))
  }, [r])

  if (err) {
    return (
      <Callout tone="warn" title="Training artefact not available">
        Run <code className="font-mono text-beam-300">python ml/run_training.py</code> to build{' '}
        <code className="font-mono">artifacts/model_report.json</code>. This page reads every figure
        from that file rather than hard-coding any of them.
      </Callout>
    )
  }
  if (!r) return <Skeleton className="h-96" />

  const stageD = r.stages.at(-1)
  const cls = r.final.classification[split]
  const reg = r.final.regression[split]
  const conf = r.final.confusion[split]

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="label-eyebrow mb-1">Model studio</div>
          <h1 className="text-2xl font-semibold text-ink-050">Training &amp; evaluation report</h1>
          <p className="mt-1 max-w-2xl text-[14px] text-ink-300 text-pretty">
            Generated {new Date(r.generatedAt).toLocaleString()} in{' '}
            {(r.trainingSeconds / 60).toFixed(1)} minutes on CPU. Every number here comes from that
            run.
          </p>
        </div>
        <Segmented
          label="Evaluation split"
          value={split}
          onChange={setSplit}
          options={[
            { value: 'heldout', label: 'Held-out conditions' },
            { value: 'val', label: 'Validation' },
          ]}
        />
      </header>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Architecture" value={(r.architecture.parameters.total / 1000).toFixed(0)} unit="k params"
          icon={<Brain className="size-4" />} sub={`${r.architecture.parameters.unmixing.toLocaleString()} in the unmixing head`} />
        <Stat label="Calibration frames" value={r.dataset.frames.toLocaleString()}
          icon={<Layers className="size-4" />} sub={`${r.dataset.conditions.toLocaleString()} conditions × ${r.dataset.framesPerCondition} frames`} />
        <Stat label="Mean F1" value={(stageD.heldoutF1 * 100).toFixed(1)} unit="%" tone="ok"
          sub="Held-out: unseen coupon and unseen thermal contrast" />
        <Stat label="Blind-test F1" value={(r.blindTest.meanF1 * 100).toFixed(1)} unit="%"
          icon={<Microscope className="size-4" />} sub={`${r.blindTest.n} unknown mixtures`} />
      </div>

      {/* ── Split honesty — the headline methodological result ───────── */}
      <Panel eyebrow="Evaluation integrity" title="What a random frame split would have claimed">
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] lg:items-center">
          <div className="space-y-3">
            {[
              {
                label: 'Identification (F1)',
                random: r.splitHonesty.randomFrameSplit.f1 * 100,
                honest: r.splitHonesty.conditionWiseSplit.f1 * 100,
                better: 'higher' as const,
                note: 'Near saturation at this dataset size — little headroom left to inflate.',
              },
              {
                label: 'Quantification (mean error)',
                random: r.splitHonesty.randomFrameSplit.maePct,
                honest: r.splitHonesty.conditionWiseSplit.maePct,
                better: 'lower' as const,
                note: 'The harder task, and where the leakage actually shows.',
              },
            ].map((row) => (
              <div key={row.label} className="rounded-lg border border-[--color-hairline] bg-ink-900/50 p-3.5">
                <p className="mb-2 text-[13px] font-medium text-ink-100">{row.label}</p>
                <div className="space-y-1.5">
                  {[
                    { k: 'Random frame split', v: row.random, tone: 'warn' as const },
                    { k: 'Condition-wise split', v: row.honest, tone: 'ok' as const },
                  ].map((b) => (
                    <div key={b.k} className="grid grid-cols-[9.5rem_1fr_3.5rem] items-center gap-2">
                      <span className="text-[11.5px] text-ink-400">{b.k}</span>
                      <span className="h-1.5 overflow-hidden rounded-full bg-ink-750">
                        <span
                          className={cn('block h-full rounded-full', b.tone === 'warn' ? 'bg-warn-500' : 'bg-ok-500')}
                          style={{ width: `${Math.min(100, b.v)}%` }}
                        />
                      </span>
                      <span className={cn('tnum text-right font-mono text-[12.5px]',
                        b.tone === 'warn' ? 'text-warn-400' : 'text-ok-400')}>
                        {b.v.toFixed(1)}%
                      </span>
                    </div>
                  ))}
                </div>
                <p className="mt-2 text-[11.5px] text-ink-400 text-pretty">{row.note}</p>
              </div>
            ))}
            <div className="rounded-lg border border-bad-500/30 bg-bad-500/[0.07] p-3">
              <p className="text-[13px] leading-relaxed text-ink-100">
                Error the honest split reveals:{' '}
                <span className="tnum font-mono font-semibold text-bad-400">
                  +{r.splitHonesty.maeInflationPct.toFixed(1)} points
                </span>{' '}
                of concentration MAE, against{' '}
                <span className="tnum font-mono text-ink-300">
                  {(r.splitHonesty.f1Inflation * 100).toFixed(1)}
                </span>{' '}
                F1 points on identification.
              </p>
            </div>
          </div>
          <div>
            <p className="text-[14px] leading-relaxed text-ink-200 text-pretty">
              {r.splitHonesty.note}
            </p>
            <p className="mt-3 text-[13.5px] leading-relaxed text-ink-300 text-pretty">
              Both rows are the identical architecture trained for the identical number of epochs on
              the identical data. The only difference is the rule deciding which samples are held
              back.
            </p>
            <p className="mt-3 text-[13.5px] leading-relaxed text-ink-300 text-pretty">
              The result is worth stating precisely rather than dramatically. Identification barely
              moves — with{' '}
              <span className="tnum font-mono text-ink-100">
                {r.dataset.frames.toLocaleString()}
              </span>{' '}
              frames the classification task is close to its ceiling and leakage has almost nothing
              left to buy. Quantification is a different story: the random split understates
              concentration error by{' '}
              <span className="tnum font-mono text-warn-400">
                {r.splitHonesty.maeInflationPct.toFixed(1)} points
              </span>
              , which on a system whose whole claim is quantification is the number that would have
              mattered.
            </p>
            <p className="mt-3 text-[13.5px] leading-relaxed text-ink-300 text-pretty">
              Every other figure on this page is the honest split.
            </p>
          </div>
        </div>
      </Panel>

      {/* ── Stage ablation ──────────────────────────────────────────── */}
      <Panel
        eyebrow="Phase 4 progression"
        title="Stage ablation — each row is a separately trained model"
        action={<Legend items={stageSeries.map((s) => ({ key: s.key, label: s.label, color: s.color }))} />}
      >
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
          <LineChart
            series={stageSeries}
            height={250}
            xFormat={(x) => `${Math.round(x) + 1}`}
            yFormat={(y) => y.toFixed(2)}
            yLabel="Validation F1"
          />
          <div className="space-y-2.5">
            {r.stages.map((s: any, i: number) => (
              <div key={s.key} className="rounded-lg border border-[--color-hairline] bg-ink-900/50 p-3">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[13px] font-medium text-ink-050">{s.label}</span>
                  <span className="tnum font-mono text-[15px] font-semibold text-ink-050">
                    {(s.heldoutF1 * 100).toFixed(1)}%
                  </span>
                </div>
                <p className="mt-1 text-[12px] leading-relaxed text-ink-400 text-pretty">{s.description}</p>
                <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[10.5px] text-ink-400">
                  <span>{s.inputBands.length} band{s.inputBands.length > 1 ? 's' : ''}</span>
                  <span>{s.usesUnmixing ? 'unmixing on' : 'no unmixing'}</span>
                  <span>{s.usesRegression ? 'multi-task' : 'classification only'}</span>
                  <span>{s.trainSeconds}s</span>
                </div>
              </div>
            ))}
          </div>
        </div>
        <Callout tone="info" title="Reading the ablation honestly" icon={<Info className="size-4" />}>
          <p>
            Stage A sees one narrowband image and reaches{' '}
            <span className="tnum font-mono text-ink-050">{(r.stages[0].heldoutF1 * 100).toFixed(1)}%</span>.
            Stage B sees the same scenes through all eight filters and reaches{' '}
            <span className="tnum font-mono text-ink-050">{(r.stages[1].heldoutF1 * 100).toFixed(1)}%</span>.
            Architecture and parameter count are unchanged — only the spectral information available
            differs. That gap is the entire argument for a multi-band instrument over a single-band
            one, measured rather than asserted.
          </p>
          <p className="mt-3">
            Stages C and D do <em>not</em> improve on B's F1 —{' '}
            <span className="tnum font-mono text-ink-050">{(r.stages[2].heldoutF1 * 100).toFixed(1)}%</span> and{' '}
            <span className="tnum font-mono text-ink-050">{(r.stages[3].heldoutF1 * 100).toFixed(1)}%</span>{' '}
            against{' '}
            <span className="tnum font-mono text-ink-050">{(r.stages[1].heldoutF1 * 100).toFixed(1)}%</span>.
            That is the correct result and worth stating rather than hiding: once eight bands are
            available, identification is close to its ceiling, and adding a regression head and an
            unmixing stage cannot push it higher.
          </p>
          <p className="mt-3">
            What they add is everything identification alone does not do. Stage C brings
            concentration, cutting mean error from{' '}
            <span className="tnum font-mono text-ink-050">{r.stages[1].heldoutMaePct?.toFixed(0)}%</span> to{' '}
            <span className="tnum font-mono text-ink-050">{r.stages[2].heldoutMaePct?.toFixed(0)}%</span>.
            Stage D brings the per-pixel spatial map that drives the live overlay, an independent
            physics cross-check, and a recovered thermal-contrast field — none of which is an F1
            number, and all of which the product depends on.
          </p>
        </Callout>
      </Panel>

      {/* ── Per-gas performance ─────────────────────────────────────── */}
      <div className="grid gap-6 xl:grid-cols-2">
        <Panel eyebrow={split === 'heldout' ? 'Held-out conditions' : 'Validation'} title="Identification" bodyClass="p-0">
          <div className="px-5">
            <Table head={['Gas', 'Precision', 'Recall', 'F1', 'TP', 'FP', 'FN']}>
              {cls.map((c: any) => (
                <Tr key={c.gas}>
                  <Td>
                    <span className="inline-flex items-center gap-2">
                      <span className="size-2.5 rounded-[3px]" style={{ background: GAS_COLOR[c.gas] }} aria-hidden />
                      <span className="font-mono text-[13px] text-ink-050">{formula(c.gas)}</span>
                    </span>
                  </Td>
                  <Td mono>{(c.precision * 100).toFixed(0)}%</Td>
                  <Td mono>{(c.recall * 100).toFixed(0)}%</Td>
                  <Td mono className={cn(c.f1 > 0.75 ? 'text-ok-400' : c.f1 > 0.5 ? 'text-warn-400' : 'text-bad-400')}>
                    {(c.f1 * 100).toFixed(0)}%
                  </Td>
                  <Td mono className="text-ink-400">{c.tp}</Td>
                  <Td mono className="text-ink-400">{c.fp}</Td>
                  <Td mono className="text-ink-400">{c.fn}</Td>
                </Tr>
              ))}
            </Table>
          </div>
        </Panel>

        <Panel eyebrow={split === 'heldout' ? 'Held-out conditions' : 'Validation'} title="Quantification vs reference analyzer" bodyClass="p-0">
          <div className="px-5">
            <Table head={['Gas', 'n', 'MAE', 'RMSE', 'R²', 'Bias']}>
              {reg.map((c: any) => (
                <Tr key={c.gas}>
                  <Td>
                    <span className="inline-flex items-center gap-2">
                      <span className="size-2.5 rounded-[3px]" style={{ background: GAS_COLOR[c.gas] }} aria-hidden />
                      <span className="font-mono text-[13px] text-ink-050">{formula(c.gas)}</span>
                    </span>
                  </Td>
                  <Td mono className="text-ink-400">{c.n}</Td>
                  <Td mono>{c.maePpm == null ? '—' : ppm(c.maePpm)}</Td>
                  <Td mono className="text-ink-300">{c.rmsePpm == null ? '—' : ppm(c.rmsePpm)}</Td>
                  <Td mono className={cn(
                    c.r2 == null ? 'text-ink-400' : c.r2 > 0.6 ? 'text-ok-400' : c.r2 > 0.2 ? 'text-warn-400' : 'text-bad-400',
                  )}>
                    {c.r2 == null ? '—' : c.r2.toFixed(2)}
                  </Td>
                  <Td mono className="text-ink-300">{c.biasPpm == null ? '—' : ppm(c.biasPpm)}</Td>
                </Tr>
              ))}
            </Table>
          </div>
          <div className="border-t border-[--color-hairline] p-5">
            <p className="text-[12px] leading-relaxed text-ink-400 text-pretty">
              Computed only over samples where the species is actually present. Averaging in
              thousands of true zeros would make any model look excellent — and would say nothing
              about whether it can quantify.
            </p>
          </div>
        </Panel>
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <Panel eyebrow="Where confusions land" title={`Dominant-species confusion — ${(conf.accuracy * 100).toFixed(1)}% correct`}>
          <ConfusionMatrix labels={conf.labels} matrix={conf.matrix} />
        </Panel>

        <Panel
          eyebrow="Agreement"
          title="Predicted vs reference"
          action={
            <select
              value={parityGas}
              onChange={(e) => setParityGas(e.target.value)}
              aria-label="Gas for parity plot"
              className="h-8 cursor-pointer rounded-lg border border-[--color-hairline-strong] bg-ink-850 px-2 text-[12px] text-ink-050"
            >
              {Object.keys(r.final.parity).map((g) => <option key={g} value={g}>{g}</option>)}
            </select>
          }
        >
          <ParityPlot
            points={r.final.parity[parityGas] ?? []}
            color={GAS_COLOR[parityGas] ?? '#0891B2'}
            label={parityGas}
          />
          <p className="mt-2 text-[12px] leading-relaxed text-ink-400 text-pretty">
            Points on the dashed line are exact agreement with the reference analyzer. Spread
            perpendicular to it is random error; systematic displacement from it is bias.
          </p>
        </Panel>
      </div>

      {/* ── Sensitivity ─────────────────────────────────────────────── */}
      <Panel eyebrow="Phase 5" title="Where the model degrades, and why">
        <div className="grid gap-6 lg:grid-cols-2">
          <div>
            <h3 className="mb-3 text-[13.5px] font-medium text-ink-100">By thermal contrast</h3>
            <ul className="space-y-1.5">
              {r.sensitivity.byThermalContrast.filter((b: any) => b.f1 != null).map((b: any) => (
                <li key={b.deltaTK} className="grid grid-cols-[4.5rem_1fr_3rem] items-center gap-2">
                  <span className={cn('tnum font-mono text-[12px]', Math.abs(b.deltaTK) < 3 ? 'text-bad-400' : 'text-ink-200')}>
                    {b.deltaTK > 0 ? '+' : ''}{b.deltaTK} K
                  </span>
                  <span className="h-2 overflow-hidden rounded-full bg-ink-750">
                    <span className="block h-full rounded-full"
                      style={{ width: `${b.f1 * 100}%`, background: Math.abs(b.deltaTK) < 3 ? '#EF4444' : '#22C55E' }} />
                  </span>
                  <span className="tnum text-right font-mono text-[12px] text-ink-100">
                    {(b.f1 * 100).toFixed(0)}%
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-[12px] leading-relaxed text-ink-400 text-pretty">
              The collapse near zero is not a training failure. It is the radiative-transfer model
              working correctly: no thermal contrast, no signal, for any concentration.
            </p>
          </div>

          <div>
            <h3 className="mb-3 text-[13.5px] font-medium text-ink-100">By mixture complexity</h3>
            <ul className="space-y-1.5">
              {r.sensitivity.byMixtureKind.filter((b: any) => b.f1 != null).map((b: any) => (
                <li key={b.kind} className="grid grid-cols-[4.5rem_1fr_3rem] items-center gap-2">
                  <span className="font-mono text-[12px] text-ink-200">{b.kind}</span>
                  <span className="h-2 overflow-hidden rounded-full bg-ink-750">
                    <span className="block h-full rounded-full bg-beam-500" style={{ width: `${b.f1 * 100}%` }} />
                  </span>
                  <span className="tnum text-right font-mono text-[12px] text-ink-100">
                    {(b.f1 * 100).toFixed(0)}%
                  </span>
                </li>
              ))}
            </ul>
            <h3 className="mt-5 mb-3 text-[13.5px] font-medium text-ink-100">By path length</h3>
            <ul className="space-y-1.5">
              {r.sensitivity.byPathLength.filter((b: any) => b.f1 != null).map((b: any) => (
                <li key={b.pathLengthM} className="grid grid-cols-[4.5rem_1fr_3rem] items-center gap-2">
                  <span className="tnum font-mono text-[12px] text-ink-200">{b.pathLengthM} m</span>
                  <span className="h-2 overflow-hidden rounded-full bg-ink-750">
                    <span className="block h-full rounded-full bg-beam-500" style={{ width: `${b.f1 * 100}%` }} />
                  </span>
                  <span className="tnum text-right font-mono text-[12px] text-ink-100">
                    {(b.f1 * 100).toFixed(0)}%
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Panel>

      {/* ── Domain gap ──────────────────────────────────────────────── */}
      {r.domainGap?.rows?.length === 2 && (
        <Panel
          eyebrow="Phase 5 · lab-to-field"
          title="The domain gap, measured and then closed"
          action={
            <Badge tone="accent">{r.domainGap.heldOutFieldFrames} held-out plumes</Badge>
          }
        >
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
            <div className="space-y-3">
              {r.domainGap.rows.map((row: any, i: number) => (
                <div
                  key={row.stage}
                  className={cn(
                    'rounded-lg border p-4',
                    i === 0
                      ? 'border-bad-500/30 bg-bad-500/[0.06]'
                      : 'border-ok-500/30 bg-ok-500/[0.06]',
                  )}
                >
                  <div className="mb-2 flex items-baseline justify-between gap-3">
                    <span className="text-[13.5px] font-medium text-ink-050">
                      Stage {row.stage} — {row.label}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    {[
                      ['On plumes (F1)', `${(row.fieldF1 * 100).toFixed(1)}%`, i === 0 ? 'bad' : 'ok'],
                      ['On plumes (MAE)', row.fieldMaePct == null ? '—' : `${row.fieldMaePct.toFixed(0)}%`, i === 0 ? 'bad' : 'ok'],
                      ['On chamber (F1)', `${(row.chamberF1 * 100).toFixed(1)}%`, 'neutral'],
                    ].map(([k, v, tone]) => (
                      <div key={k as string}>
                        <div className="label-eyebrow">{k}</div>
                        <div className={cn('tnum mt-0.5 font-mono text-[17px] font-semibold',
                          tone === 'bad' ? 'text-bad-400' : tone === 'ok' ? 'text-ok-400' : 'text-ink-100')}>
                          {v}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}

              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-lg border border-[--color-hairline] bg-ink-900/50 p-3">
                  <div className="label-eyebrow">Identification recovered</div>
                  <div className="tnum mt-1 font-mono text-[18px] font-semibold text-ok-400">
                    +{(r.domainGap.f1Gap * 100).toFixed(1)} pts
                  </div>
                </div>
                <div className="rounded-lg border border-[--color-hairline] bg-ink-900/50 p-3">
                  <div className="label-eyebrow">Error removed</div>
                  <div className="tnum mt-1 font-mono text-[18px] font-semibold text-ok-400">
                    {r.domainGap.maeGapPct == null ? '—' : `−${r.domainGap.maeGapPct.toFixed(0)} pts`}
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <p className="text-[14px] leading-relaxed text-ink-200 text-pretty">
                {r.domainGap.note}
              </p>
              <p className="text-[13.5px] leading-relaxed text-ink-300 text-pretty">
                This is the single most important negative result in the project, and it is
                exactly what the proposal predicts: a model calibrated in a sealed cell — uniform
                fill, fixed path, controlled contrast — does not automatically transfer to a
                turbulent plume against open sky, where concentration and chord length both vary
                steeply across the frame and most of the image is background.
              </p>
              <p className="text-[13.5px] leading-relaxed text-ink-300 text-pretty">
                The fix is not a better network. It is more representative calibration data, which
                is why the chamber protocol is written to be re-runnable and why field scenes were
                folded into the sweep rather than the architecture being tuned against them.
              </p>
              {r.domainGap.chamberRegression != null && (
                <p className="text-[13px] leading-relaxed text-ink-400 text-pretty">
                  Chamber performance changed by{' '}
                  <span className={cn('tnum font-mono',
                    r.domainGap.chamberRegression < -0.02 ? 'text-warn-400' : 'text-ink-200')}>
                    {r.domainGap.chamberRegression >= 0 ? '+' : ''}
                    {(r.domainGap.chamberRegression * 100).toFixed(1)} F1 points
                  </span>{' '}
                  after adaptation — worth watching, because buying field accuracy at the cost of
                  the calibrated regime would be a poor trade.
                </p>
              )}
            </div>
          </div>
        </Panel>
      )}

      {/* ── Blind test ──────────────────────────────────────────────── */}
      <Panel
        eyebrow="Phase 5 blind test"
        title={`${r.blindTest.n} unknown mixtures, evaluated before the answer was revealed`}
        action={<Badge tone="accent">MAE {r.blindTest.meanMaePct.toFixed(0)}%</Badge>}
        bodyClass="p-0"
      >
        <div className="max-h-96 overflow-y-auto px-5">
          <Table head={['#', 'Actually present', 'Model reported', 'ΔT', 'Path', 'Background']}>
            {r.blindTest.samples.slice(0, 24).map((s: any) => (
              <Tr key={s.id}>
                <Td mono className="text-ink-400">{s.id}</Td>
                <Td>
                  <div className="flex flex-wrap gap-1">
                    {Object.entries(s.gases).length === 0 ? (
                      <span className="text-[12px] text-ink-400">— empty —</span>
                    ) : (
                      Object.entries(s.gases).map(([g, v]) => (
                        <span key={g} className="rounded border border-[--color-hairline] px-1.5 py-0.5 font-mono text-[11px] text-ink-100">
                          {formula(g)} {ppm(v as number, { unit: false })}
                        </span>
                      ))
                    )}
                  </div>
                </Td>
                <Td>
                  <div className="flex flex-wrap gap-1">
                    {Object.entries(s.predicted).length === 0 ? (
                      <span className="text-[12px] text-ink-400">— nothing —</span>
                    ) : (
                      Object.entries(s.predicted).map(([g, v]) => {
                        const correct = g in s.gases
                        return (
                          <span key={g} className={cn(
                            'rounded border px-1.5 py-0.5 font-mono text-[11px]',
                            correct ? 'border-ok-500/35 text-ok-400' : 'border-bad-500/35 text-bad-400',
                          )}>
                            {formula(g)} {ppm(v as number, { unit: false })}
                          </span>
                        )
                      })
                    )}
                  </div>
                </Td>
                <Td mono className={Math.abs(s.deltaTK) < 3 ? 'text-warn-400' : 'text-ink-300'}>
                  {s.deltaTK > 0 ? '+' : ''}{s.deltaTK}
                </Td>
                <Td mono className="text-ink-300">{s.pathLengthM}m</Td>
                <Td className="text-[12px] text-ink-400">{s.background.replace('_', ' ')}</Td>
              </Tr>
            ))}
          </Table>
        </div>
        <div className="border-t border-[--color-hairline] p-5">
          <p className="text-[12.5px] leading-relaxed text-ink-400 text-pretty">{r.blindTest.note}</p>
        </div>
      </Panel>

      <Panel eyebrow="Architecture" title={r.architecture.name}>
        <p className="text-[14px] leading-relaxed text-ink-200 text-pretty">{r.architecture.notes}</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-4">
          {Object.entries(r.architecture.parameters).map(([k, v]) => (
            <div key={k} className="rounded-lg border border-[--color-hairline] bg-ink-900/50 px-3 py-2">
              <div className="label-eyebrow">{k}</div>
              <div className="tnum mt-1 font-mono text-[15px] text-ink-050">
                {(v as number).toLocaleString()}
              </div>
            </div>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap gap-1.5">
          {r.dataset.bands.map((b: string) => (
            <Badge key={b} tone="neutral">{b}</Badge>
          ))}
        </div>
      </Panel>
    </div>
  )
}

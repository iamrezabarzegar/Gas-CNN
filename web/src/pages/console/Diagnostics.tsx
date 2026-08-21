import { useEffect, useState } from 'react'
import {
  Activity, AlertTriangle, Ban, CircleCheck, Gauge, Radar, RefreshCw, Thermometer,
} from 'lucide-react'
import { Badge, Callout, Panel, Skeleton, Stat, Table, Td, Tooltip, Tr } from '@/components/ui'
import { Meter } from '@/components/charts'
import { api } from '@/lib/api'
import { useUi } from '@/lib/store'
import { cn, formula, num, ppm, timeAgo } from '@/lib/format'

export default function Diagnostics() {
  const { scenario, deviceId } = useUi()
  const [d, setD] = useState<any>(null)

  useEffect(() => {
    api.get(`/api/diagnostics?device_id=${deviceId}&scenario=${scenario}`).then(setD).catch(() => {})
  }, [scenario, deviceId])

  if (!d) return <Skeleton className="h-96" />

  const ood = d.oodScore as number
  const contrastLow = Math.abs(d.thermalContrastK) < 2.5
  const contrastErr = d.estimatedContrastK - d.thermalContrastK

  return (
    <div className="space-y-6">
      <header>
        <div className="label-eyebrow mb-1">Diagnostics</div>
        <h1 className="text-2xl font-semibold text-ink-050">Model confidence &amp; calibration health</h1>
        <p className="mt-1 max-w-2xl text-[14px] text-ink-300 text-pretty">
          Everything the system knows about whether its own numbers should be trusted right now.
        </p>
      </header>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Out-of-distribution"
          value={ood.toFixed(2)}
          tone={ood > 1 ? 'bad' : ood > 0.7 ? 'warn' : 'ok'}
          icon={<Radar className="size-4" />}
          sub="Mahalanobis distance in feature space; 1.00 is the calibration 99th percentile."
        />
        <Stat
          label="Thermal contrast"
          value={d.thermalContrastK.toFixed(1)}
          unit="K"
          tone={contrastLow ? 'bad' : Math.abs(d.thermalContrastK) < 6 ? 'warn' : 'ok'}
          icon={<Thermometer className="size-4" />}
          sub="Detection requires roughly >3 K. Below that the physics erases the gas."
        />
        <Stat
          label="Hours since NUC"
          value={num(d.calibration.hoursSinceNuc, 1)}
          tone={d.calibration.nucDue ? 'warn' : 'ok'}
          icon={<RefreshCw className="size-4" />}
          sub={d.calibration.nucDue ? 'Non-uniformity correction overdue' : 'Within schedule'}
        />
        <Stat
          label="Held-out F1"
          value={d.generalisation.heldoutF1 ? (d.generalisation.heldoutF1 * 100).toFixed(1) : '—'}
          unit="%"
          icon={<Gauge className="size-4" />}
          sub="On structurally unseen conditions, not a random split."
        />
      </div>

      {contrastLow && (
        <Callout tone="bad" title="Thermal contrast below the detection floor" icon={<Thermometer className="size-4" />}>
          The measured signal is proportional to the radiance difference between gas and background.
          At {d.thermalContrastK.toFixed(1)} K that difference is essentially zero, so the
          concentration estimates below carry no information regardless of what is actually in the
          plume. Treat them as unavailable, not as low.
        </Callout>
      )}
      {ood > 1 && (
        <Callout tone="warn" title="Live conditions outside the calibration envelope" icon={<AlertTriangle className="size-4" />}>
          Features from the current frames sit beyond the 99th percentile of the training
          distribution. The model does not fail loudly outside its envelope — it extrapolates and
          returns a confident number. Cross-check against the fused sensors before acting.
        </Callout>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <Panel eyebrow="Per-species" title="Confidence and predictive uncertainty" bodyClass="p-0">
          <div className="px-5">
            <Table head={['Gas', 'Estimate', 'Uncertainty', 'Confidence', 'Physics cross-check', 'State']}>
              {d.perGas.map((g: any) => {
                const delta =
                  g.physicsPpm > 0 && g.ppm > 0
                    ? ((g.physicsPpm - g.ppm) / Math.max(g.ppm, 1e-6)) * 100
                    : null
                return (
                  <Tr key={g.gas}>
                    <Td>
                      <span className="inline-flex items-center gap-2">
                        <span className="size-2.5 rounded-[3px]" style={{ background: g.color }} aria-hidden />
                        <span className="font-mono text-[13px] text-ink-050">{formula(g.gas)}</span>
                      </span>
                    </Td>
                    <Td mono>{ppm(g.ppm)}</Td>
                    <Td mono className="text-ink-300">±{ppm(g.sigmaPpm, { unit: false })}</Td>
                    <Td>
                      <div className="w-24">
                        <Meter value={g.confidence} max={1} thresholds={{ warn: 0.55 }} />
                        <span className="tnum mt-0.5 block font-mono text-[11px] text-ink-300">
                          {(g.confidence * 100).toFixed(0)}%
                        </span>
                      </div>
                    </Td>
                    <Td mono className="text-ink-300">
                      <Tooltip label="Independent estimate from the unmixing head's column density divided by path length. Large disagreement means the two paths through the model are inconsistent.">
                        <span>
                          {ppm(g.physicsPpm)}
                          {delta != null && Math.abs(delta) > 40 && (
                            <span className="ml-1 text-warn-400">⚠</span>
                          )}
                        </span>
                      </Tooltip>
                    </Td>
                    <Td>
                      {g.detected ? (
                        <Badge tone="ok" dot>detected</Badge>
                      ) : (
                        <Badge tone="neutral">below threshold</Badge>
                      )}
                    </Td>
                  </Tr>
                )
              })}
            </Table>
          </div>
        </Panel>

        <div className="space-y-6">
          <Panel eyebrow="Sensor fusion" title="Conventional instruments">
            {d.fusedSensors.map((s: any) => (
              <div key={s.gas} className="space-y-2">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[13.5px] text-ink-050">{s.name}</span>
                  <span className="tnum font-mono text-[18px] font-semibold text-ink-050">
                    {s.value} <span className="text-[12px] font-normal text-ink-400">{s.unit}</span>
                  </span>
                </div>
                <div className="rounded-lg border border-warn-500/25 bg-warn-500/[0.06] p-3">
                  <div className="mb-1 flex items-center gap-1.5">
                    <Ban className="size-3.5 text-warn-400" aria-hidden />
                    <span className="label-eyebrow text-warn-400">Not optically observable</span>
                  </div>
                  <p className="text-[12.5px] leading-relaxed text-ink-200 text-pretty">{s.note}</p>
                </div>
              </div>
            ))}
          </Panel>

          <Panel eyebrow="Thermal contrast" title="Estimated vs actual">
            <div className="space-y-3">
              <div className="flex items-baseline justify-between">
                <span className="text-[13px] text-ink-300">Scene truth</span>
                <span className="tnum font-mono text-[15px] text-ink-050">
                  {d.thermalContrastK.toFixed(2)} K
                </span>
              </div>
              <div className="flex items-baseline justify-between">
                <span className="text-[13px] text-ink-300">Recovered by the unmixing head</span>
                <span className="tnum font-mono text-[15px] text-ink-050">
                  {d.estimatedContrastK.toFixed(2)} K
                </span>
              </div>
              <div className="flex items-baseline justify-between border-t border-[--color-hairline] pt-2">
                <span className="text-[13px] text-ink-300">Error</span>
                <span
                  className={cn(
                    'tnum font-mono text-[15px]',
                    Math.abs(contrastErr) > 8 ? 'text-warn-400' : 'text-ok-400',
                  )}
                >
                  {contrastErr >= 0 ? '+' : ''}{contrastErr.toFixed(2)} K
                </span>
              </div>
            </div>
            <p className="mt-3 border-t border-[--color-hairline] pt-3 text-[12px] leading-relaxed text-ink-400 text-pretty">
              The decoder recovers thermal contrast jointly with concentration, because the two are
              entangled in every measurement — the same optical depth produces a different signal at
              a different ΔT. Getting contrast wrong biases concentration directly, so this
              disagreement is a leading indicator for the numbers above.
            </p>
          </Panel>

          <Panel eyebrow="Device" title="Calibration schedule">
            <dl className="space-y-2 text-[13px]">
              {[
                ['Serial', d.device.serial],
                ['Camera', d.device.camera],
                ['Edge compute', d.device.compute],
                ['Firmware', d.device.firmware],
                ['Model', d.modelVersion],
                ['Last NUC', `${timeAgo(d.calibration.lastNuc)}`],
                ['Optical path', `${d.device.path_length_m} m`],
              ].map(([k, v]) => (
                <div key={k as string} className="flex items-baseline justify-between gap-3">
                  <dt className="shrink-0 text-ink-400">{k}</dt>
                  <dd className="truncate text-right font-mono text-[12px] text-ink-100">{v}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-3 border-t border-[--color-hairline] pt-3 text-[12px] leading-relaxed text-ink-400 text-pretty">
              {d.calibration.note}
            </p>
          </Panel>
        </div>
      </div>
    </div>
  )
}

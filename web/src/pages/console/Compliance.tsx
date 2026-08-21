import { useEffect, useState } from 'react'
import { ClipboardCheck, Download, FileWarning, Printer, ShieldAlert } from 'lucide-react'
import { Badge, Button, Callout, Panel, Segmented, Skeleton, Table, Td, Tr } from '@/components/ui'
import { api } from '@/lib/api'
import { useAuth, useUi } from '@/lib/store'
import { cn, dateOnly, dateTime, formula, num, ppm } from '@/lib/format'

export default function Compliance() {
  const { deviceId } = useUi()
  const user = useAuth((s) => s.user)
  const [device, setDevice] = useState(deviceId)
  const [devices, setDevices] = useState<any[]>([])
  const [days, setDays] = useState('30')
  const [rep, setRep] = useState<any>(null)

  useEffect(() => {
    api.get<any[]>('/api/devices').then(setDevices).catch(() => {})
  }, [])
  useEffect(() => {
    setRep(null)
    api.get(`/api/compliance/report?device_id=${device}&days=${days}`).then(setRep).catch(() => {})
  }, [device, days])

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4 print:hidden">
        <div>
          <div className="label-eyebrow mb-1">Compliance</div>
          <h1 className="text-2xl font-semibold text-ink-050">Reporting summary</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={device}
            onChange={(e) => setDevice(Number(e.target.value))}
            aria-label="Device"
            className="h-9 cursor-pointer rounded-lg border border-[--color-hairline-strong] bg-ink-850 px-2.5 text-[13px] text-ink-050"
          >
            {devices.map((d) => <option key={d.id} value={d.id}>{d.serial}</option>)}
          </select>
          <Segmented
            label="Period"
            size="sm"
            value={days}
            onChange={setDays}
            options={[
              { value: '7', label: '7 d' },
              { value: '30', label: '30 d' },
              { value: '90', label: '90 d' },
            ]}
          />
          <Button size="sm" variant="secondary" icon={<Printer className="size-3.5" />}
            onClick={() => window.print()}>
            Print
          </Button>
        </div>
      </header>

      {!rep ? (
        <Skeleton className="h-96" />
      ) : (
        <>
          <Callout tone="warn" title="This is not a certified compliance report" icon={<ShieldAlert className="size-4" />}>
            {rep.caveat}
          </Callout>

          <Panel eyebrow="Report header" title="Monitoring period summary">
            <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
              {[
                ['Facility', rep.device.site_name],
                ['Location', rep.device.location],
                ['Process', rep.device.process],
                ['Fuel', rep.device.fuel],
                ['Monitoring point', `${rep.device.label} (${rep.device.serial})`],
                ['Stack height', `${rep.device.stack_h_m} m`],
                ['Instrument', rep.device.camera],
                ['Model version', rep.device.model_version],
                ['Optical path length', `${rep.device.path_length_m} m`],
                ['Period start', dateOnly(rep.periodStart)],
                ['Period end', dateOnly(rep.periodEnd)],
                ['Data availability', `${rep.dataAvailabilityPct}%`],
              ].map(([k, v]) => (
                <div key={k as string}>
                  <dt className="label-eyebrow">{k}</dt>
                  <dd className="mt-0.5 text-[13.5px] text-ink-050">{v}</dd>
                </div>
              ))}
            </dl>
          </Panel>

          <Panel eyebrow="Measured species" title="Concentration summary" bodyClass="p-0">
            <div className="px-5">
              <Table head={['Gas', 'Samples', 'Mean', 'Peak', 'Alarm threshold', 'Exceedances', '% of period', 'Mean confidence']}>
                {rep.rows.map((r: any) => (
                  <Tr key={r.gas}>
                    <Td mono className="text-ink-050">{formula(r.gas)}</Td>
                    <Td mono className="text-ink-400">{r.samples.toLocaleString()}</Td>
                    <Td mono>{ppm(r.meanPpm)}</Td>
                    <Td mono>{ppm(r.peakPpm)}</Td>
                    <Td mono className="text-ink-300">{r.thresholdPpm ? ppm(r.thresholdPpm) : '—'}</Td>
                    <Td mono className={cn(r.exceedances > 0 ? 'text-warn-400' : 'text-ink-400')}>
                      {r.thresholdPpm ? r.exceedances.toLocaleString() : '—'}
                    </Td>
                    <Td mono className={cn(r.exceedancePct > 5 ? 'text-bad-400' : 'text-ink-300')}>
                      {r.thresholdPpm ? `${r.exceedancePct}%` : '—'}
                    </Td>
                    <Td mono className="text-ink-300">{(r.meanConfidence * 100).toFixed(1)}%</Td>
                  </Tr>
                ))}
              </Table>
            </div>
          </Panel>

          <div className="grid gap-6 lg:grid-cols-2">
            <Panel eyebrow="Alarm events" title="Threshold crossings in period" bodyClass="p-0">
              {rep.events.length ? (
                <div className="px-5">
                  <Table head={['Gas', 'Level', 'Events']}>
                    {rep.events.map((e: any, i: number) => (
                      <Tr key={i}>
                        <Td mono className="text-ink-050">{formula(e.gas)}</Td>
                        <Td><Badge tone={e.level === 'critical' ? 'bad' : 'warn'}>{e.level}</Badge></Td>
                        <Td mono>{e.c}</Td>
                      </Tr>
                    ))}
                  </Table>
                </div>
              ) : (
                <p className="p-5 text-[13px] text-ink-400">No threshold crossings recorded.</p>
              )}
            </Panel>

            <Panel eyebrow="Provenance" title="How this report was produced">
              <dl className="space-y-2.5 text-[13px]">
                {[
                  ['Generated by', rep.generatedBy],
                  ['Generated at', dateTime(rep.generatedAt)],
                  ['Source', 'Stored CNN inference results (source = cnn)'],
                  ['O₂ readings', 'Excluded — sourced from a fused point sensor, not this pipeline'],
                  ['Audit', 'This generation is recorded in the append-only audit log'],
                ].map(([k, v]) => (
                  <div key={k} className="flex items-baseline justify-between gap-3">
                    <dt className="shrink-0 text-ink-400">{k}</dt>
                    <dd className="text-right text-ink-100">{v}</dd>
                  </div>
                ))}
              </dl>
            </Panel>
          </div>

          <Panel eyebrow="Required reading" title="What would have to change for this to be a compliance submission">
            <ul className="space-y-3 text-[13.5px] leading-relaxed text-ink-200">
              {[
                ['Oxygen correction', 'Limits are referenced to a stated O₂ content — commonly 3%, 6% or 15% depending on equipment class. Applying that correction requires the fused O₂ measurement and is not done in the figures above.'],
                ['Mass concentration, not ppm', 'Permits are written in mg/Nm³ or as a mass rate on a dry basis. Converting requires flue gas flow, temperature, pressure and moisture, none of which this instrument measures.'],
                ['Regulatory averaging', 'Half-hourly, daily or monthly averages against defined validity rules, not instantaneous values averaged for convenience.'],
                ['Instrument certification', 'A reporting CEMS is subject to certification, defined calibration intervals, relative accuracy test audits against a reference method, and availability requirements.'],
              ].map(([t, b]) => (
                <li key={t} className="flex gap-3">
                  <FileWarning className="mt-0.5 size-4 shrink-0 text-warn-400" aria-hidden />
                  <div>
                    <p className="font-medium text-ink-050">{t}</p>
                    <p className="mt-0.5 text-ink-300 text-pretty">{b}</p>
                  </div>
                </li>
              ))}
            </ul>
          </Panel>
        </>
      )}
    </div>
  )
}

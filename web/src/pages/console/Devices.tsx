import { useEffect, useState } from 'react'
import { Cpu, MapPin, Radio, Wrench } from 'lucide-react'
import { Badge, Panel, Skeleton, StatusDot } from '@/components/ui'
import { api } from '@/lib/api'
import { timeAgo } from '@/lib/format'

export default function Devices() {
  const [sites, setSites] = useState<any[] | null>(null)
  useEffect(() => {
    api.get<any[]>('/api/sites').then(setSites).catch(() => {})
  }, [])

  if (!sites) return <Skeleton className="h-96" />

  return (
    <div className="space-y-6">
      <header>
        <div className="label-eyebrow mb-1">Fleet</div>
        <h1 className="text-2xl font-semibold text-ink-050">Sites &amp; edge devices</h1>
        <p className="mt-1 max-w-2xl text-[14px] text-ink-300 text-pretty">
          Inference runs on the edge unit at each monitoring point, so a lost network link degrades
          reporting rather than detection.
        </p>
      </header>

      {sites.map((site) => (
        <Panel
          key={site.id}
          eyebrow={
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="size-3" aria-hidden /> {site.location}
            </span>
          }
          title={site.name}
          action={<Badge tone="neutral">{site.devices.length} device{site.devices.length > 1 ? 's' : ''}</Badge>}
        >
          <dl className="mb-5 grid gap-x-8 gap-y-2 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ['Process', site.process],
              ['Fuel', site.fuel],
              ['Stack height', `${site.stack_h_m} m`],
              ['Commissioned', site.commissioned],
            ].map(([k, v]) => (
              <div key={k as string}>
                <dt className="label-eyebrow">{k}</dt>
                <dd className="mt-0.5 text-[13.5px] text-ink-050">{v}</dd>
              </div>
            ))}
          </dl>

          <div className="grid gap-4 lg:grid-cols-2">
            {site.devices.map((d: any) => (
              <article key={d.id} className="rounded-xl border border-[--color-hairline] bg-ink-900/50 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-mono text-[13px] font-medium text-ink-050">{d.serial}</p>
                    <p className="mt-0.5 text-[12.5px] text-ink-300">{d.label}</p>
                  </div>
                  <StatusDot status={d.status} />
                </div>

                <dl className="mt-4 space-y-1.5 text-[12px]">
                  {[
                    [<Radio className="size-3" aria-hidden key="c" />, 'Camera', d.camera],
                    [<Cpu className="size-3" aria-hidden key="p" />, 'Compute', d.compute],
                    [<Wrench className="size-3" aria-hidden key="f" />, 'Firmware', d.firmware],
                  ].map(([icon, k, v]) => (
                    <div key={k as string} className="flex items-baseline gap-2">
                      <dt className="flex w-20 shrink-0 items-center gap-1.5 text-ink-400">
                        {icon}
                        {k}
                      </dt>
                      <dd className="min-w-0 flex-1 truncate text-ink-100">{v}</dd>
                    </div>
                  ))}
                </dl>

                <div className="mt-4 grid grid-cols-3 gap-2 border-t border-[--color-hairline] pt-3">
                  {[
                    ['Last seen', timeAgo(d.last_seen)],
                    ['Last NUC', timeAgo(d.last_nuc)],
                    ['Path', `${d.path_length_m} m`],
                  ].map(([k, v]) => (
                    <div key={k}>
                      <div className="label-eyebrow">{k}</div>
                      <div className="tnum mt-0.5 font-mono text-[12px] text-ink-100">{v}</div>
                    </div>
                  ))}
                </div>

                {d.status === 'degraded' && (
                  <p className="mt-3 rounded-lg border border-warn-500/25 bg-warn-500/[0.07] px-2.5 py-1.5 text-[11.5px] text-warn-400">
                    Degraded: elevated spatial noise floor. Non-uniformity correction and an optics
                    inspection are indicated before its readings are relied on.
                  </p>
                )}
              </article>
            ))}
          </div>
        </Panel>
      ))}

      <Panel eyebrow="Deployment" title="Why inference runs at the edge">
        <div className="grid gap-5 md:grid-cols-3">
          {[
            ['No cloud dependency', 'A Jetson-class unit runs the model locally. Losing the network delays reporting; it does not stop detection, which matters when the thing being detected is a leak.'],
            ['Bandwidth', 'Streaming eight raw bands at 8 Hz from every stack is not viable over plant networks. The edge unit ships concentrations and events, and raw frames only on demand.'],
            ['Sensor fusion at the point of measurement', 'Existing O₂ and other point sensors at the same outlet are read locally and cross-checked against the CNN output, which is what surfaces calibration drift early.'],
          ].map(([t, b]) => (
            <div key={t}>
              <p className="text-[14px] font-medium text-ink-050">{t}</p>
              <p className="mt-1.5 text-[13px] leading-relaxed text-ink-300 text-pretty">{b}</p>
            </div>
          ))}
        </div>
      </Panel>
    </div>
  )
}

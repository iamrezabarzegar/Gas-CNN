import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity, AlertTriangle, ArrowRight, Boxes, Brain, Database, Radio, Sparkles,
} from 'lucide-react'
import { Badge, Callout, EmptyState, Panel, Skeleton, Stat, StatusDot } from '@/components/ui'
import { BarRows, Sparkline } from '@/components/charts'
import { api } from '@/lib/api'
import { useUi } from '@/lib/store'
import { useHistory, useLive } from '@/lib/useLive'
import { cn, dateTime, formula, ppm, ppmOrPct, timeAgo } from '@/lib/format'

export default function Overview() {
  const { scenario } = useUi()
  const { frame, connected } = useLive(scenario)
  const history = useHistory(frame)
  const [data, setData] = useState<any>(null)

  useEffect(() => {
    api.get('/api/overview?scenario=' + scenario).then(setData).catch(() => {})
  }, [scenario])

  const detected = frame?.gases.filter((g) => g.detected) ?? []
  const overLimit = frame?.gases.filter((g) => g.limitPpm != null && g.ppm > g.limitPpm) ?? []

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="label-eyebrow mb-1">Console</div>
          <h1 className="text-2xl font-semibold text-ink-050">Operations overview</h1>
        </div>
        <Badge tone={connected ? 'ok' : 'warn'} dot>
          {connected ? 'live' : 'reconnecting'}
        </Badge>
      </header>

      {overLimit.length > 0 && (
        <Callout
          tone="bad"
          title={`${overLimit.length} species above its configured alarm threshold`}
          icon={<AlertTriangle className="size-4" />}
        >
          {overLimit.map((g) => `${g.gas} at ${ppm(g.ppm)}`).join(', ')}. Thresholds are
          operator-configured alarm levels, not permit limits — see the compliance page for the
          distinction.
        </Callout>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Species detected"
          value={frame ? detected.length : '—'}
          unit={`/ ${frame?.gases.length ?? 8}`}
          icon={<Activity className="size-4" />}
          sub={detected.map((g) => formula(g.gas)).join(' · ') || 'none above threshold'}
        />
        <Stat
          label="Open alerts"
          value={data?.openAlerts ?? '—'}
          tone={data?.openAlerts > 0 ? 'warn' : 'ok'}
          icon={<AlertTriangle className="size-4" />}
          sub={`${data?.criticalLast7d ?? 0} critical in the last 7 days`}
        />
        <Stat
          label="Devices online"
          value={data ? (data.deviceStatus.online ?? 0) : '—'}
          unit={`/ ${data ? Object.values(data.deviceStatus).reduce((a: any, b: any) => a + b, 0) : '—'}`}
          icon={<Boxes className="size-4" />}
          sub={data?.deviceStatus.degraded ? `${data.deviceStatus.degraded} degraded` : 'all healthy'}
        />
        <Stat
          label="Stored readings"
          value={data ? (data.totalReadings / 1000).toFixed(0) + 'k' : '—'}
          icon={<Database className="size-4" />}
          sub={`${data?.calibrationRuns ?? 0} chamber runs logged`}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <Panel
          eyebrow="Right now"
          title="Live concentration"
          action={
            <Link to="/console/live" className="inline-flex items-center gap-1 text-[12.5px] text-beam-300 hover:text-beam-200">
              Live view <ArrowRight className="size-3.5" />
            </Link>
          }
          bodyClass="p-0"
        >
          {frame ? (
            <ul className="divide-y divide-[--color-hairline]">
              {frame.gases.map((g) => (
                <li key={g.gas} className="grid grid-cols-[auto_1fr_auto_auto] items-center gap-3 px-5 py-2.5">
                  <span className="size-2.5 rounded-[3px]" style={{ background: g.color }} aria-hidden />
                  <div className="min-w-0">
                    <span className="font-mono text-[13px] text-ink-050">{formula(g.gas)}</span>
                    {g.limitPpm != null && (
                      <span className="ml-2 font-mono text-[11px] text-ink-400">
                        limit {ppm(g.limitPpm, { unit: false })}
                      </span>
                    )}
                  </div>
                  <Sparkline values={history[g.gas] ?? []} color={g.color} limit={g.limitPpm} width={70} height={24} />
                  <span
                    className={cn(
                      'tnum w-[4.6rem] text-right font-mono text-[14px] font-semibold',
                      g.limitPpm != null && g.ppm > g.limitPpm ? 'text-bad-400' : 'text-ink-050',
                    )}
                  >
                    {ppmOrPct(g.ppm, g.gas)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="space-y-2 p-5">
              {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-9" />)}
            </div>
          )}
        </Panel>

        <div className="space-y-6">
          <Panel eyebrow="Process context" title="Operating state">
            {frame ? (
              <BarRows
                rows={[
                  { key: 'load', label: 'Load', value: frame.process.loadPct, color: '#0891B2' },
                  { key: 'firing', label: 'Firing', value: frame.process.firingRatePct, color: '#0891B2' },
                  { key: 'o2', label: 'O₂', value: frame.process.excessO2Pct, color: '#B57F04' },
                  { key: 'afr', label: 'AFR', value: frame.process.airFuelRatio, color: '#7C3AED' },
                ]}
                max={100}
                format={(v) => v.toFixed(1)}
              />
            ) : (
              <Skeleton className="h-28" />
            )}
            <p className="mt-4 border-t border-[--color-hairline] pt-3 text-[12px] text-ink-400 text-pretty">
              Excess O₂ and air-fuel ratio come from conventional instrumentation, not the optical
              pipeline. Fusing them is what lets the advisory engine tell an air-quantity problem
              apart from a mixing problem.
            </p>
          </Panel>

          <Panel
            eyebrow="Recent"
            title="Alert history"
            action={
              <Link to="/console/alerts" className="inline-flex items-center gap-1 text-[12.5px] text-beam-300 hover:text-beam-200">
                All <ArrowRight className="size-3.5" />
              </Link>
            }
            bodyClass="p-0"
          >
            {data?.recentAlerts?.length ? (
              <ul className="divide-y divide-[--color-hairline]">
                {data.recentAlerts.map((a: any) => (
                  <li key={a.id} className="flex items-center gap-3 px-5 py-2.5">
                    <Badge tone={a.level === 'critical' ? 'bad' : 'warn'}>{a.level}</Badge>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] text-ink-050">
                        <span className="font-mono">{formula(a.gas)}</span> peaked at{' '}
                        <span className="tnum font-mono">{ppm(a.peak_ppm)}</span>
                      </p>
                      <p className="truncate text-[11px] text-ink-400">
                        {a.serial} · {dateTime(a.started_at)}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title="No alerts recorded" />
            )}
          </Panel>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { to: '/console/live', icon: Radio, title: 'Live view', body: 'Spatial overlay per species, streamed at 8 Hz.' },
          { to: '/console/advisory', icon: Sparkles, title: 'AI advisory', body: 'Grounded recommendations with citations.' },
          { to: '/console/calibration', icon: Activity, title: 'Calibration lab', body: 'Drive the chamber rig and test the model.' },
          { to: '/console/model', icon: Brain, title: 'Model studio', body: 'Stage ablation, confusion, generalisation.' },
        ].map((c) => (
          <Link
            key={c.to}
            to={c.to}
            className="panel-raised group flex items-start gap-3 p-4 transition-colors duration-[--duration-fast] hover:border-beam-600"
          >
            <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-beam-400/12 text-beam-300">
              <c.icon className="size-4" aria-hidden />
            </div>
            <div className="min-w-0">
              <p className="text-[13.5px] font-medium text-ink-050 group-hover:text-beam-200">
                {c.title}
              </p>
              <p className="mt-0.5 text-[12px] leading-snug text-ink-400 text-pretty">{c.body}</p>
            </div>
          </Link>
        ))}
      </div>
    </div>
  )
}

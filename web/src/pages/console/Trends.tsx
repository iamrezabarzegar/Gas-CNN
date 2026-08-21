import { useEffect, useMemo, useState } from 'react'
import { Download, Info } from 'lucide-react'
import { Badge, Button, Callout, Panel, Segmented, Skeleton } from '@/components/ui'
import { Legend, LineChart, type Series } from '@/components/charts'
import { api, getToken } from '@/lib/api'
import { useUi } from '@/lib/store'
import { formula, num, ppm } from '@/lib/format'

const RANGES = [
  { value: '1', label: '24 h' },
  { value: '7', label: '7 d' },
  { value: '30', label: '30 d' },
  { value: '90', label: '90 d' },
] as const

export default function Trends() {
  const { deviceId } = useUi()
  const [days, setDays] = useState<string>('7')
  const [data, setData] = useState<any>(null)
  const [proc, setProc] = useState<any[]>([])
  const [devices, setDevices] = useState<any[]>([])
  const [device, setDevice] = useState(deviceId)
  const [active, setActive] = useState<Set<string>>(new Set(['CO', 'NO', 'SO2', 'CH4']))
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api.get<any[]>('/api/devices').then(setDevices).catch(() => {})
  }, [])

  useEffect(() => {
    setLoading(true)
    Promise.all([
      api.get<any>(`/api/readings?device_id=${device}&days=${days}`),
      api.get<any[]>(`/api/process?device_id=${device}&days=${days}`),
    ])
      .then(([r, p]) => { setData(r); setProc(p) })
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [device, days])

  const gasKeys = useMemo(
    () => Object.keys(data?.series ?? {}).filter((g) => g !== 'O2' && g !== 'CO2'),
    [data],
  )

  const series: Series[] = useMemo(() => {
    if (!data) return []
    const colors: Record<string, string> = {
      CO: '#EA580C', CO2: '#0891B2', NO: '#7C3AED', NO2: '#DB2777',
      SO2: '#B57F04', CH4: '#0D9488', NH3: '#2563EB', H2S: '#DC2626',
    }
    return gasKeys
      .filter((g) => active.has(g))
      .map((g) => ({
        key: g,
        label: g,
        color: colors[g] ?? '#8B9AB4',
        points: (data.series[g] ?? []).map((p: any, i: number) => ({ x: i, y: p.avg })),
      }))
  }, [data, gasKeys, active])

  const times: string[] = data?.series?.CO?.map((p: any) => p.t) ?? []
  const fmtX = (i: number) => {
    const t = times[Math.round(i)]
    if (!t) return ''
    const d = new Date(t + 'Z')
    return days === '1'
      ? d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
      : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  }

  const limits = useMemo(() => {
    if (!data) return []
    return Object.entries(data.limits ?? {})
      .filter(([g]) => active.has(g))
      .map(([g, v]) => ({ value: v as number, label: `${g} alarm`, color: '#F59E0B' }))
      .slice(0, 2)
  }, [data, active])

  // CO2 gets its own chart. It runs at percent level while the rest are ppm —
  // one axis per chart, never a second y-scale.
  const co2Series: Series[] = useMemo(() => {
    if (!data?.series?.CO2) return []
    return [{
      key: 'CO2', label: 'CO₂', color: '#0891B2',
      points: data.series.CO2.map((p: any, i: number) => ({ x: i, y: p.avg })),
    }]
  }, [data])

  const o2Series: Series[] = useMemo(() => {
    if (!proc.length) return []
    return [{
      key: 'o2', label: 'Excess O₂', color: '#B57F04',
      points: proc.map((p, i) => ({ x: i, y: p.o2 })),
    }]
  }, [proc])

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="label-eyebrow mb-1">Historical trends</div>
          <h1 className="text-2xl font-semibold text-ink-050">Time-series analysis</h1>
          <p className="mt-1 text-[14px] text-ink-300">
            Hourly aggregates from stored inference results, bucketed in SQL.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={device}
            onChange={(e) => setDevice(Number(e.target.value))}
            aria-label="Device"
            className="h-9 cursor-pointer rounded-lg border border-[--color-hairline-strong] bg-ink-850 px-2.5 text-[13px] text-ink-050"
          >
            {devices.map((d) => (
              <option key={d.id} value={d.id}>{d.serial} — {d.label}</option>
            ))}
          </select>
          <Segmented label="Range" size="sm" value={days} onChange={setDays} options={RANGES as any} />
          <a
            href={`/api/readings/export?device_id=${device}&days=${days}`}
            onClick={(e) => {
              // The export route is authenticated; a bare <a> sends no bearer token,
              // so fetch it with credentials and hand the browser a blob instead.
              e.preventDefault()
              fetch(`/api/readings/export?device_id=${device}&days=${days}`, {
                headers: { Authorization: `Bearer ${getToken()}` },
              })
                .then((r) => r.blob())
                .then((b) => {
                  const url = URL.createObjectURL(b)
                  const a = document.createElement('a')
                  a.href = url
                  a.download = `spectra-${device}-${days}d.csv`
                  a.click()
                  URL.revokeObjectURL(url)
                })
            }}
          >
            <Button size="sm" variant="secondary" icon={<Download className="size-3.5" />}>
              Export CSV
            </Button>
          </a>
        </div>
      </header>

      <Panel
        eyebrow={`${days}-day window`}
        title="Toxic and regulated species"
        action={
          <Legend
            items={gasKeys.map((g) => ({
              key: g,
              label: formula(g),
              color: { CO: '#EA580C', NO: '#7C3AED', NO2: '#DB2777', SO2: '#B57F04', CH4: '#0D9488', NH3: '#2563EB', H2S: '#DC2626' }[g] ?? '#8B9AB4',
            }))}
            active={active}
            onToggle={(k) =>
              setActive((prev) => {
                const next = new Set(prev)
                next.has(k) ? next.delete(k) : next.add(k)
                return next
              })
            }
          />
        }
      >
        {loading ? (
          <Skeleton className="h-[280px]" />
        ) : (
          <LineChart
            series={series}
            height={280}
            area
            xFormat={fmtX}
            yFormat={(v) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : v.toFixed(0))}
            limits={limits}
            yLabel="ppm"
          />
        )}
      </Panel>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel eyebrow="Combustion completeness" title="CO₂ concentration">
          {loading ? (
            <Skeleton className="h-[200px]" />
          ) : (
            <LineChart
              series={co2Series}
              height={200}
              area
              xFormat={fmtX}
              yFormat={(v) => `${(v / 10000).toFixed(1)}%`}
              yLabel="CO₂ concentration, percent by volume"
            />
          )}
          <p className="mt-3 text-[12px] leading-relaxed text-ink-400 text-pretty">
            Plotted separately because it runs three orders of magnitude above the toxic species.
            Sharing an axis would flatten everything else to the baseline — and a second y-scale on
            one chart is the fastest way to mislead a reader.
          </p>
        </Panel>

        <Panel eyebrow="Fused conventional sensor" title="Excess oxygen">
          {loading ? (
            <Skeleton className="h-[200px]" />
          ) : (
            <LineChart
              series={o2Series}
              height={200}
              area
              xFormat={(i) => {
                const p = proc[Math.round(i)]
                if (!p) return ''
                const d = new Date(p.t + 'Z')
                return days === '1'
                  ? d.toLocaleTimeString(undefined, { hour: '2-digit' })
                  : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
              }}
              yFormat={(v) => `${v.toFixed(1)}%`}
              yLabel="Excess oxygen, percent"
              limits={[{ value: 3.0, label: 'target', color: '#22C55E' }]}
            />
          )}
          <p className="mt-3 text-[12px] leading-relaxed text-ink-400 text-pretty">
            O₂ never comes from the camera — it is IR-inactive. Read against the CO trace on the
            left, this is the pair that separates an air-starvation problem from a mixing problem.
          </p>
        </Panel>
      </div>

      <Panel eyebrow="Statistics" title={`Window summary — ${days} days`} bodyClass="p-0">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[--color-hairline]">
                {['Gas', 'Mean', 'Peak', 'Min', 'Mean confidence', 'Alarm threshold', 'Samples'].map((h) => (
                  <th key={h} scope="col" className="label-eyebrow px-5 py-2 text-left font-medium whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Object.entries(data?.series ?? {})
                .filter(([g]) => g !== 'O2')
                .map(([g, pts]: [string, any]) => {
                  const avg = pts.reduce((a: number, p: any) => a + p.avg, 0) / pts.length
                  const peak = Math.max(...pts.map((p: any) => p.max))
                  const min = Math.min(...pts.map((p: any) => p.min))
                  const conf = pts.reduce((a: number, p: any) => a + p.confidence, 0) / pts.length
                  const limit = data.limits?.[g]
                  return (
                    <tr key={g} className="border-b border-[--color-hairline] last:border-0 hover:bg-ink-800/60">
                      <td className="px-5 py-2.5 font-mono text-[13px] text-ink-050">{formula(g)}</td>
                      <td className="tnum px-5 py-2.5 font-mono text-[13px]">{ppm(avg)}</td>
                      <td className="tnum px-5 py-2.5 font-mono text-[13px]">{ppm(peak)}</td>
                      <td className="tnum px-5 py-2.5 font-mono text-[13px]">{ppm(min)}</td>
                      <td className="tnum px-5 py-2.5 font-mono text-[13px]">{(conf * 100).toFixed(1)}%</td>
                      <td className="tnum px-5 py-2.5 font-mono text-[13px] text-ink-300">
                        {limit ? ppm(limit) : '—'}
                      </td>
                      <td className="tnum px-5 py-2.5 font-mono text-[13px] text-ink-300">
                        {pts.reduce((a: number, p: any) => a + (p.n ?? 0), 0) || pts.length}
                      </td>
                    </tr>
                  )
                })}
            </tbody>
          </table>
        </div>
      </Panel>

      <Callout tone="info" title="What these numbers are" icon={<Info className="size-4" />}>
        Instantaneous concentrations from CNN inference, averaged into hourly buckets. They are not
        oxygen-corrected mass concentrations over a regulatory averaging period, and the thresholds
        drawn on the charts are operator-configured alarm levels rather than permit limits.
      </Callout>
    </div>
  )
}

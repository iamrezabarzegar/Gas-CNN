import { useEffect, useState } from 'react'
import { AlertTriangle, Check, Info, Lock, ShieldAlert } from 'lucide-react'
import { Badge, Button, Callout, EmptyState, Field, Panel, Table, Td, Tr, inputClass } from '@/components/ui'
import { api, ApiError } from '@/lib/api'
import { useAuth, useUi } from '@/lib/store'
import { cn, dateTime, formula, ppm, timeAgo } from '@/lib/format'

export default function Alerts() {
  const { deviceId } = useUi()
  const can = useAuth((s) => s.can)
  const editable = can('operator')

  const [events, setEvents] = useState<any[]>([])
  const [rules, setRules] = useState<any[]>([])
  const [devices, setDevices] = useState<any[]>([])
  const [device, setDevice] = useState(deviceId)
  const [draft, setDraft] = useState<Record<number, { threshold: string; dwell: string }>>({})
  const [saving, setSaving] = useState<number | null>(null)
  const [notice, setNotice] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)

  useEffect(() => {
    api.get<any[]>('/api/devices').then(setDevices).catch(() => {})
  }, [])

  function load() {
    api.get<any[]>(`/api/alerts?device_id=${device}`).then(setEvents).catch(() => {})
    api.get<any[]>(`/api/alert-rules?device_id=${device}`).then(setRules).catch(() => {})
  }
  useEffect(load, [device])

  async function save(rule: any) {
    const d = draft[rule.id]
    setSaving(rule.id)
    setNotice(null)
    try {
      const updated = await api.patch<any>(`/api/alert-rules/${rule.id}`, {
        threshold_ppm: Number(d?.threshold ?? rule.threshold_ppm),
        dwell_sec: Number(d?.dwell ?? rule.dwell_sec),
        enabled: Boolean(rule.enabled),
      })
      setRules((rs) => rs.map((r) => (r.id === updated.id ? updated : r)))
      setDraft((p) => { const n = { ...p }; delete n[rule.id]; return n })
      setNotice({ tone: 'ok', text: `${updated.gas} ${updated.level} threshold saved and written to the audit log.` })
    } catch (e) {
      setNotice({
        tone: 'bad',
        text: e instanceof ApiError ? e.message : 'Could not save threshold.',
      })
    } finally {
      setSaving(null)
    }
  }

  async function acknowledge(id: number) {
    try {
      await api.post(`/api/alerts/${id}/acknowledge`, { note: 'Reviewed in console' })
      load()
    } catch (e) {
      setNotice({ tone: 'bad', text: e instanceof ApiError ? e.message : 'Could not acknowledge.' })
    }
  }

  const unacked = events.filter((e) => !e.acknowledged_at)

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="label-eyebrow mb-1">Alerts &amp; thresholds</div>
          <h1 className="text-2xl font-semibold text-ink-050">Alarm configuration and history</h1>
        </div>
        <select
          value={device}
          onChange={(e) => setDevice(Number(e.target.value))}
          aria-label="Device"
          className="h-9 cursor-pointer rounded-lg border border-[--color-hairline-strong] bg-ink-850 px-2.5 text-[13px] text-ink-050"
        >
          {devices.map((d) => <option key={d.id} value={d.id}>{d.serial} — {d.label}</option>)}
        </select>
      </header>

      {notice && (
        <div
          role="status"
          className={cn(
            'rounded-lg border px-4 py-2.5 text-[13px]',
            notice.tone === 'ok'
              ? 'border-ok-500/30 bg-ok-500/10 text-ok-400'
              : 'border-bad-500/30 bg-bad-500/10 text-bad-400',
          )}
        >
          {notice.text}
        </div>
      )}

      {!editable && (
        <Callout tone="info" title="Read-only role" icon={<Lock className="size-4" />}>
          Your role is <strong>viewer</strong>. Threshold fields below are disabled, and the API
          would reject the change even if they were not — the server enforces the same role
          hierarchy independently of what the interface shows.
        </Callout>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <Panel eyebrow="Configuration" title="Per-gas alarm thresholds" bodyClass="p-0">
          <div className="divide-y divide-[--color-hairline]">
            {['warning', 'critical'].map((level) => (
              <div key={level} className="p-5">
                <div className="mb-3 flex items-center gap-2">
                  <Badge tone={level === 'critical' ? 'bad' : 'warn'}>{level}</Badge>
                  <span className="text-[12px] text-ink-400">
                    {level === 'critical'
                      ? 'Immediate operator attention'
                      : 'Trend watch and advisory trigger'}
                  </span>
                </div>
                <ul className="space-y-2">
                  {rules.filter((r) => r.level === level).map((r) => {
                    const d = draft[r.id]
                    const dirty = d && (Number(d.threshold) !== r.threshold_ppm || Number(d.dwell) !== r.dwell_sec)
                    return (
                      <li key={r.id} className="grid grid-cols-[3rem_1fr_auto] items-center gap-2">
                        <span className="font-mono text-[13px] text-ink-050">{formula(r.gas)}</span>
                        <div className="flex items-center gap-2">
                          <label className="sr-only" htmlFor={`thr-${r.id}`}>
                            {r.gas} {level} threshold in ppm
                          </label>
                          <input
                            id={`thr-${r.id}`}
                            type="number"
                            min={1}
                            disabled={!editable}
                            value={d?.threshold ?? r.threshold_ppm}
                            onChange={(e) =>
                              setDraft((p) => ({
                                ...p,
                                [r.id]: { threshold: e.target.value, dwell: p[r.id]?.dwell ?? String(r.dwell_sec) },
                              }))
                            }
                            className={cn(inputClass, 'tnum h-9 font-mono text-[13px] disabled:opacity-50')}
                          />
                          <span className="shrink-0 text-[11px] text-ink-400">ppm</span>
                          <label className="sr-only" htmlFor={`dwl-${r.id}`}>
                            {r.gas} {level} dwell in seconds
                          </label>
                          <input
                            id={`dwl-${r.id}`}
                            type="number"
                            min={5}
                            disabled={!editable}
                            value={d?.dwell ?? r.dwell_sec}
                            onChange={(e) =>
                              setDraft((p) => ({
                                ...p,
                                [r.id]: { threshold: p[r.id]?.threshold ?? String(r.threshold_ppm), dwell: e.target.value },
                              }))
                            }
                            className={cn(inputClass, 'tnum h-9 w-[4.5rem] font-mono text-[13px] disabled:opacity-50')}
                          />
                          <span className="shrink-0 text-[11px] text-ink-400">s</span>
                        </div>
                        <Button
                          size="sm"
                          variant={dirty ? 'primary' : 'ghost'}
                          disabled={!editable || !dirty}
                          loading={saving === r.id}
                          onClick={() => save(r)}
                        >
                          Save
                        </Button>
                      </li>
                    )
                  })}
                </ul>
              </div>
            ))}
          </div>
          <div className="border-t border-[--color-hairline] p-5">
            <p className="text-[12px] leading-relaxed text-ink-400 text-pretty">
              <strong className="text-ink-200">Dwell</strong> is how long a reading must stay above
              the threshold before the alarm latches. It exists because a turbulent plume produces
              brief excursions that are real but not actionable, and an alarm that fires on every
              eddy gets muted by the operator — which is worse than no alarm.
            </p>
          </div>
        </Panel>

        <Panel
          eyebrow={`${events.length} events`}
          title="Alert history"
          action={unacked.length > 0 && <Badge tone="warn">{unacked.length} unacknowledged</Badge>}
          bodyClass="p-0"
        >
          {events.length === 0 ? (
            <EmptyState
              icon={<Check className="size-8" />}
              title="No alerts in this window"
              body="Thresholds have not been crossed on this device."
            />
          ) : (
            <div className="max-h-[36rem] overflow-y-auto">
              <div className="px-5">
                <Table head={['Level', 'Gas', 'Peak', 'Threshold', 'Started', 'Status']}>
                  {events.map((e) => (
                    <Tr key={e.id}>
                      <Td>
                        <Badge tone={e.level === 'critical' ? 'bad' : 'warn'} dot>{e.level}</Badge>
                      </Td>
                      <Td mono>{formula(e.gas)}</Td>
                      <Td mono className="text-bad-400">{ppm(e.peak_ppm)}</Td>
                      <Td mono className="text-ink-300">{ppm(e.threshold_ppm)}</Td>
                      <Td className="whitespace-nowrap text-[12px] text-ink-300">
                        {dateTime(e.started_at)}
                      </Td>
                      <Td>
                        {e.acknowledged_at ? (
                          <span className="inline-flex items-center gap-1 text-[12px] text-ok-400">
                            <Check className="size-3.5" aria-hidden /> acknowledged
                          </span>
                        ) : (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={!editable}
                            onClick={() => acknowledge(e.id)}
                          >
                            Acknowledge
                          </Button>
                        )}
                      </Td>
                    </Tr>
                  ))}
                </Table>
              </div>
            </div>
          )}
        </Panel>
      </div>

      <Callout tone="warn" title="These thresholds are not permit limits" icon={<ShieldAlert className="size-4" />}>
        Regulatory limits are normally expressed as a mass concentration (mg/Nm³) corrected to a
        reference oxygen level, on a dry basis, averaged over a defined period — half-hourly, daily
        or monthly. The values above are instantaneous ppm alarm levels chosen by the operator to
        get attention early. Crossing one is an operational signal, not a compliance determination.
      </Callout>
    </div>
  )
}

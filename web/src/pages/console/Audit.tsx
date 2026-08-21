import { useEffect, useState } from 'react'
import { Lock, ScrollText, ShieldCheck } from 'lucide-react'
import { Badge, Callout, Panel, Skeleton, Table, Td, Tr } from '@/components/ui'
import { api, ApiError } from '@/lib/api'
import { dateTime } from '@/lib/format'

const ACTION_TONE: Record<string, 'ok' | 'warn' | 'bad' | 'info' | 'neutral'> = {
  'auth.login': 'ok',
  'alert_rule.update': 'warn',
  'readings.export': 'info',
  'compliance.report': 'info',
  'alert.acknowledge': 'ok',
  'advisory.acknowledge': 'ok',
  'database.seed': 'neutral',
}

export default function AuditPage() {
  const [rows, setRows] = useState<any[] | null>(null)
  const [denied, setDenied] = useState<string | null>(null)

  useEffect(() => {
    api
      .get<any[]>('/api/audit?limit=200')
      .then(setRows)
      .catch((e) => setDenied(e instanceof ApiError ? e.message : 'Request failed'))
  }, [])

  if (denied) {
    return (
      <div className="space-y-6">
        <header>
          <div className="label-eyebrow mb-1">Audit log</div>
          {/* Every route keeps an h1, including its denied state — a page with no
              level-1 heading is a hole in the document outline for screen readers. */}
          <h1 className="text-2xl font-semibold text-ink-050">Security &amp; change trail</h1>
        </header>
        <Callout tone="bad" title="Access denied by the API" icon={<Lock className="size-4" />}>
          {denied} The sidebar hides this page below the admin role, but that is presentation only —
          the server rejected the request independently. Sign in as{' '}
          <code className="font-mono text-ink-050">admin@example.com</code> to view it.
        </Callout>
      </div>
    )
  }
  if (!rows) return <Skeleton className="h-96" />

  return (
    <div className="space-y-6">
      <header>
        <div className="label-eyebrow mb-1">Audit log</div>
        <h1 className="text-2xl font-semibold text-ink-050">Security &amp; change trail</h1>
        <p className="mt-1 max-w-2xl text-[14px] text-ink-300 text-pretty">
          Append-only record of authentication, threshold changes, data exports and report
          generation.
        </p>
      </header>

      <Callout tone="info" title="Why a monitoring system needs this" icon={<ShieldCheck className="size-4" />}>
        Alarm thresholds determine what gets escalated. If one can be lowered without a record, the
        monitoring record itself becomes unfalsifiable — so every threshold edit is written here with
        the actor, the previous value and the new one, alongside failed sign-in attempts and every
        data export.
      </Callout>

      <Panel eyebrow={`${rows.length} entries`} title="Recent activity" bodyClass="p-0">
        <div className="px-5">
          <Table head={['Time', 'Actor', 'Action', 'Target', 'Detail', 'IP', 'Outcome']}>
            {rows.map((r) => (
              <Tr key={r.id}>
                <Td className="whitespace-nowrap text-[12px] text-ink-300">{dateTime(r.ts)}</Td>
                <Td className="text-[12.5px] text-ink-100">{r.actor}</Td>
                <Td>
                  <Badge tone={ACTION_TONE[r.action] ?? 'neutral'}>{r.action}</Badge>
                </Td>
                <Td mono className="text-ink-300">{r.target || '—'}</Td>
                <Td className="max-w-sm text-[12px] text-ink-300 text-pretty">{r.detail || '—'}</Td>
                <Td mono className="text-ink-400">{r.ip || '—'}</Td>
                <Td>
                  <Badge tone={r.outcome === 'ok' ? 'ok' : r.outcome === 'blocked' ? 'bad' : 'warn'}>
                    {r.outcome}
                  </Badge>
                </Td>
              </Tr>
            ))}
          </Table>
        </div>
      </Panel>
    </div>
  )
}

import { useEffect, useState } from 'react'
import { Database, Info, Layers, Split } from 'lucide-react'
import { Badge, Callout, Panel, Skeleton, Stat, Table, Td, Tr } from '@/components/ui'
import { BarRows } from '@/components/charts'
import { api } from '@/lib/api'
import { cn, formula } from '@/lib/format'

const KIND_COLOR: Record<string, string> = {
  single: '#0891B2', binary: '#B57F04', ternary: '#7C3AED',
  negative: '#6B7C9E', nuisance: '#DB2777',
}

export default function DatasetPage() {
  const [d, setD] = useState<any>(null)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    api.get('/api/dataset').then(setD).catch((e) => setErr(e.message))
  }, [])

  if (err) {
    return (
      <Callout tone="warn" title="Dataset artefact not built yet">
        Run <code className="font-mono text-beam-300">python ml/run_training.py</code> to generate
        the sweep summary.
      </Callout>
    )
  }
  if (!d) return <Skeleton className="h-96" />

  const total = d.nConditions as number

  return (
    <div className="space-y-6">
      <header>
        <div className="label-eyebrow mb-1">Dataset</div>
        <h1 className="text-2xl font-semibold text-ink-050">The calibration sweep</h1>
        <p className="mt-1 max-w-3xl text-[14px] text-ink-300 text-pretty">
          The proposal is explicit that the physically collected multi-gas dataset — not the imaging
          hardware — is the project's defensible asset. This is what it contains and how it is
          partitioned.
        </p>
      </header>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Sweep conditions" value={total.toLocaleString()} icon={<Database className="size-4" />}
          sub="Each a unique combination of recipe, level, path, contrast and background" />
        <Stat label="Recipes" value={d.recipes.length} icon={<Layers className="size-4" />}
          sub="Singles, binaries, ternaries, negatives and nuisance cases" />
        <Stat label="Thermal contrasts" value={d.axes.deltaTK.length}
          sub={`${Math.min(...d.axes.deltaTK)} K to +${Math.max(...d.axes.deltaTK)} K`} />
        <Stat label="Path lengths" value={d.axes.pathLengthsM.length}
          sub={`${Math.min(...d.axes.pathLengthsM)} m to ${Math.max(...d.axes.pathLengthsM)} m`} />
      </div>

      <Callout tone="info" title="Why the split is by condition and not by frame" icon={<Split className="size-4" />}>
        {d.heldout.rationale} The held-out partition is the{' '}
        <strong className="text-ink-050">{d.heldout.background.replace('_', ' ')}</strong> coupon
        plus a thermal contrast of{' '}
        <strong className="tnum font-mono text-ink-050">
          {d.heldout.deltaTK.map((v: number) => `${v > 0 ? '+' : ''}${v} K`).join(', ')}
        </strong>{' '}
        — neither appears anywhere in training.
      </Callout>

      <div className="grid gap-6 lg:grid-cols-3">
        <Panel eyebrow="Composition" title="By mixture kind">
          <BarRows
            rows={Object.entries(d.byKind).map(([k, v]) => ({
              key: k, label: k, value: v as number, color: KIND_COLOR[k] ?? '#6B7C9E',
            }))}
            format={(v) => `${v} (${((v / total) * 100).toFixed(0)}%)`}
          />
          <p className="mt-4 border-t border-[--color-hairline] pt-3 text-[12px] leading-relaxed text-ink-400 text-pretty">
            Negatives and nuisance cases are collected deliberately. A model that only ever sees
            positive examples has no way to learn what a false positive looks like — an empty
            chamber with a strong thermal gradient is the case that catches it.
          </p>
        </Panel>

        <Panel eyebrow="Composition" title="By background coupon">
          <BarRows
            rows={Object.entries(d.byBackground).map(([k, v]) => ({
              key: k, label: k.split('_')[0], value: v as number,
              color: k === d.heldout.background ? '#DC2626' : '#0891B2',
            }))}
            format={(v) => String(v)}
          />
          <p className="mt-4 border-t border-[--color-hairline] pt-3 text-[12px] leading-relaxed text-ink-400 text-pretty">
            Four interchangeable coupons on a rail behind the chamber window. Training against a
            single background is how a model learns the background instead of the gas. The red bar
            is held out entirely.
          </p>
        </Panel>

        <Panel eyebrow="Composition" title="By thermal contrast">
          <BarRows
            rows={Object.entries(d.byDeltaT).map(([k, v]) => ({
              key: k, label: `${Number(k) > 0 ? '+' : ''}${k} K`, value: v as number,
              color: d.heldout.deltaTK.includes(Number(k))
                ? '#DC2626'
                : Math.abs(Number(k)) < 3 ? '#B57F04' : '#0891B2',
            }))}
            format={(v) => String(v)}
          />
          <p className="mt-4 border-t border-[--color-hairline] pt-3 text-[12px] leading-relaxed text-ink-400 text-pretty">
            The amber bar near zero is the near-invisible regime, swept on purpose. A model that has
            never seen it will confidently report "no gas" for a plume that has simply cooled to
            ambient.
          </p>
        </Panel>
      </div>

      <Panel eyebrow="Protocol" title="Recipe book" bodyClass="p-0">
        <div className="px-5">
          <Table head={['Recipe', 'Kind', 'Nominal composition', 'Water vapour', 'Note']}>
            {d.recipes.map((r: any) => (
              <Tr key={r.name}>
                <Td className="text-[13px] font-medium text-ink-050">{r.name}</Td>
                <Td>
                  <Badge tone={r.kind === 'negative' || r.kind === 'nuisance' ? 'neutral' : 'info'}>
                    {r.kind}
                  </Badge>
                </Td>
                <Td>
                  <div className="flex flex-wrap gap-1">
                    {Object.keys(r.nominalPpm).length === 0 ? (
                      <span className="text-[12px] text-ink-400">none</span>
                    ) : (
                      Object.entries(r.nominalPpm).map(([g, v]) => (
                        <span key={g} className="rounded border border-[--color-hairline] px-1.5 py-0.5 font-mono text-[11px] text-ink-100">
                          {formula(g)} {(v as number).toLocaleString()}
                        </span>
                      ))
                    )}
                  </div>
                </Td>
                <Td mono className="text-ink-300">
                  {r.waterPpm ? `${r.waterPpm.toLocaleString()} ppm` : '—'}
                </Td>
                <Td className="max-w-xs text-[12px] text-ink-400 text-pretty">{r.note || '—'}</Td>
              </Tr>
            ))}
          </Table>
        </div>
      </Panel>

      <Panel eyebrow="Sweep axes" title="What was varied, and over what range">
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ['Concentration levels', d.axes.concentrationLevels.map((v: number) => `${(v * 100).toFixed(0)}%`).join(' · '),
              'Fractions of each recipe\'s nominal full scale, including a true zero.'],
            ['Path lengths', d.axes.pathLengthsM.map((v: number) => `${v} m`).join(' · '),
              'Only the product of concentration and path is observable, so they must be swept independently.'],
            ['Thermal contrast', d.axes.deltaTK.map((v: number) => `${v > 0 ? '+' : ''}${v}`).join(' · ') + ' K',
              'A controlled variable driven by a heater band and PID, not an accident of the lab.'],
            ['Backgrounds', d.axes.backgrounds.map((b: string) => b.replace('_', ' ')).join(' · '),
              'Interchangeable coupons with emissivity from 0.16 to 0.92.'],
          ].map(([t, v, note]) => (
            <div key={t as string}>
              <div className="label-eyebrow mb-1.5">{t}</div>
              <p className="font-mono text-[12.5px] text-ink-050">{v}</p>
              <p className="mt-1.5 text-[12px] leading-relaxed text-ink-400 text-pretty">{note}</p>
            </div>
          ))}
        </div>
      </Panel>
    </div>
  )
}

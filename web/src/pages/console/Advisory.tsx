import { useEffect, useState } from 'react'
import {
  BookOpen, Check, ChevronDown, Cpu, HandMetal, Info, ListChecks, ShieldAlert, Sparkles,
} from 'lucide-react'
import { Badge, Button, Callout, EmptyState, Panel, Skeleton } from '@/components/ui'
import { api, ApiError, type Advisory } from '@/lib/api'
import { useAuth, useUi } from '@/lib/store'
import { cn, formula } from '@/lib/format'

const TONE = { urgent: 'bad', advisory: 'warn', info: 'info' } as const

function AdvisoryCard({ a, onRecord, canAct }: { a: Advisory; onRecord: () => void; canAct: boolean }) {
  const [openCites, setOpenCites] = useState(false)
  const [recorded, setRecorded] = useState(false)

  return (
    <article
      className={cn(
        'panel-raised overflow-hidden',
        a.severity === 'urgent' && 'border-bad-500/35',
        a.severity === 'advisory' && 'border-warn-500/30',
      )}
    >
      <header className="flex flex-wrap items-start justify-between gap-3 px-5 pt-4 pb-3">
        <div className="min-w-0">
          <div className="mb-1.5 flex flex-wrap items-center gap-2">
            <Badge tone={TONE[a.severity]} dot>{a.severity}</Badge>
            <span className="font-mono text-[11px] text-ink-400">{a.ruleId}</span>
            <span className="font-mono text-[11px] text-ink-400">
              confidence {(a.confidence * 100).toFixed(0)}%
            </span>
          </div>
          <h3 className="text-[15px] font-semibold text-balance text-ink-050">{a.title}</h3>
        </div>
      </header>
      <div className="seam" />

      <div className="space-y-4 p-5">
        <p className="text-[14px] leading-relaxed text-ink-100 text-pretty">{a.conclusion}</p>

        {a.narrative && (
          <div className="rounded-lg border border-beam-500/25 bg-beam-500/[0.06] p-3.5">
            <div className="mb-1.5 flex items-center gap-1.5">
              <Cpu className="size-3.5 text-beam-300" aria-hidden />
              <span className="label-eyebrow text-beam-300">Model-composed briefing</span>
            </div>
            <p className="text-[13.5px] leading-relaxed text-ink-100 text-pretty">{a.narrative}</p>
          </div>
        )}

        <div>
          <div className="label-eyebrow mb-2 flex items-center gap-1.5">
            <ListChecks className="size-3.5" aria-hidden /> Recommended actions
          </div>
          <ol className="space-y-1.5">
            {a.actions.map((act, i) => (
              <li key={i} className="flex gap-2.5 text-[13.5px] leading-relaxed text-ink-100">
                <span className="mt-[3px] font-mono text-[11px] text-ink-400">{i + 1}</span>
                <span className="text-pretty">{act}</span>
              </li>
            ))}
          </ol>
        </div>

        <div>
          <div className="label-eyebrow mb-2">Triggering evidence</div>
          <ul className="grid gap-1.5 sm:grid-cols-2">
            {a.evidence.map((e) => (
              <li
                key={e.label}
                className="flex items-baseline justify-between gap-2 rounded-lg border border-[--color-hairline] bg-ink-900/50 px-2.5 py-1.5"
              >
                <span className="text-[12px] text-ink-300">{e.label}</span>
                <span className="tnum shrink-0 text-right font-mono text-[12.5px] font-medium text-ink-050">
                  {e.value}
                </span>
              </li>
            ))}
          </ul>
          {a.evidence.some((e) => e.detail) && (
            <ul className="mt-1.5 space-y-0.5">
              {a.evidence.filter((e) => e.detail).map((e) => (
                <li key={e.label} className="text-[11.5px] text-ink-400">
                  <span className="text-ink-400">{e.label}:</span> {e.detail}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div>
          <button
            onClick={() => setOpenCites((o) => !o)}
            aria-expanded={openCites}
            className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-[--color-hairline] px-3 py-2 text-left transition-colors hover:border-ink-500"
          >
            <span className="flex items-center gap-1.5 text-[12.5px] text-ink-100">
              <BookOpen className="size-3.5 text-ink-400" aria-hidden />
              {a.citations.length} sources retrieved
            </span>
            <ChevronDown className={cn('size-4 text-ink-400 transition-transform', openCites && 'rotate-180')} />
          </button>
          {openCites && (
            <ul className="mt-2 space-y-2">
              {a.citations.map((c) => (
                <li key={c.key} className="rounded-lg border border-[--color-hairline] bg-ink-900/50 p-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="text-[13px] font-medium text-ink-050">{c.title}</p>
                    <span className="font-mono text-[10.5px] text-ink-400">
                      BM25 {c.relevance.toFixed(2)}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11.5px] text-ink-400">{c.source}</p>
                  <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-300 text-pretty">
                    {c.excerpt}…
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="seam" />
      <footer className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
        <span className="font-mono text-[11px] text-ink-400">generator: {a.generator}</span>
        <Button
          size="sm"
          variant={recorded ? 'ghost' : 'secondary'}
          disabled={!canAct || recorded}
          icon={recorded ? <Check className="size-3.5" /> : <HandMetal className="size-3.5" />}
          onClick={() => { onRecord(); setRecorded(true) }}
        >
          {recorded ? 'Acknowledged' : 'Acknowledge'}
        </Button>
      </footer>
    </article>
  )
}

export default function AdvisoryPage() {
  const { scenario, deviceId } = useUi()
  const can = useAuth((s) => s.can)
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [explain, setExplain] = useState(false)

  useEffect(() => {
    setLoading(true)
    api
      .get<any>(`/api/advisory?device_id=${deviceId}&scenario=${scenario}&explain=${explain}`)
      .then(setData)
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [scenario, deviceId, explain])

  async function record(a: Advisory) {
    try {
      await api.post('/api/advisory/record', {
        device_id: deviceId, rule_id: a.ruleId, title: a.title,
        body_text: a.conclusion, severity: a.severity, confidence: a.confidence,
        evidence: a.evidence, citations: a.citations,
      })
    } catch {
      /* the button already reflects intent; a failure here is non-blocking */
    }
  }

  const advisories: Advisory[] = data?.advisories ?? []

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="label-eyebrow mb-1">AI advisory</div>
          <h1 className="text-2xl font-semibold text-ink-050">Emission-reduction recommendations</h1>
          <p className="mt-1 max-w-2xl text-[14px] text-ink-300 text-pretty">
            A deterministic rules engine reaches the conclusion; BM25 retrieval over a curated
            reference base supplies the citations. A language model may rewrite the result for
            readability — it never decides what the result is.
          </p>
        </div>
        {data?.llmAvailable && (
          <label className="flex cursor-pointer items-center gap-2 text-[13px] text-ink-100">
            <input
              type="checkbox"
              checked={explain}
              onChange={(e) => setExplain(e.target.checked)}
              className="size-4 cursor-pointer accent-[--color-beam-400]"
            />
            Compose briefings with Claude
          </label>
        )}
      </header>

      <Callout tone="info" title="Advisory only — no control authority" icon={<ShieldAlert className="size-4" />}>
        This module issues no commands to plant equipment. Every recommendation traces to an
        inspectable rule, the sensor readings that triggered it, and the reference material behind
        it. A human operator decides and acts. That constraint is architectural, not a policy
        setting: there is no control path in the codebase.
      </Callout>

      {loading ? (
        <div className="space-y-4">
          {[0, 1].map((i) => <Skeleton key={i} className="h-64" />)}
        </div>
      ) : advisories.length === 0 ? (
        <Panel>
          <EmptyState
            icon={<Check className="size-8 text-ok-400" />}
            title="Nothing to advise"
            body="Every monitored parameter is inside its expected window for this operating scenario. The rules engine ran and found no condition worth an operator's attention."
          />
        </Panel>
      ) : (
        <>
          {advisories[0]?.ruleId.startsWith('GUARD') && (
            <Callout tone="warn" title="Process advisories suppressed">
              A measurement-trust guard has fired. Recommending a process change on the basis of
              readings the system does not trust would be exactly the failure mode the
              human-in-the-loop framing exists to prevent, so downstream advisories are withheld
              until the guard clears.
            </Callout>
          )}
          <div className="grid gap-5 xl:grid-cols-2">
            {advisories.map((a) => (
              <AdvisoryCard key={a.ruleId} a={a} canAct={can('operator')} onRecord={() => record(a)} />
            ))}
          </div>
        </>
      )}

      {data?.signals && (
        <Panel eyebrow="Rule inputs" title="Signal snapshot the engine evaluated">
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {[
              ['Excess O₂', `${data.signals.excessO2Pct.toFixed(1)} %`],
              ['Air-fuel ratio', data.signals.airFuelRatio.toFixed(2)],
              ['Flue temperature', `${data.signals.flueTempC.toFixed(0)} °C`],
              ['Load', `${data.signals.loadPct.toFixed(0)} %`],
              ['Days since service', String(data.signals.daysSinceService)],
              ['Thermal contrast', `${data.signals.thermalContrastK.toFixed(1)} K`],
              ['OOD score', data.signals.oodScore.toFixed(2)],
            ].map(([k, v]) => (
              <div key={k} className="rounded-lg border border-[--color-hairline] bg-ink-900/50 px-3 py-2">
                <div className="label-eyebrow">{k}</div>
                <div className="tnum mt-1 font-mono text-[15px] font-medium text-ink-050">{v}</div>
              </div>
            ))}
          </div>
          <div className="mt-4 border-t border-[--color-hairline] pt-3">
            <div className="label-eyebrow mb-2">Gas concentrations passed to the rules</div>
            <div className="flex flex-wrap gap-2">
              {Object.entries(data.signals.gasesPpm as Record<string, number>).map(([g, v]) => (
                <span key={g} className="rounded-lg border border-[--color-hairline] bg-ink-900/50 px-2.5 py-1 font-mono text-[12px]">
                  <span className="text-ink-300">{formula(g)}</span>{' '}
                  <span className="tnum text-ink-050">{v.toFixed(1)}</span>
                  <span className="text-ink-400"> ppm</span>
                </span>
              ))}
            </div>
          </div>
        </Panel>
      )}

      <Panel eyebrow="How this is built" title="Why it is a rules engine with retrieval, not free generation">
        <div className="grid gap-5 md:grid-cols-3">
          {[
            {
              n: '01',
              t: 'Rules decide',
              b: 'Ten explicit rules evaluate the readings against process parameters. Each is a named function with an inspectable condition — and each maps a pattern to a cause. High CO with low O₂ is an air-quantity problem; high CO with high O₂ is a mixing problem, and the fix for the first makes the second worse.',
            },
            {
              n: '02',
              t: 'Retrieval cites',
              b: 'Okapi BM25 over a curated base of combustion-optimisation practice, control technology and regulatory framing. Deterministic, so the same condition returns the same sources every time — which matters when an advisory has to be defensible after the fact.',
            },
            {
              n: '03',
              t: 'The model only explains',
              b: 'When enabled, Claude receives the rule conclusion, the evidence and the retrieved passages, and is instructed not to introduce any recommendation not already present. Without an API key the system falls back to grounded templates and loses nothing structural.',
            },
          ].map((s) => (
            <div key={s.n}>
              <div className="mb-2 font-mono text-[11px] text-beam-300">{s.n}</div>
              <p className="text-[14px] font-medium text-ink-050">{s.t}</p>
              <p className="mt-1.5 text-[13px] leading-relaxed text-ink-300 text-pretty">{s.b}</p>
            </div>
          ))}
        </div>
      </Panel>
    </div>
  )
}

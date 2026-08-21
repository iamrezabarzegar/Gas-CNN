import { useEffect, useMemo, useState } from 'react'
import { BookOpen, Search } from 'lucide-react'
import { Badge, EmptyState, Panel, Skeleton, inputClass } from '@/components/ui'
import { api } from '@/lib/api'
import { cn } from '@/lib/format'

interface Doc { key: string; title: string; source: string; category: string; body: string }

const CATEGORY_TONE: Record<string, 'info' | 'ok' | 'warn' | 'neutral' | 'accent'> = {
  'combustion-optimisation': 'info',
  'control-technology': 'accent',
  compliance: 'warn',
  maintenance: 'neutral',
  assurance: 'ok',
  efficiency: 'ok',
}

export default function Knowledge() {
  const [docs, setDocs] = useState<Doc[] | null>(null)
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<string | null>(null)

  useEffect(() => {
    api.get<Doc[]>('/api/knowledge').then((d) => { setDocs(d); setOpen(d[0]?.key ?? null) }).catch(() => {})
  }, [])

  const filtered = useMemo(() => {
    if (!docs) return []
    const t = q.trim().toLowerCase()
    if (!t) return docs
    return docs.filter(
      (d) =>
        d.title.toLowerCase().includes(t) ||
        d.body.toLowerCase().includes(t) ||
        d.category.includes(t),
    )
  }, [docs, q])

  if (!docs) return <Skeleton className="h-96" />

  const active = filtered.find((d) => d.key === open) ?? filtered[0]

  return (
    <div className="space-y-6">
      <header>
        <div className="label-eyebrow mb-1">Knowledge base</div>
        <h1 className="text-2xl font-semibold text-ink-050">Advisory reference material</h1>
        <p className="mt-1 max-w-3xl text-[14px] text-ink-300 text-pretty">
          The corpus the advisory module retrieves from. Every recommendation the system emits cites
          one or more of these entries — nothing reaches an operator that is not traceable to
          material here plus the sensor readings that triggered it.
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
        <div className="space-y-3">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-400" aria-hidden />
            <label htmlFor="kb-search" className="sr-only">Search the knowledge base</label>
            <input
              id="kb-search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search…"
              className={cn(inputClass, 'pl-9')}
            />
          </div>

          {filtered.length === 0 ? (
            <EmptyState title="No matching entries" body="Try a broader term." />
          ) : (
            <ul className="space-y-1.5">
              {filtered.map((d) => (
                <li key={d.key}>
                  <button
                    onClick={() => setOpen(d.key)}
                    className={cn(
                      'w-full cursor-pointer rounded-lg border px-3 py-2.5 text-left transition-colors',
                      d.key === active?.key
                        ? 'border-beam-500/45 bg-beam-500/[0.08]'
                        : 'border-[--color-hairline] hover:border-ink-500 hover:bg-ink-850',
                    )}
                  >
                    <p className={cn('text-[13px] font-medium', d.key === active?.key ? 'text-beam-200' : 'text-ink-050')}>
                      {d.title}
                    </p>
                    <p className="mt-1 font-mono text-[10.5px] text-ink-400">{d.key}</p>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {active && (
          <Panel
            eyebrow={active.source}
            title={active.title}
            action={<Badge tone={CATEGORY_TONE[active.category] ?? 'neutral'}>{active.category}</Badge>}
          >
            <div className="space-y-4">
              {active.body.split('\n\n').map((para, i) => (
                <p key={i} className="text-[14px] leading-relaxed text-ink-100 text-pretty">
                  {para}
                </p>
              ))}
            </div>
            <div className="mt-6 border-t border-[--color-hairline] pt-4">
              <p className="font-mono text-[11px] text-ink-400">
                retrieval key: {active.key}
              </p>
              <p className="mt-2 text-[12px] leading-relaxed text-ink-400 text-pretty">
                Retrieved by Okapi BM25 over title, category and body. The scoring is deterministic,
                so the same operating condition returns the same citations every time — which is
                what makes an advisory defensible after the fact.
              </p>
            </div>
          </Panel>
        )}
      </div>
    </div>
  )
}

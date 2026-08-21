import { Component, type ErrorInfo, type ReactNode } from 'react'

/**
 * Last line of defence against a white screen.
 *
 * React unmounts the entire tree when a render or effect throws, so without a
 * boundary one bad component produces a blank page and no on-screen explanation —
 * the failure mode that hid a `useEffect` returning a non-function until someone
 * opened DevTools. This catches it, keeps the rest of the shell alive, and prints
 * the actual error where it will be seen.
 */
interface State {
  error: Error | null
  info: ErrorInfo | null
}

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null, info: null }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    this.setState({ info })
    console.error('[SPECTRA] render error:', error, info.componentStack)
  }

  render() {
    const { error, info } = this.state
    if (!error) return this.props.children

    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas px-5 py-16">
        <div className="panel-raised w-full max-w-2xl p-7">
          <div className="label-eyebrow mb-2 text-bad-400">Interface error</div>
          <h1 className="text-xl font-semibold text-ink-050">
            Something in this view failed to render
          </h1>
          <p className="mt-2 text-[14px] leading-relaxed text-ink-200 text-pretty">
            The API and the model are unaffected — this is a front-end fault. The error is
            below, and the full component stack is in the browser console.
          </p>

          <pre className="mt-5 overflow-x-auto rounded-lg border border-bad-500/30 bg-bad-500/[0.07] p-3 font-mono text-[12px] text-bad-400">
            {error.name}: {error.message}
          </pre>

          {info?.componentStack && (
            <details className="mt-3">
              <summary className="cursor-pointer text-[13px] text-ink-300 hover:text-ink-050">
                Component stack
              </summary>
              <pre className="mt-2 max-h-56 overflow-auto rounded-lg border border-[--color-hairline] bg-ink-900/60 p-3 font-mono text-[11px] leading-relaxed text-ink-300">
                {info.componentStack.trim()}
              </pre>
            </details>
          )}

          <div className="mt-6 flex flex-wrap gap-2">
            <button
              onClick={() => this.setState({ error: null, info: null })}
              className="h-11 cursor-pointer rounded-lg bg-beam-400 px-4 text-sm font-semibold text-ink-950 hover:bg-beam-300"
            >
              Try again
            </button>
            <button
              onClick={() => window.location.reload()}
              className="h-11 cursor-pointer rounded-lg border border-[--color-hairline-strong] bg-ink-750 px-4 text-sm text-ink-050 hover:bg-ink-700"
            >
              Reload the page
            </button>
          </div>
        </div>
      </div>
    )
  }
}

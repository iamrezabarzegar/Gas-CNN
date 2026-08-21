/**
 * API client.
 *
 * The access token is deliberately held in memory only. Refresh lives in an
 * httpOnly cookie the page cannot read, so a script injection cannot walk off
 * with a long-lived credential. On a 401 the client silently refreshes once and
 * replays the request; if that fails it clears the session rather than looping.
 */

let accessToken: string | null = null
let refreshing: Promise<string | null> | null = null
const listeners = new Set<(t: string | null) => void>()

export function setToken(t: string | null) {
  accessToken = t
  listeners.forEach((l) => l(t))
}
export function getToken() {
  return accessToken
}
export function onTokenChange(fn: (t: string | null) => void) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message)
    this.name = 'ApiError'
  }
}

async function refreshAccess(): Promise<string | null> {
  // A single in-flight refresh shared by every caller: without this, a page that
  // fires six requests at once on load produces six refreshes and five of them
  // race to rotate the same token.
  if (!refreshing) {
    refreshing = (async () => {
      try {
        const res = await fetch('/api/auth/refresh', {
          method: 'POST',
          credentials: 'include',
        })
        if (!res.ok) return null
        const data = await res.json()
        setToken(data.accessToken)
        return data.accessToken as string
      } catch {
        return null
      } finally {
        // Cleared on the next tick so simultaneous callers all observe the same
        // promise before it is discarded.
        setTimeout(() => (refreshing = null), 0)
      }
    })()
  }
  return refreshing
}

async function request<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  const headers = new Headers(init.headers)
  if (!headers.has('Content-Type') && init.body) headers.set('Content-Type', 'application/json')
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`)

  const res = await fetch(path, { ...init, headers, credentials: 'include' })

  if (res.status === 401 && retry) {
    const t = await refreshAccess()
    if (t) return request<T>(path, init, false)
    setToken(null)
  }

  if (!res.ok) {
    let message = res.statusText
    try {
      const body = await res.json()
      message = body.detail ?? body.message ?? message
    } catch {
      /* non-JSON error body — keep the status text */
    }
    throw new ApiError(res.status, message)
  }

  if (res.status === 204) return undefined as T
  const ct = res.headers.get('content-type') ?? ''
  return (ct.includes('json') ? res.json() : res.text()) as Promise<T>
}

export const api = {
  get: <T,>(p: string) => request<T>(p),
  post: <T,>(p: string, body?: unknown) =>
    request<T>(p, { method: 'POST', body: body ? JSON.stringify(body) : undefined }),
  patch: <T,>(p: string, body?: unknown) =>
    request<T>(p, { method: 'PATCH', body: body ? JSON.stringify(body) : undefined }),
  bootstrap: refreshAccess,
}

export async function login(email: string, password: string) {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ email, password }),
  })
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw new ApiError(res.status, body.detail ?? 'Sign-in failed')
  }
  const data = await res.json()
  setToken(data.accessToken)
  return data.user as SessionUser
}

export async function logout() {
  await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }).catch(() => {})
  setToken(null)
}

export function downloadUrl(path: string) {
  return path
}

/* ── types ─────────────────────────────────────────────────────────────── */
export type Role = 'viewer' | 'operator' | 'engineer' | 'admin'

export interface SessionUser {
  id: number
  email: string
  name: string
  role: Role
  jobTitle: string
}

export interface GasReading {
  gas: string
  ppm: number
  globalPpm: number
  truthPpm: number
  confidence: number
  sigmaPpm: number
  physicsPpm: number
  detected: boolean
  limitPpm: number | null
  color: string
}

export interface LiveFrame {
  frame: number
  scenario: { key: string; label: string; description: string; expects: string }
  thermal: { width: number; height: number; data: string; minK: number; maxK: number }
  overlays: { resolution: number; gases: Record<string, { data: string; peakPpm: number }> }
  gases: GasReading[]
  diagnostics: {
    thermalContrastK: number
    estimatedContrastK: number
    oodScore: number
    pathLengthM: number
    modelVersion: string
    trained: boolean
  }
  process: {
    excessO2Pct: number
    airFuelRatio: number
    flueTempC: number
    firingRatePct: number
    loadPct: number
    daysSinceService: number
  }
}

export interface Advisory {
  ruleId: string
  title: string
  severity: 'info' | 'advisory' | 'urgent'
  confidence: number
  conclusion: string
  actions: string[]
  evidence: { label: string; value: string; detail: string }[]
  citations: {
    key: string
    title: string
    source: string
    category: string
    relevance: number
    excerpt: string
  }[]
  generator: string
  narrative?: string
}

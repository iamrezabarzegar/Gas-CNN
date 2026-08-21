import { create } from 'zustand'
import { api, login as apiLogin, logout as apiLogout, type Role, type SessionUser } from './api'

const ROLE_ORDER: Record<Role, number> = { viewer: 0, operator: 1, engineer: 2, admin: 3 }

interface AuthState {
  user: SessionUser | null
  status: 'loading' | 'authenticated' | 'anonymous'
  error: string | null
  signIn: (email: string, password: string) => Promise<void>
  signOut: () => Promise<void>
  restore: () => Promise<void>
  can: (minimum: Role) => boolean
}

export const useAuth = create<AuthState>((set, get) => ({
  user: null,
  status: 'loading',
  error: null,

  async signIn(email, password) {
    set({ error: null })
    try {
      const user = await apiLogin(email, password)
      set({ user, status: 'authenticated', error: null })
    } catch (e) {
      set({ error: e instanceof Error ? e.message : 'Sign-in failed' })
      throw e
    }
  },

  async signOut() {
    await apiLogout()
    set({ user: null, status: 'anonymous' })
  },

  /** Silent restore on boot — the refresh cookie survives a reload, the token does not. */
  async restore() {
    const token = await api.bootstrap()
    if (!token) return set({ user: null, status: 'anonymous' })
    try {
      const user = await api.get<SessionUser>('/api/auth/me')
      set({ user, status: 'authenticated' })
    } catch {
      set({ user: null, status: 'anonymous' })
    }
  },

  /**
   * Mirrors the server's ordered role hierarchy so the UI can hide controls the
   * API would reject. This is presentation only — the server enforces the same
   * check independently, because a hidden button is not access control.
   */
  can(minimum) {
    const u = get().user
    if (!u) return false
    return ROLE_ORDER[u.role] >= ROLE_ORDER[minimum]
  },
}))

interface UiState {
  scenario: string
  deviceId: number
  setScenario: (s: string) => void
  setDeviceId: (id: number) => void
}

export const useUi = create<UiState>((set) => ({
  scenario: 'nominal',
  deviceId: 1,
  setScenario: (scenario) => set({ scenario }),
  setDeviceId: (deviceId) => set({ deviceId }),
}))

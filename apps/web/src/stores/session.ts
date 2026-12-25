import { loginSchema, meSchema, type Me } from '@setcraft/shared'
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { forgetInvitation, pendingInvitation } from '../invitation'

export type SessionStatus = 'unknown' | 'signedIn' | 'signedOut' | 'expired' | 'unavailable'

const request = (path: string, method = 'GET', body?: object) =>
  fetch(path, {
    method,
    ...(body && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(10_000),
  })

export const useSessionStore = defineStore('session', () => {
  const status = ref<SessionStatus>('unknown')
  const role = ref<Me['role'] | null>(null)

  /** Accounts the owner has yet to add in Spotify. */
  const waiting = ref(0)

  /** Seconds the server asked to wait after the last refused login. */
  const retryAfter = ref(0)

  function end(next: SessionStatus) {
    status.value = next
    role.value = null
    waiting.value = 0
  }

  /** Asks the server, which also renews the session. */
  async function load() {
    try {
      const response = await request('/api/me')
      if (response.status === 401) {
        const { error } = (await response.json()) as { error?: string }
        // Once told that it expired, keep saying so while the visitor stays signed out.
        return end(error === 'session_expired' || status.value === 'expired' ? 'expired' : 'signedOut')
      }
      // A limit says nothing about the session: whoever is in stays where they are.
      if (response.status === 429 && status.value === 'signedIn') return
      if (!response.ok) return end('unavailable')
      const me = meSchema.parse(await response.json())
      role.value = me.role
      waiting.value = me.waiting ?? 0
      status.value = 'signedIn'
      // Whoever is in has no use for a link.
      forgetInvitation()
    } catch {
      end('unavailable')
    }
  }

  /** Leaves for Spotify, or returns why it cannot. */
  async function login(): Promise<'intentos' | 'no-disponible' | null> {
    try {
      const invitation = pendingInvitation()
      const response = await request('/api/auth/login', 'POST', invitation ? { invitation } : undefined)
      if (response.status === 429) {
        // The firewall also answers 429, for a minute and without this body.
        const body = (await response.json().catch(() => null)) as { error?: string } | null
        if (body?.error !== 'too_many_attempts') return 'no-disponible'
        // Ten minutes is the whole window of the limit.
        retryAfter.value = Number(response.headers.get('retry-after')) || 600
        return 'intentos'
      }
      if (!response.ok) return 'no-disponible'
      window.location.assign(loginSchema.parse(await response.json()).url)
      return null
    } catch {
      return 'no-disponible'
    }
  }

  /** For the other stores, when the server says the access is over. */
  const expire = () => end('expired')

  async function logout() {
    try {
      if (!(await request('/api/auth/logout', 'POST')).ok) return false
    } catch {
      return false
    }
    end('signedOut')
    return true
  }

  /** 'expired' means nothing was deleted: the user has to sign in again. */
  async function deleteData(): Promise<'deleted' | 'expired' | 'failed'> {
    try {
      const response = await request('/api/me', 'DELETE')
      if (response.status === 401) {
        end('expired')
        return 'expired'
      }
      if (!response.ok) return 'failed'
    } catch {
      return 'failed'
    }
    end('signedOut')
    return 'deleted'
  }

  return { status, role, waiting, retryAfter, load, login, expire, logout, deleteData }
})

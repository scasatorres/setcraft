import { loginSchema, meSchema, type Appearance, type Me } from '@setcraft/shared'
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { forgetInvitation, pendingInvitation } from '../invitation'

declare global {
  interface Window {
    /** Set by public/theme.js, which paints the page. */
    appearance?: { canGlass: boolean; set(choice: Appearance): void }
  }
}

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

  /** Theme and transparencies chosen by who is signed in. Null follows the system. */
  const appearance = ref<Appearance>({ theme: null, glass: null })
  /** Counts what changes the appearance here, to tell an answer that is older. */
  let changes = 0
  /** Chosen here and not yet in the account: the server does not override it. */
  let pending: Partial<Appearance> = {}
  let saving: Promise<unknown> = Promise.resolve()

  function paint(next: Appearance) {
    appearance.value = next
    window.appearance?.set(next)
  }

  function end(next: SessionStatus) {
    // Without a session it follows the system. A server that fails says nothing about it.
    if (next !== 'unavailable') {
      changes++
      pending = {}
      paint({ theme: null, glass: null })
    }
    status.value = next
    role.value = null
    waiting.value = 0
  }

  /** Asks the server, which also renews the session. */
  async function load() {
    const before = changes
    const behind = { ...pending }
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
      // An answer asked for before a later choice says nothing.
      if (before === changes) paint({ theme: me.theme ?? null, glass: me.glass ?? null, ...behind })
      status.value = 'signedIn'
      // Whoever is in has no use for a link.
      forgetInvitation()
    } catch {
      end('unavailable')
    }
  }

  /**
   * Applies at once and saves in the account. One request at a time, with only what was
   * changed here and is not saved yet: what another device chose stays.
   */
  function choose(change: Partial<Appearance>) {
    paint({ ...appearance.value, ...change })
    pending = { ...pending, ...change }
    const mine = ++changes
    // Signed out while the request was on its way: there is nothing left to say.
    // Unreachable is not signed out: the choice is still pending, so say so.
    const gone = () => status.value === 'signedOut' || status.value === 'expired'
    const failed = () => (gone() ? 'superseded' : 'failed')
    const save = async (): Promise<'saved' | 'superseded' | 'expired' | 'failed'> => {
      // A later choice carries this one, or the session is over.
      if (mine !== changes) return 'superseded'
      const sent = { ...pending }
      const fields = Object.keys(sent) as (keyof Appearance)[]
      // All of it went with the request before.
      if (!fields.length) return 'saved'
      try {
        const response = await request('/api/me/appearance', 'PATCH', sent)
        if (response.status === 401) {
          if (gone()) return 'superseded'
          end('expired')
          return 'expired'
        }
        if (!response.ok) return failed()
      } catch {
        return failed()
      }
      for (const field of fields) if (pending[field] === sent[field]) delete pending[field]
      return 'saved'
    }
    const result = saving.then(save)
    saving = result
    return result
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

  return { status, role, waiting, appearance, retryAfter, load, choose, login, expire, logout, deleteData }
})

import {
  createdSetSchema,
  setDetailSchema,
  setListSchema,
  type CreateSet,
  type EditEntry,
  type SetDetail,
  type SetSummary,
} from '@setcraft/shared'
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { useSessionStore } from './session'

/** `unconfirmed`: no answer came, so the set may or may not have been made. */
export type CreateFailure = 'limit' | 'catalog' | 'expired' | 'failed' | 'unconfirmed'

export const useSetsStore = defineStore('sets', () => {
  const status = ref<'loading' | 'ready' | 'error'>('loading')
  const list = ref<SetSummary[]>([])
  const session = useSessionStore()
  /** A set was just deleted: the list takes the focus its button left. */
  const removed = ref(false)

  async function send(path: string, init: RequestInit = {}, timeout = 10_000) {
    const response = await fetch(`/api/sets${path}`, { ...init, signal: AbortSignal.timeout(timeout) })
    if (response.status === 401) session.expire()
    return response
  }

  async function load(): Promise<'expired' | void> {
    status.value = 'loading'
    try {
      const response = await send('')
      if (response.status === 401) return 'expired'
      if (!response.ok) throw new Error()
      list.value = setListSchema.parse(await response.json()).sets
      status.value = 'ready'
    } catch {
      status.value = 'error'
    }
  }

  async function get(id: string): Promise<SetDetail | 'missing' | 'expired' | 'failed'> {
    try {
      const response = await send(`/${encodeURIComponent(id)}`)
      if (response.status === 401) return 'expired'
      if (response.status === 404) return 'missing'
      if (!response.ok) return 'failed'
      return setDetailSchema.parse(await response.json())
    } catch {
      return 'failed'
    }
  }

  async function create(input: CreateSet): Promise<{ id: string } | CreateFailure> {
    let response: Response
    try {
      // Longer than the server may take: the first catalog load is slow.
      response = await send(
        '',
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) },
        70_000,
      )
    } catch {
      return 'unconfirmed'
    }
    if (response.status === 401) return 'expired'
    try {
      const body: unknown = await response.json()
      if (response.ok) return createdSetSchema.parse(body)
      const { error } = body as { error?: unknown }
      // The firewall also answers 429: only the API's own says the day is used up.
      if (response.status === 429 && error === 'too_many_sets') return 'limit'
      return error === 'catalog_unavailable' ? 'catalog' : 'failed'
    } catch {
      return response.ok ? 'unconfirmed' : 'failed'
    }
  }

  /** Both can be sent again without harm, so a lost answer is one more failure. */
  async function change(id: string, init: RequestInit): Promise<'done' | 'missing' | 'expired' | 'failed'> {
    try {
      const response = await send(`/${encodeURIComponent(id)}`, init)
      if (response.status === 401) return 'expired'
      if (response.status === 404) return 'missing'
      return response.ok ? 'done' : 'failed'
    } catch {
      return 'failed'
    }
  }

  async function rename(id: string, name: string) {
    const result = await change(id, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name }),
    })
    if (result === 'done') list.value = list.value.map((set) => (set.id === id ? { ...set, name } : set))
    return result
  }

  /** A set that is no longer there is as deleted as one deleted now. */
  async function remove(id: string): Promise<'done' | 'expired' | 'failed'> {
    const result = await change(id, { method: 'DELETE' })
    if (result !== 'done' && result !== 'missing') return result
    list.value = list.value.filter((set) => set.id !== id)
    return 'done'
  }

  /** A lost or unreadable answer is `failed`: the change may or may not have been made. */
  async function edit(
    id: string,
    entryId: string,
    change: EditEntry,
  ): Promise<SetDetail | 'stale' | 'expired' | 'failed'> {
    try {
      const response = await send(`/${encodeURIComponent(id)}/entries/${encodeURIComponent(entryId)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(change),
      })
      if (response.status === 401) return 'expired'
      if (response.status === 409) return 'stale'
      if (!response.ok) return 'failed'
      return setDetailSchema.parse(await response.json())
    } catch {
      return 'failed'
    }
  }

  return { status, list, removed, load, get, create, rename, remove, edit }
})

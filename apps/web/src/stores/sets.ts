import {
  alternativesSchema,
  createdSetSchema,
  exportedSchema,
  mustHaveAddedSchema,
  setDetailSchema,
  setListSchema,
  type AddMustHave,
  type Alternatives,
  type BanEntry,
  type CorrectEntry,
  type CreateSet,
  type EditEntry,
  type Exported,
  type ExportRequest,
  type MustHaveAdded,
  type SetDetail,
  type SetSummary,
  type UndoMustHave,
} from '@setcraft/shared'
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { useSessionStore } from './session'

/** `unconfirmed`: no answer came, so the set may or may not have been made. */
export type CreateFailure = 'limit' | 'catalog' | 'expired' | 'failed' | 'unconfirmed'

/** `unconfirmed`: no answer came, so it may or may not have been done. */
export type ExportFailure =
  | { reason: 'expired' | 'missing' | 'running' | 'gone' | 'confirm' | 'empty' | 'unconfirmed' | 'createUnconfirmed' | 'failed' }
  // With `added` and `total`, the playlist was being written and is left incomplete.
  | { reason: 'permission'; added?: number; total?: number }
  | { reason: 'limit' | 'quota'; wait: number; added?: number; total?: number }
  | { reason: 'partial'; added: number; total: number }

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

  /** Read before going to its page, which takes it: it is drawn without waiting. */
  let handed: SetDetail | null = null
  const hand = (set: SetDetail) => (handed = set)
  function take(id: string) {
    const set = handed?.id === id ? handed : null
    handed = null
    return set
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

  /** A copy that was asked for and not answered yet: here, as its screen may be left meanwhile. */
  /** The set being copied, until the answer comes. */
  const copying = ref<string | null>(null)

  /** Reads the list again behind the back of whoever is looking at it. */
  async function refresh() {
    try {
      const response = await send('')
      if (response.ok) list.value = setListSchema.parse(await response.json()).sets
    } catch {
      // What was there stays.
    }
  }

  /** `unconfirmed`: no answer came, so the copy may or may not have been made. */
  async function duplicate(id: string): Promise<{ id: string } | 'missing' | 'expired' | 'limit' | 'failed' | 'unconfirmed'> {
    copying.value = id
    let response: Response | undefined
    try {
      response = await send(`/${encodeURIComponent(id)}/duplicate`, { method: 'POST' })
      if (response.status === 401) return 'expired'
      if (response.status === 404) return 'missing'
      if (response.ok) return createdSetSchema.parse(await response.json())
      const { error } = (await response.json()) as { error?: unknown }
      // The firewall also answers 429: only the API's own says there are too many copies.
      return error === 'too_many_copies' ? 'limit' : 'failed'
    } catch {
      return !response || response.ok ? 'unconfirmed' : 'failed'
    } finally {
      copying.value = null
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

  /** An answer that could not be had, or what the API says when it refuses. */
  async function post(path: string, method: 'POST' | 'PATCH' | 'PUT', body: object, timeout?: number) {
    try {
      const response = await send(
        path,
        { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
        timeout,
      )
      if (response.ok) return { body: (await response.json()) as unknown }
      if (response.status === 401) return 'expired'
      const { error } = ((await response.json().catch(() => null)) ?? {}) as { error?: unknown }
      if (error === 'track_unavailable') return 'taken'
      if (error === 'banned') return 'banned'
      if (error === 'too_many_must_haves') return 'full'
      if (error === 'already_must_have') return 'already'
      if (response.status === 409) return 'stale'
      if (error === 'catalog_unavailable') return 'catalog'
      // The firewall also answers 429: only the API's own says the day is used up.
      if (error === 'too_many_sets') return 'limit'
      return response.status === 404 ? 'gone' : 'failed'
    } catch {
      return 'failed'
    }
  }

  /** Longer than the server may take when it has to load the catalog again. */
  const CATALOG_TIMEOUT = 70_000

  const entryPath = (id: string, entryId: string) =>
    `/${encodeURIComponent(id)}/entries/${encodeURIComponent(entryId)}`

  async function parsed<T>(answer: ReturnType<typeof post>, schema: { parse(body: unknown): T }) {
    const result = await answer
    if (typeof result === 'string') return result
    try {
      return schema.parse(result.body)
    } catch {
      return 'failed'
    }
  }

  /** A lost or unreadable answer is `failed`: the change may or may not have been made. */
  function edit(id: string, entryId: string, change: EditEntry) {
    const timeout = 'trackId' in change ? CATALOG_TIMEOUT : undefined
    return parsed<SetDetail>(post(entryPath(id, entryId), 'PATCH', change, timeout), setDetailSchema)
  }

  function regenerate(id: string, revision: number) {
    const path = `/${encodeURIComponent(id)}/regenerate`
    return parsed<SetDetail>(post(path, 'POST', { revision }, CATALOG_TIMEOUT), setDetailSchema)
  }

  /** As `edit`. */
  function ban(id: string, entryId: string, asked: BanEntry) {
    return parsed<SetDetail>(post(`${entryPath(id, entryId)}/ban`, 'POST', asked), setDetailSchema)
  }

  /** As `edit`. */
  function correct(id: string, entryId: string, asked: CorrectEntry) {
    return parsed<SetDetail>(post(`${entryPath(id, entryId)}/correction`, 'PUT', asked), setDetailSchema)
  }

  /** As `edit`. */
  function addMustHave(id: string, asked: AddMustHave) {
    const path = `/${encodeURIComponent(id)}/must-haves`
    return parsed<MustHaveAdded>(post(path, 'POST', asked), mustHaveAddedSchema)
  }

  /** As `edit`. */
  function undoMustHave(id: string, entryId: string, asked: UndoMustHave) {
    const path = `/${encodeURIComponent(id)}/must-haves/${encodeURIComponent(entryId)}/undo`
    return parsed<SetDetail>(post(path, 'POST', asked), setDetailSchema)
  }

  /** Changes nothing, so whatever means the set is not as read is `stale`. */
  async function alternatives(id: string, entryId: string, asked: { revision: number; page: number }) {
    const path = `${entryPath(id, entryId)}/alternatives`
    const result = await parsed<Alternatives>(post(path, 'POST', asked, CATALOG_TIMEOUT), alternativesSchema)
    if (typeof result !== 'string') return result
    if (result === 'gone') return 'stale'
    return result === 'expired' || result === 'stale' || result === 'catalog' ? result : 'failed'
  }

  async function exportSet(id: string, asked: ExportRequest): Promise<Exported | ExportFailure> {
    try {
      // Longer than the server may live.
      const response = await send(
        `/${encodeURIComponent(id)}/export`,
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(asked) },
        70_000,
      )
      if (response.ok) return exportedSchema.parse(await response.json())
      if (response.status === 401) return { reason: 'expired' }
      if (response.status === 404) return { reason: 'missing' }
      const body = ((await response.json().catch(() => null)) ?? {}) as {
        error?: unknown
        quota?: unknown
        added?: unknown
        total?: unknown
      }
      const missing = typeof body.total === 'number' ? { added: Number(body.added), total: body.total } : {}
      if (body.error === 'spotify_permission') return { reason: 'permission', ...missing }
      if (body.error === 'confirm_update') return { reason: 'confirm' }
      if (body.error === 'export_running') return { reason: 'running' }
      if (body.error === 'playlist_gone') return { reason: 'gone' }
      if (body.error === 'nothing_to_export') return { reason: 'empty' }
      if (body.error === 'create_unconfirmed') return { reason: 'createUnconfirmed' }
      if (body.error === 'export_partial') {
        return { reason: 'partial', added: Number(body.added), total: Number(body.total) }
      }
      if (body.error === 'spotify_limit') {
        const wait = Number(response.headers.get('retry-after')) || 60
        return { reason: body.quota ? 'quota' : 'limit', wait, ...missing }
      }
      return { reason: 'failed' }
    } catch {
      return { reason: 'unconfirmed' }
    }
  }

  return { exportSet, status, list, removed, load, get, hand, take, create, rename, copying, duplicate, refresh, remove, edit, ban, correct, regenerate, alternatives, addMustHave, undoMustHave }
})

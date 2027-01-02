import { voteListSchema, type TrackVote, type VoteValue } from '@setcraft/shared'
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { useSessionStore } from './session'

export const useVotesStore = defineStore('votes', () => {
  const status = ref<'loading' | 'ready' | 'error'>('loading')
  /** The last one read: a failure does not empty it. */
  const list = ref<TrackVote[]>([])
  const session = useSessionStore()

  async function send(path: string, init: RequestInit = {}) {
    const response = await fetch(`/api/votes${path}`, { ...init, signal: AbortSignal.timeout(10_000) })
    if (response.status === 401) session.expire()
    return response
  }

  async function load(): Promise<'expired' | void> {
    status.value = 'loading'
    try {
      const response = await send('')
      if (response.status === 401) return 'expired'
      if (!response.ok) throw new Error()
      list.value = voteListSchema.parse(await response.json()).votes
      status.value = 'ready'
    } catch {
      status.value = 'error'
    }
  }

  /** `null` removes the vote; one that is no longer there is as removed. Both can be sent again. */
  async function vote(trackId: string, value: VoteValue | null): Promise<'done' | 'expired' | 'failed'> {
    try {
      const response = await send(
        `/${encodeURIComponent(trackId)}`,
        value === null
          ? { method: 'DELETE' }
          : { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ value }) },
      )
      if (response.status === 401) return 'expired'
      if (!response.ok && !(value === null && response.status === 404)) return 'failed'
      if (value === null) list.value = list.value.filter((other) => other.trackId !== trackId)
      return 'done'
    } catch {
      return 'failed'
    }
  }

  return { status, list, load, vote }
})

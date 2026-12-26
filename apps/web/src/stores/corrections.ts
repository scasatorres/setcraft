import { correctionListSchema, type TrackCorrection } from '@setcraft/shared'
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { useSessionStore } from './session'

export const useCorrectionsStore = defineStore('corrections', () => {
  const status = ref<'loading' | 'ready' | 'error'>('loading')
  /** The last one read: a failure does not empty it. */
  const list = ref<TrackCorrection[]>([])
  const session = useSessionStore()

  async function send(path: string, init: RequestInit = {}) {
    const response = await fetch(`/api/corrections${path}`, { ...init, signal: AbortSignal.timeout(10_000) })
    if (response.status === 401) session.expire()
    return response
  }

  async function load(): Promise<'expired' | void> {
    status.value = 'loading'
    try {
      const response = await send('')
      if (response.status === 401) return 'expired'
      if (!response.ok) throw new Error()
      list.value = correctionListSchema.parse(await response.json()).corrections
      status.value = 'ready'
    } catch {
      status.value = 'error'
    }
  }

  /** A correction that is no longer there is as undone as one undone now. */
  async function restore(trackId: string): Promise<'done' | 'expired' | 'failed'> {
    try {
      const response = await send(`/${encodeURIComponent(trackId)}`, { method: 'DELETE' })
      if (response.status === 401) return 'expired'
      if (!response.ok && response.status !== 404) return 'failed'
      list.value = list.value.filter((correction) => correction.trackId !== trackId)
      return 'done'
    } catch {
      return 'failed'
    }
  }

  return { status, list, load, restore }
})

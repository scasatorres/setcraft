import { banListSchema, type Ban } from '@setcraft/shared'
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { useSessionStore } from './session'

export const useBansStore = defineStore('bans', () => {
  const status = ref<'loading' | 'ready' | 'error'>('loading')
  /** The last one read: a failure does not empty it. */
  const list = ref<Ban[]>([])
  const session = useSessionStore()

  async function send(path: string, init: RequestInit = {}) {
    const response = await fetch(`/api/bans${path}`, { ...init, signal: AbortSignal.timeout(10_000) })
    if (response.status === 401) session.expire()
    return response
  }

  async function load(): Promise<'expired' | void> {
    status.value = 'loading'
    try {
      const response = await send('')
      if (response.status === 401) return 'expired'
      if (!response.ok) throw new Error()
      list.value = banListSchema.parse(await response.json()).bans
      status.value = 'ready'
    } catch {
      status.value = 'error'
    }
  }

  /** A ban that is no longer there is as lifted as one lifted now. */
  async function lift(id: string): Promise<'done' | 'expired' | 'failed'> {
    try {
      const response = await send(`/${encodeURIComponent(id)}`, { method: 'DELETE' })
      if (response.status === 401) return 'expired'
      if (!response.ok && response.status !== 404) return 'failed'
      list.value = list.value.filter((ban) => ban.id !== id)
      return 'done'
    } catch {
      return 'failed'
    }
  }

  return { status, list, load, lift }
})

import { healthSchema } from '@setcraft/shared'
import { defineStore } from 'pinia'
import { ref } from 'vue'

export type Status = 'checking' | 'up' | 'down' | 'unknown'

export const useHealthStore = defineStore('health', () => {
  const api = ref<Status>('checking')
  const database = ref<Status>('checking')

  async function check() {
    api.value = 'checking'
    database.value = 'checking'
    try {
      const response = await fetch('/api/health', { signal: AbortSignal.timeout(8000) })
      const health = healthSchema.parse(await response.json())
      api.value = health.api
      database.value = health.database
    } catch {
      // Without a valid answer nothing is known about the database.
      api.value = 'down'
      database.value = 'unknown'
    }
  }

  return { api, database, check }
})

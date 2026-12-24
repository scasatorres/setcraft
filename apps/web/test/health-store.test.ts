import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useHealthStore } from '../src/stores/health'

describe('health store', () => {
  beforeEach(() => setActivePinia(createPinia()))
  afterEach(() => vi.unstubAllGlobals())

  // The network is the only thing replaced.
  async function checkWith(reply: () => Promise<Response>) {
    vi.stubGlobal('fetch', reply)
    const store = useHealthStore()
    await store.check()
    return { api: store.api, database: store.database }
  }

  it('shows a database that is down behind a working API', async () => {
    const body = JSON.stringify({ api: 'up', database: 'down' })
    expect(await checkWith(async () => new Response(body, { status: 503 }))).toEqual({
      api: 'up',
      database: 'down',
    })
  })

  it.each([
    ['the request fails', () => Promise.reject(new TypeError('offline'))],
    ['the answer is not JSON', async () => new Response('Bad gateway', { status: 502 })],
    ['the answer has another shape', async () => new Response('{"ok":true}')],
  ])('marks the API down when %s', async (_case, reply) => {
    expect(await checkWith(reply)).toEqual({ api: 'down', database: 'unknown' })
  })
})

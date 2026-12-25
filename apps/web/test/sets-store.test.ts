import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSetsStore } from '../src/stores/sets'

describe('sets store', () => {
  beforeEach(() => setActivePinia(createPinia()))
  afterEach(() => vi.unstubAllGlobals())

  // The network is the only thing replaced.
  async function createAnswered(status: number, body: string | null) {
    vi.stubGlobal('fetch', async () => new Response(body, { status }))
    return useSetsStore().create({ profile: 'house', duration: 60, bpm: 126, name: 'House' })
  }

  it('knows the daily limit by its error', async () => {
    expect(await createAnswered(429, '{"error":"too_many_sets"}')).toBe('limit')
  })

  it.each([
    ['another error', '{"error":"too_many_attempts"}'],
    ['the JSON of the firewall', '{"error":{"code":"429","message":"Too Many Requests"}}'],
    ['a null body', 'null'],
    ['a page that is not JSON', '<!doctype html><title>429</title>'],
    ['plain text', 'Too Many Requests'],
    ['no body', null],
  ])('takes a 429 with %s as a passing failure', async (_case, body) => {
    expect(await createAnswered(429, body)).toBe('failed')
  })
})

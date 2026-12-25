import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSessionStore } from '../src/stores/session'

describe('session store', () => {
  beforeEach(() => setActivePinia(createPinia()))
  afterEach(() => vi.unstubAllGlobals())

  // The network and the browser address are the only things replaced.
  const assign = vi.fn()
  function answer(status: number, body?: object, headers?: Record<string, string>) {
    vi.stubGlobal('window', { location: { assign } })
    vi.stubGlobal('fetch', async () => new Response(body && JSON.stringify(body), { status, headers }))
    return useSessionStore()
  }

  it.each([
    [200, { role: 'owner' }, 'signedIn'],
    [200, { role: 'admin' }, 'unavailable'],
    [401, { error: 'unauthenticated' }, 'signedOut'],
    [401, { error: 'session_expired' }, 'expired'],
    [503, { error: 'login_unavailable' }, 'unavailable'],
  ])('reads %i %j as %s', async (status, body, expected) => {
    const store = answer(status, body)

    await store.load()

    expect(store.status).toBe(expected)
  })

  it('keeps saying the access expired when asked again', async () => {
    await answer(401, { error: 'session_expired' }).load()

    const store = answer(401, { error: 'unauthenticated' })
    await store.load()

    expect(store.status).toBe('expired')
  })

  it('leaves for the address the server gives', async () => {
    const store = answer(200, { url: 'https://accounts.spotify.com/authorize?x=1' })

    expect(await store.login()).toBeNull()
    expect(assign).toHaveBeenCalledWith('https://accounts.spotify.com/authorize?x=1')
  })

  it.each([
    // A 429 that is not the limit of the API, such as the one of the firewall.
    [429, 'no-disponible'],
    [503, 'no-disponible'],
    [403, 'no-disponible'],
  ])('explains a login answered with %i', async (status, reason) => {
    expect(await answer(status, { error: 'x' }).login()).toBe(reason)
  })

  it('keeps how long to wait after too many attempts', async () => {
    const store = answer(429, { error: 'too_many_attempts' }, { 'retry-after': '30' })

    await store.login()

    expect(store.retryAfter).toBe(30)
  })

  it('stays signed in when a limit answers the session check', async () => {
    await answer(200, { role: 'owner' }).load()

    const store = answer(429)
    await store.load()

    expect(store.status).toBe('signedIn')
    expect(store.role).toBe('owner')
  })

  it('cannot tell who is in when a limit answers the first check', async () => {
    const store = answer(429)
    await store.load()

    expect(store.status).toBe('unavailable')
  })

  it.each([
    [204, 'deleted'],
    [401, 'expired'],
    [500, 'failed'],
  ])('reports deleting the data answered with %i as %s', async (status, result) => {
    expect(await answer(status).deleteData()).toBe(result)
  })

  it('stays signed in when logout fails', async () => {
    await answer(200, { role: 'owner' }).load()

    const store = answer(500)

    expect(await store.logout()).toBe(false)
    expect(store.status).toBe('signedIn')
  })
})

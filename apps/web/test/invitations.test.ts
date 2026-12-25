import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import { checkInvitation, forgetInvitation, pendingInvitation } from '../src/invitation'
import { createAppRouter } from '../src/router'
import { useInvitationsStore } from '../src/stores/invitations'
import { useSessionStore } from '../src/stores/session'

// Only the network and the browser are replaced.
const assign = vi.fn()
const sent: { path: string; method: string; body: unknown }[] = []
let answers: Record<string, [number, object?]>

beforeEach(() => {
  setActivePinia(createPinia())
  const stored = new Map<string, string>()
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  })
  vi.stubGlobal('window', { location: { assign } })
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    const method = init.method ?? 'GET'
    sent.push({ path, method, body: init.body && JSON.parse(init.body as string) })
    const [status, body] = answers[`${method} ${path}`] ?? [500]
    return new Response(body && JSON.stringify(body), { status })
  })
  forgetInvitation()
  sent.length = 0
  answers = { 'GET /api/me': [401, { error: 'unauthenticated' }] }
})
afterEach(() => vi.unstubAllGlobals())

const signedIn = (role: 'owner' | 'member') => (answers['GET /api/me'] = [200, { role }])

async function visit(path: string) {
  const router = createAppRouter(createMemoryHistory())
  await router.push(path)
  return router.currentRoute.value
}

describe('the link of an invitation', () => {
  it('leaves the address at once and is kept for the login', async () => {
    const route = await visit('/invitacion#Q7mK2x9T_fL4-pVbN8 ')

    expect(route.fullPath).toBe('/entrar')
    expect(pendingInvitation()).toBe('Q7mK2x9T_fL4-pVbN8')
    answers['POST /api/auth/login'] = [200, { url: 'https://accounts.spotify.com/authorize' }]
    await useSessionStore().login()
    expect(sent.at(-1)!.body).toEqual({ invitation: 'Q7mK2x9T_fL4-pVbN8' })
    // Still there, to try again.
    expect(pendingInvitation()).toBe('Q7mK2x9T_fL4-pVbN8')
    expect(sent.map((request) => request.path).join()).not.toContain('Q7mK2x9T')
  })

  it.each(['/invitacion', '/invitacion#', '/invitacion#abc%20def'])('says %s is not valid', async (path) => {
    await visit('/invitacion#older')

    const route = await visit(path)

    expect(route.fullPath).toBe('/entrar?estado=invalido')
    expect(pendingInvitation()).toBeNull()
  })

  it('is forgotten by whoever is already in', async () => {
    signedIn('member')

    expect((await visit('/invitacion#abc')).path).toBe('/')
    expect(pendingInvitation()).toBeNull()
  })

  it.each([
    [{ status: 'valid', expiresAt: '2026-12-31T10:00:00.000Z' }, 'abc'],
    [{ status: 'used' }, null],
    [{ status: 'expired' }, null],
    [{ status: 'revoked' }, null],
    [{ status: 'invalid' }, null],
  ])('is checked without spending it: %j', async (link, kept) => {
    await visit('/invitacion#abc')
    answers['POST /api/auth/invitation'] = [200, link]

    expect(await checkInvitation('abc')).toEqual(link)
    expect(pendingInvitation()).toBe(kept)
  })

  it('is kept when it cannot be checked', async () => {
    await visit('/invitacion#abc')

    expect(await checkInvitation('abc')).toBe('no-disponible')
    expect(pendingInvitation()).toBe('abc')
  })
})

describe('the invitations screen', () => {
  it.each([
    ['owner', '/invitaciones'],
    ['member', '/'],
  ] as const)('takes the %s to %s', async (role, path) => {
    signedIn(role)

    expect((await visit('/invitaciones')).path).toBe(path)
  })

  it('takes a visitor to the access screen', async () => {
    expect((await visit('/invitaciones')).path).toBe('/entrar')
  })

  const list = { seats: { people: 0, pending: 0, max: 5 }, invitations: [] }
  const link = {
    id: '00000000-0000-4000-8000-000000000001',
    link: 'https://setcraft.example/invitacion#abc',
    label: 'Lucía',
    expiresAt: '2026-12-31T10:00:00.000Z',
  }

  it('keeps the new link only until the screen is left', async () => {
    answers['GET /api/invitations'] = [200, list]
    answers['POST /api/invitations'] = [201, link]
    const store = useInvitationsStore()

    expect(await store.create('Lucía')).toBe('done')
    expect(store.created).toEqual(link)
    expect(store.status).toBe('ready')

    store.forgetLink()
    expect(store.created).toBeNull()
  })

  it('drops the new link only when that invitation is revoked, not another with its label', async () => {
    const other = '00000000-0000-4000-8000-000000000002'
    answers['GET /api/invitations'] = [200, list]
    answers['POST /api/invitations'] = [201, link]
    answers[`POST /api/invitations/${other}/revoke`] = [204]
    answers[`POST /api/invitations/${link.id}/revoke`] = [204]
    const store = useInvitationsStore()
    await store.create('Lucía')

    await store.revoke(other)
    expect(store.created).toEqual(link)

    await store.revoke(link.id)
    expect(store.created).toBeNull()
  })

  it.each([
    [409, 'conflict'],
    [500, 'failed'],
    [401, 'expired'],
  ])('reads a creation answered with %i as %s', async (status, result) => {
    answers['GET /api/invitations'] = [200, list]
    answers['POST /api/invitations'] = [status]
    const store = useInvitationsStore()

    expect(await store.create('Lucía')).toBe(result)
    expect(store.created).toBeNull()
    expect(useSessionStore().status).toBe(status === 401 ? 'expired' : 'unknown')
  })

  it('says it could not load the list', async () => {
    const store = useInvitationsStore()

    await store.load()

    expect(store.status).toBe('error')
  })
})

// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import App from '../src/App.vue'
import { createAppI18n } from '../src/i18n'
import { createAppRouter } from '../src/router'

beforeEach(() => {
  localStorage.setItem('setcraft.locale', 'es')
  sessionStorage.clear()
})
afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
  document.body.innerHTML = ''
})

/** Only the network is replaced. `calls` records what was asked of it. */
async function open(path: string, role: 'member' | null = null) {
  const calls: string[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    calls.push(url)
    if (url === '/api/me') return role ? Response.json({ role }) : Response.json({ error: 'unauthenticated' }, { status: 401 })
    if (url === '/api/auth/invitation') return Response.json({ status: 'valid', expiresAt: '2027-01-08T00:00:00.000Z' })
    return Response.json([])
  })
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createAppRouter(createMemoryHistory())
  await router.push(path)
  const view = mount(App, { attachTo: document.body, global: { plugins: [pinia, router, createAppI18n()] } })
  await flushPromises()
  return { view, router, calls }
}

const links = (selector: string) =>
  [...document.querySelectorAll<HTMLAnchorElement>(`${selector} a`)].map((link) => [link.getAttribute('href'), link.getAttribute('target')])

describe('the legal pages', () => {
  it.each([
    ['/privacidad', 'es', 'Política de privacidad', 'spotify.com/account/apps'],
    ['/privacidad', 'en', 'Privacy policy', 'ReccoBeats'],
    ['/condiciones', 'es', 'Condiciones de uso', 'Spotify es tercero beneficiario'],
    ['/condiciones', 'en', 'Terms of use', 'Spotify is a third-party beneficiary'],
  ])('%s opens without signing in, in %s', async (path, language, title, text) => {
    localStorage.setItem('setcraft.locale', language)

    const { view, router, calls } = await open(path)

    expect(router.currentRoute.value.path).toBe(path)
    expect(view.get('h1').text()).toBe(title)
    expect(view.get('main').text()).toContain(text)
    expect(document.title).toBe(`${title} | setcraft`)
    expect(calls).toEqual([])
  })

  it('changes of document from the link at its foot', async () => {
    const { view, router } = await open('/privacidad')

    await view.get('main > a[href="/condiciones"]').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.path).toBe('/condiciones')
    expect(view.get('h1').text()).toBe('Condiciones de uso')
  })
})

describe('accepting the terms', () => {
  it.each(['/entrar', '/invitacion#abc', '/entrar?estado=sin-alta', '/entrar?estado=borrado'])(
    'goes with the button on %s',
    async (path) => {
      const { view } = await open(path)

      expect(view.find('main button').exists()).toBe(true)
      expect(view.get('[data-accept-terms]').text()).toBe('Al continuar aceptas las condiciones de uso y la política de privacidad.')
      expect(links('[data-accept-terms]')).toEqual([
        ['/condiciones', null],
        ['/privacidad', null],
      ])
    },
  )

  it('links both pages from Account', async () => {
    await open('/cuenta', 'member')

    expect(links('main section')).toEqual(expect.arrayContaining([['/privacidad', null], ['/condiciones', null]]))
  })
})

it('goes with signing in again to search must-have tracks, in a new tab', async () => {
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/api/me') return Response.json({ role: 'member' })
    if (url.startsWith('/api/artists/reference/')) return Response.json({ artists: [], initial: [] })
    return Response.json({ error: 'spotify_permission_ended' }, { status: 403 })
  })
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createAppRouter(createMemoryHistory())
  await router.push('/crear')
  const view = mount(App, { attachTo: document.body, global: { plugins: [pinia, router, createAppI18n()] } })
  await flushPromises()

  await view.get('#track-search').setValue('same')
  await view.get('#track-search').trigger('keydown', { key: 'Enter' })
  await flushPromises()

  expect(links('#editor-mustHaves [data-accept-terms]')).toEqual([
    ['/condiciones', '_blank'],
    ['/privacidad', '_blank'],
  ])
})

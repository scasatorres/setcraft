// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import App from '../src/App.vue'
import { createAppI18n } from '../src/i18n'
import { createAppRouter } from '../src/router'

beforeEach(() => localStorage.setItem('setcraft.locale', 'es'))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  document.body.innerHTML = ''
})

const id = (letter: string) => letter.repeat(22)
/** Two of them share the name. */
const initial = [
  { id: id('a'), name: 'FISHER' },
  { id: id('b'), name: 'FISHER' },
  { id: id('c'), name: 'Mau P' },
]
const techno = [...initial.slice(0, 2), { id: id('t'), name: 'Kobosil' }]

type Answer = (path: string, method: string, body?: string) => Response | undefined | Promise<Response | undefined>

/** Only the network is replaced. What a test does not answer is answered here. */
async function open(answer: Answer = () => undefined, current = initial) {
  const sent: { path: string; body?: string }[] = []
  vi.stubGlobal('fetch', async (path: string, init: RequestInit = {}) => {
    if (path === '/api/me') return Response.json({ role: 'member' })
    const method = init.method ?? 'GET'
    sent.push({ path, body: init.body as string | undefined })
    const own = await answer(path, method, init.body as string)
    if (own) return own
    if (path === '/api/artists/reference/house') return Response.json({ artists: current, initial })
    if (path === '/api/artists/reference/techno') return Response.json({ artists: techno, initial: techno })
    if (path === '/api/sets') return Response.json({ error: 'internal_error' }, { status: 500 })
    return Response.json({ artists: [{ id: id('n'), name: 'Nuevo' }] })
  })
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createAppRouter(createMemoryHistory())
  await router.push('/crear')
  const view = mount(App, { attachTo: document.body, global: { plugins: [pinia, router, createAppI18n()] } })
  await flushPromises()

  const text = () => view.text().replace(/\s+/g, ' ')
  const button = (label: string) =>
    view.findAll('button').find((b) => (b.attributes('aria-label') ?? b.text()) === label)!
  const press = async (label: string) => {
    await button(label).trigger('click')
    await flushPromises()
  }
  const search = async (query: string) => {
    await view.find('#artist-search').setValue(query)
    await view.find('#artist-search').trigger('keydown.enter')
    await flushPromises()
  }
  const create = async () => {
    await view.find('form').trigger('submit')
    await flushPromises()
  }
  const createdWith = () => {
    const post = sent.filter((request) => request.path === '/api/sets').at(-1)
    return post && (JSON.parse(post.body!) as { artistIds?: string[] }).artistIds
  }
  return { view, router, sent, text, button, press, search, create, createdWith }
}

describe('the artists of a new set', () => {
  it('searches by Enter without sending the form, and adds with the name of the catalog', async () => {
    const page = await open((path, method) =>
      method === 'POST' && path === '/api/artists' ? Response.json({ id: id('n'), name: 'Del catálogo' }) : undefined,
    )

    await page.search('  nue ')

    expect(page.sent.map((request) => request.path)).toContain('/api/artists?q=nue')
    expect(page.sent.map((request) => request.path)).not.toContain('/api/sets')
    expect(page.text()).toContain('1 resultado')
    expect(page.text()).toContain('Artistas de Spotify.')
    expect(page.view.get('#artist-search').element.closest('[role="group"]')!.querySelectorAll('[data-spotify-logo]')).toHaveLength(1)
    expect(page.view.find(`a[href="https://open.spotify.com/artist/${id('n')}"]`).text()).toBe('Abrir en Spotify')

    await page.press('Añadir a Nuevo')

    expect(page.text()).toContain('4 elegidos, entre 3 y 20')
    expect(page.button('Quitar a Del catálogo')).toBeDefined()
    expect(page.button('Añadido: Nuevo').attributes('aria-disabled')).toBe('true')
    await page.create()
    expect(page.createdWith()).toEqual([id('a'), id('b'), id('c'), id('n')])
  })

  it('brings in the results one after another, and only the chip just added', async () => {
    const found = [
      { id: id('n'), name: 'Nuevo' },
      { id: id('m'), name: 'Nuevo' },
    ]
    const page = await open((path, method) => {
      if (path.startsWith('/api/artists?q=')) return Response.json({ artists: found })
      return method === 'POST' && path === '/api/artists' ? Response.json(found[0]) : undefined
    })
    const chips = () => page.view.findAll('[data-chips] > li').map((chip) => chip.attributes('data-enter'))
    expect(chips()).toEqual([undefined, undefined, undefined])

    await page.search('nue')
    const rows = page.view.findAll('[data-results] li')
    expect(rows.map((row) => (row.element as HTMLElement).style.getPropertyValue('--d'))).toEqual(['0ms', '40ms'])

    await page.press('Añadir a Nuevo')

    expect(chips()).toEqual([undefined, undefined, undefined, ''])
  })

  it('waits for a pause in the typing before searching', async () => {
    const page = await open()
    vi.useFakeTimers()

    await page.view.find('#artist-search').setValue('nu')
    await vi.advanceTimersByTimeAsync(300)
    await page.view.find('#artist-search').setValue('nue')
    await vi.advanceTimersByTimeAsync(400)

    expect(page.sent.filter((r) => r.path.startsWith('/api/artists?')).map((r) => r.path)).toEqual(['/api/artists?q=nue'])
  })

  it('removes only the chosen one of two with the same name, moves the focus on and can restore', async () => {
    const page = await open()
    const restore = () => page.button('Restaurar los iniciales')
    expect(restore().attributes('aria-disabled')).toBe('true')

    await page.view.findAll('button[aria-label="Quitar a FISHER"]')[0]!.trigger('click')
    await flushPromises()

    expect(document.activeElement?.getAttribute('aria-label')).toBe('Quitar a FISHER')
    await page.create()
    expect(page.createdWith()).toBeUndefined()
    expect(page.text()).toContain('Elige al menos 3 para crear la sesión.')
    expect(document.activeElement?.id).toBe('artist-search')
    expect(page.button('Crear sesión').attributes('aria-disabled')).toBe('true')

    await page.press('Restaurar los iniciales')

    expect(page.text()).not.toContain('Elige al menos 3')
    await page.create()
    expect(page.createdWith()).toEqual([id('a'), id('b'), id('c')])
  })

  it('says why it cannot create with more than 20', async () => {
    const many = Array.from({ length: 21 }, (_, i) => ({ id: `${i}`.padStart(22, '0'), name: 'Same' }))
    const page = await open(undefined, many)

    await page.create()

    expect(page.text()).toContain('Deja 20 como máximo para crear la sesión.')
    expect(page.createdWith()).toBeUndefined()
  })

  it('keeps the changes of each profile apart', async () => {
    const page = await open()
    await page.press('Quitar a Mau P')

    await page.view.find('input[value="techno"]').setValue(true)
    await flushPromises()
    expect(page.text()).toContain('Kobosil')
    await page.view.find('input[value="house"]').setValue(true)
    await flushPromises()

    expect(page.text()).toContain('2 elegidos, entre 3 y 20')
    expect(page.sent.filter((r) => r.path === '/api/artists/reference/house')).toHaveLength(1)
  })

  it.each([
    [200, { id: id('n'), name: 'Nuevo' }, '4 elegidos, entre 3 y 20'],
    [503, { error: 'catalog_unavailable' }, 'No se ha podido comprobar a Nuevo'],
  ])('keeps for its profile an addition answered %i after changing to the other', async (status, body, expected) => {
    let release!: () => void
    const held = new Promise<void>((done) => (release = done))
    const page = await open(async (path, method) => {
      if (method !== 'POST' || path !== '/api/artists') return undefined
      await held
      return Response.json(body, { status })
    })
    const show = async (profile: string) => {
      await page.view.find(`input[value="${profile}"]`).setValue(true)
      await flushPromises()
    }
    await page.search('nue')
    await page.press('Añadir a Nuevo')

    await show('techno')
    release()
    await flushPromises()

    expect(page.text()).toContain('3 elegidos, entre 3 y 20')
    expect(page.text()).not.toContain('Nuevo')
    await show('house')
    expect(page.text()).toContain(expected)
  })

  it('does not create while an artist is still being checked', async () => {
    let release!: () => void
    const held = new Promise<void>((done) => (release = done))
    const page = await open(async (path, method) => {
      if (method !== 'POST' || path !== '/api/artists') return
      await held
      return Response.json({ id: id('n'), name: 'Nuevo' })
    })
    await page.search('nue')
    await page.press('Añadir a Nuevo')

    await page.create()

    expect(page.sent.map((request) => request.path)).not.toContain('/api/sets')
    expect(page.button('Crear sesión').attributes('aria-disabled')).toBe('true')
    expect(page.view.find('#artists-checking').text()).toContain('Comprobando un artista')
    release()
    await flushPromises()
    await page.create()
    expect(page.createdWith()).toContain(id('n'))
  })

  it('says when there is nobody by that name', async () => {
    const page = await open((path) => (path.startsWith('/api/artists?') ? Response.json({ artists: [] }) : undefined))

    await page.search('zzz')

    expect(page.text()).toContain('No hay artistas con ese nombre.')
  })

  it.each([
    [503, 'spotify_unavailable', 'La búsqueda no responde'],
    [429, 'too_many_attempts', 'Demasiadas búsquedas'],
  ])('explains a search answered %i, searches again and still creates', async (status, error, title) => {
    let fails = true
    const page = await open((path) =>
      fails && path.startsWith('/api/artists?') ? Response.json({ error }, { status }) : undefined,
    )
    await page.search('nue')
    expect(page.text()).toContain(title)
    await page.create()
    expect(page.createdWith()).toEqual([id('a'), id('b'), id('c')])
    fails = false

    await page.press('Buscar otra vez')

    expect(page.text()).toContain('1 resultado')
    expect(document.activeElement?.id).toBe('artist-search')
  })

  it('asks to sign in again when the permission ended, without signing out', async () => {
    const page = await open((path) => {
      if (path.startsWith('/api/artists?')) {
        return Response.json({ error: 'spotify_permission_ended' }, { status: 403 })
      }
      if (path === '/api/auth/login') return Response.json({ error: 'no' }, { status: 500 })
    })

    await page.search('nue')

    expect(page.text()).toContain('Spotify ha retirado el permiso')
    expect(page.router.currentRoute.value.path).toBe('/crear')
    expect(page.view.findAll('[data-accept-terms] a[target="_blank"]').map((a) => a.attributes('href'))).toEqual(['/condiciones', '/privacidad'])
    await page.press('Entrar con Spotify')
    expect(page.sent.map((r) => r.path)).toContain('/api/auth/login')
    await page.create()
    expect(page.createdWith()).toHaveLength(3)
  })

  it.each([
    [422, 'artist_without_tracks', 'No se puede añadir a Nuevo'],
    [503, 'catalog_unavailable', 'No se ha podido comprobar a Nuevo'],
    [429, 'too_many_attempts', 'No se ha añadido a Nuevo'],
  ])('explains an artist refused with %i and does not add them', async (status, error, title) => {
    const page = await open((path, method) =>
      method === 'POST' && path === '/api/artists' ? Response.json({ error }, { status }) : undefined,
    )
    await page.search('nue')

    await page.press('Añadir a Nuevo')

    expect(page.text()).toContain(title)
    expect(page.text()).toContain('3 elegidos, entre 3 y 20')
  })

  it('creates with the saved list when it cannot be read, and reads it again', async () => {
    let fails = true
    const page = await open((path) =>
      fails && path.startsWith('/api/artists/reference/') ? new Response(null, { status: 500 }) : undefined,
    )
    expect(page.text()).toContain('No se han podido cargar tus artistas')
    await page.create()
    expect(page.sent.at(-1)!.path).toBe('/api/sets')
    expect(page.createdWith()).toBeUndefined()
    fails = false

    await page.press('Volver a cargar')

    expect(page.text()).toContain('3 elegidos, entre 3 y 20')
  })

  it('is in English too', async () => {
    localStorage.setItem('setcraft.locale', 'en')

    const page = await open()

    expect(page.text()).toContain('Reference artists')
    expect(page.text()).toContain('3 chosen, between 3 and 20')
    expect(page.button('Remove Mau P')).toBeDefined()
  })
})

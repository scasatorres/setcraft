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
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-25T12:00:00Z'))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  document.body.innerHTML = ''
})

type Answer = (path: string, method: string, body?: string) => Response | Promise<Response>

const artistIds = ['a', 'b', 'c'].map((letter) => letter.repeat(22))
const references = { artists: artistIds.map((id) => ({ id, name: 'Same name' })), initial: [] }

/** Only the network and the clock are replaced; the signed-in user is one more answer of it. */
async function open(path: string, answer: Answer) {
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) =>
    url === '/api/me'
      ? Response.json({ role: 'member' })
      : url.startsWith('/api/artists/reference/')
        ? Response.json(references)
        : answer(url, init.method ?? 'GET', init.body as string),
  )
  const pinia = createPinia()
  // The guard of the router reads the session before the app is mounted.
  setActivePinia(pinia)
  const router = createAppRouter(createMemoryHistory())
  await router.push(path)
  const view = mount(App, { attachTo: document.body, global: { plugins: [pinia, router, createAppI18n()] } })
  await flushPromises()
  return { view, router }
}

const id = '00000000-0000-4000-8000-000000000001'
const summary = { id, name: 'House, 25 dic', profile: 'house', duration: 60, bpm: 126, createdAt: '2026-12-25T10:00:00.000Z' }
const track = (position: number, over: object = {}) => ({
  type: 'track',
  position,
  title: 'Same title',
  artists: ['One', 'Two'],
  bpm: 126,
  camelot: '8A',
  url: `https://open.spotify.com/track/t${position}`,
  transition: null,
  ...over,
})
const detail = {
  ...summary,
  missingArtists: ['FISHER'],
  phases: [
    {
      key: 'warm',
      minutes: 12,
      bpmFrom: 121,
      bpmTo: 123,
      entries: [
        track(0),
        track(1, { bpm: 131, transition: { percent: 4, from: '8A', to: '10A', warnings: ['bpm', 'key'] } }),
      ],
    },
    {
      key: 'rise',
      minutes: 12,
      bpmFrom: 123,
      bpmTo: 126,
      entries: [
        track(2, { bpm: null, camelot: null, transition: { percent: null, from: '10A', to: null, warnings: [] } }),
        { type: 'gap', position: 3, reason: 'used', bpmFrom: 124, bpmTo: 128 },
      ],
    },
  ],
}

describe('creating a set', () => {
  const submit = async (view: Awaited<ReturnType<typeof open>>['view']) => {
    await view.find('form').trigger('submit')
    await flushPromises()
  }

  it('sends the settings, names it after today and opens it', async () => {
    let sent: unknown
    const { view, router } = await open('/crear', (path, method, body) => {
      if (method !== 'POST') return Response.json(detail)
      sent = JSON.parse(body!)
      return Response.json({ id }, { status: 201 })
    })
    await view.find('input[value="techno"]').setValue(true)
    await view.find('#duration').setValue(' 90 min ')
    await view.find('button[aria-label="Subir BPM"]').trigger('click')

    await submit(view)

    expect(sent).toEqual({ profile: 'techno', duration: 90, bpm: 133, name: 'Techno, 25 dic', artistIds })
    expect(router.currentRoute.value.path).toBe(`/sesiones/${id}`)
    expect(document.activeElement?.tagName).toBe('H1')
    expect(document.activeElement?.textContent).toBe('House, 25 dic')
  })

  it('ignores settings of the address that are not valid', async () => {
    const { view } = await open('/crear?profile=pop&duration=9000&bpm=abc&bpm=1', vi.fn())

    expect((view.find('input[value="house"]').element as HTMLInputElement).checked).toBe(true)
    expect((view.find('#duration').element as HTMLInputElement).value).toBe('60')
    expect((view.find('#bpm').element as HTMLInputElement).value).toBe('126')
  })

  it.each(['5', '241', '60,5', 'una hora', ''])('does not send a length of "%s"', async (text) => {
    const answer = vi.fn()
    const { view } = await open('/crear', answer)
    await view.find('#duration').setValue(text)

    await submit(view)

    expect(answer).not.toHaveBeenCalled()
    expect(view.text()).toContain('Entre 20 y 240 minutos.')
    expect(document.activeElement?.id).toBe('duration')
  })

  it.each([
    [429, 'too_many_sets', 'Has llegado al límite de hoy'],
    [503, 'catalog_unavailable', 'El catálogo de canciones no responde'],
    [500, 'internal_error', 'Algo ha fallado'],
  ])('explains a %i and keeps the settings', async (status, error, text) => {
    const { view, router } = await open('/crear', () => Response.json({ error }, { status }))
    await view.find('#duration').setValue('45')

    await submit(view)

    expect(view.text()).toContain(text)
    expect(document.activeElement?.textContent).toContain(text)
    expect((view.find('#duration').element as HTMLInputElement).value).toBe('45')
    expect(router.currentRoute.value.path).toBe('/crear')
  })

  it('warns that it may exist when no answer comes', async () => {
    const { view } = await open('/crear', () => {
      throw new TypeError('network')
    })

    await submit(view)

    expect(view.text()).toContain('No sabemos si se ha creado')
  })
})

describe('a set', () => {
  it('shows its tracks, warnings, gaps and what is missing, in both languages', async () => {
    const { view } = await open(`/sesiones/${id}`, () => Response.json(detail))
    const text = () => view.text().replace(/\s+/g, ' ')

    expect(document.title).toBe('House, 25 dic | setcraft')
    expect(text()).toContain('House, 60 min, 126 BPM. 3 canciones y 1 hueco.')
    expect(text()).toContain('! 1 transición con aviso. 1 canción sin datos.')
    expect(text()).toContain('Salto forzado. Chocan las tonalidades: +4,0 % de BPM (ideal hasta 3 %), de 8A a 10A')
    expect(text()).toContain('Transición sin comprobar: faltan datos')
    expect(text()).toContain('Sin datos de BPM ni tonalidad')
    expect(text()).toContain('ya están en esta sesión o en otras tuyas')
    expect(text()).toContain('se hizo sin canciones de: FISHER')
    expect(view.findAll('a').filter((a) => a.text() === 'Abrir en Spotify').map((a) => a.attributes('href'))).toEqual([
      'https://open.spotify.com/track/t0',
      'https://open.spotify.com/track/t1',
      'https://open.spotify.com/track/t2',
    ])

    view.vm.$i18n.locale = 'en'
    await flushPromises()

    expect(text()).toContain('3 tracks and 1 gap.')
    expect(text()).toContain('+4.0% BPM (ideal up to 3%), from 8A to 10A')
  })

  it('takes the settings of the set to change them from a gap', async () => {
    const { view, router } = await open(`/sesiones/${id}`, () =>
      Response.json({ ...detail, profile: 'techno', duration: 90, bpm: 138 }),
    )

    await view.findAll('a').find((a) => a.text() === 'Cambiar ajustes')!.trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.path).toBe('/crear')
    expect((view.find('input[value="techno"]').element as HTMLInputElement).checked).toBe(true)
    expect((view.find('#duration').element as HTMLInputElement).value).toBe('90')
    expect((view.find('#bpm').element as HTMLInputElement).value).toBe('138')
  })

  it('says when it is not there', async () => {
    const { view } = await open(`/sesiones/${id}`, () => Response.json({ error: 'not_found' }, { status: 404 }))

    expect(view.text()).toContain('No encontramos esta sesión')
  })

  it('can be asked for again after a failure', async () => {
    let fails = true
    const { view } = await open(`/sesiones/${id}`, () =>
      fails ? new Response(null, { status: 500 }) : Response.json(detail),
    )
    expect(view.text()).toContain('No se ha podido cargar la sesión')
    fails = false

    await view.findAll('button').find((b) => b.text() === 'Volver a cargar')!.trigger('click')
    await flushPromises()

    expect(document.activeElement?.textContent).toBe('House, 25 dic')
  })
})

describe('the list of sets', () => {
  it('shows each one, also with the same name', async () => {
    const sets = [summary, { ...summary, id: '00000000-0000-4000-8000-000000000002' }].map((set) => ({
      ...set,
      phases: [{ key: 'warm', minutes: 60 }],
    }))
    const { view } = await open('/', () => Response.json({ sets }))

    expect(view.findAll('h2').map((h) => h.text())).toEqual(['House, 25 dic', 'House, 25 dic'])
    expect(view.findAll('a[href^="/sesiones/"]').map((a) => a.attributes('href'))).toEqual(sets.map((s) => `/sesiones/${s.id}`))
  })

  it('offers the first one when there are none', async () => {
    const { view } = await open('/', () => Response.json({ sets: [] }))

    expect(view.text()).toContain('Todavía no tienes sesiones')
    expect(view.find('a[href="/crear"]').text()).toBe('Crear tu primera sesión')
  })

  it('does not call a failed read an empty list, and can read again', async () => {
    let fails = true
    const { view } = await open('/', () => (fails ? new Response(null, { status: 500 }) : Response.json({ sets: [] })))
    expect(view.text()).toContain('No se han podido cargar tus sesiones')
    expect(view.text()).not.toContain('Todavía no tienes sesiones')
    fails = false

    await view.findAll('button').find((b) => b.text() === 'Volver a cargar')!.trigger('click')
    await flushPromises()

    expect(view.text()).toContain('Todavía no tienes sesiones')
    expect(document.activeElement?.tagName).toBe('H1')
  })
})

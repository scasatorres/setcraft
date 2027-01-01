// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import Sortable, { type SortableEvent } from 'sortablejs'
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
const entryId = (position: number) => `10000000-0000-4000-8000-${String(position).padStart(12, '0')}`
const track = (position: number, over: object = {}) => ({
  type: 'track',
  id: entryId(position),
  pinned: false,
  position,
  title: 'Same title',
  artists: ['One', 'Two'],
  bpm: 126,
  camelot: '8A',
  energy: 0.5,
  url: `https://open.spotify.com/track/t${position}`,
  transition: null,
  ...over,
})
const detail = {
  ...summary,
  revision: 0,
  askedDuration: 60,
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
        { type: 'gap', id: entryId(3), position: 3, reason: 'used', bpmFrom: 124, bpmTo: 128 },
      ],
    },
  ],
}

/** What the notification says, if there is one. */
const toast = () => document.querySelector('[data-toast]')?.textContent?.replace(/\s+/g, ' ').trim()

const submit = async (view: Awaited<ReturnType<typeof open>>['view']) => {
  await view.find('form').trigger('submit')
  await flushPromises()
}

describe('creating a set', () => {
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

    expect(toast()).toContain(text)
    expect(document.querySelector('[data-toast]')!.getAttribute('role')).toBe(status === 429 ? null : 'alert')
    expect((view.find('#duration').element as HTMLInputElement).value).toBe('45')
    expect(router.currentRoute.value.path).toBe('/crear')
  })

  it('says the daily limit again to whoever presses again, without asking', async () => {
    const answer = vi.fn(() => Response.json({ error: 'too_many_sets' }, { status: 429 }))
    const { view } = await open('/crear', answer)
    await submit(view)
    const card = document.querySelector('[data-toast]')!
    card.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientY: 60 }))
    card.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientY: 0 }))
    await flushPromises()
    expect(toast()).toBeUndefined()

    await submit(view)

    expect(toast()).toContain('Has llegado al límite de hoy')
    expect(answer).toHaveBeenCalledTimes(1)
  })

  it('warns that it may exist when no answer comes', async () => {
    const { view } = await open('/crear', () => {
      throw new TypeError('network')
    })

    await submit(view)

    expect(view.text()).toContain('No sabemos si se ha creado')
    // It stays in the page, with the way to look, and is no notification.
    expect(toast()).toBeUndefined()
    expect(document.activeElement?.textContent).toContain('No sabemos si se ha creado')
    expect(document.activeElement?.querySelector('a')?.getAttribute('href')).toBe('/')
  })
})

describe('tuning a set', () => {
  type View = Awaited<ReturnType<typeof open>>['view']
  const sent: unknown[] = []
  async function form(path = '/crear') {
    sent.length = 0
    return open(path, (url, method, body) => {
      if (method !== 'POST') return Response.json({ error: 'not_found' }, { status: 404 })
      sent.push(JSON.parse(body!))
      return Response.json({ error: 'catalog_unavailable' }, { status: 503 })
    })
  }
  const click = async (view: View, label: string) => {
    await view.findAll('button').find((b) => (b.attributes('aria-label') ?? b.text()) === label)!.trigger('click')
    await flushPromises()
  }
  const shares = (view: View) => view.findAll('input[id^="share-"]').map((s) => (s.element as HTMLInputElement).value)
  const value = (view: View, selector: string) => (view.get(selector).element as HTMLInputElement).value

  it('spreads the time of a removed phase, and brings it back, moving the focus', async () => {
    const { view } = await form()

    await click(view, 'Quitar la fase Reconocibles')

    expect(shares(view)).toEqual(['25', '25', '38', '12'])
    expect(view.text()).toContain('Has quitado Reconocibles. Su tiempo se reparte entre las demás.')
    expect(document.activeElement?.textContent?.trim()).toBe('Recuperar Reconocibles')

    await click(view, 'Recuperar Reconocibles')

    expect(shares(view)).toHaveLength(5)
    expect(document.activeElement).toBe(view.get('[data-tape="known"]').element)
  })

  it('does not remove the last phase', async () => {
    const { view } = await form('/crear?profile=techno')
    for (const name of ['Calentamiento', 'Subida', 'Cierre']) await click(view, `Quitar la fase ${name}`)

    await click(view, 'Quitar la fase Pico')

    expect(view.findAll('[data-phase]')).toHaveLength(1)
    expect(view.text()).toContain('La última fase no se puede quitar.')
  })

  it('sends every setting and keeps it when it fails', async () => {
    const { view } = await form()
    await view.get('#per-track').setValue('3,5 min')
    await view.get('#popularity').setValue('70')
    await click(view, 'Quitar la fase Reconocibles')
    await view.get('#bpm-warm').setValue('120-122 BPM')
    await view.get('#popularity-peak').setValue('30')
    await view.get('button[role="switch"]').trigger('click')

    await submit(view)

    expect(sent[0]).toMatchObject({
      trackMinutes: 3.5,
      popularity: 70,
      allowRepeated: true,
      phases: [
        { key: 'warm', bpm: { from: 120, to: 122 } },
        { key: 'rise' },
        { key: 'peak', popularity: 30 },
        { key: 'close' },
      ],
    })
    expect(value(view, '#per-track')).toBe('3,5 min')
    expect(value(view, '#bpm-warm')).toBe('120-122 BPM')
  })

  it('explains a wrong value next to it, opens it and takes the focus there', async () => {
    const { view } = await form()
    await view.get('#bpm-rise').setValue('fast')

    await submit(view)

    expect(sent).toEqual([])
    expect(view.get('#bpm-rise-error').text()).toBe('Escríbelo como «121 a 123», entre 70 y 190.')
    expect(view.get('[data-tape="rise"]').attributes('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(view.get('#bpm-rise').element)
  })

  it('asks for shares that add up to 100, and sends them all', async () => {
    const { view } = await form()
    await view.get('#share-peak').setValue('40 %')

    await submit(view)

    expect(sent).toEqual([])
    expect(view.get('#shares-error').text()).toBe('Las partes suman 110 %. Deben sumar 100 %.')
    expect(document.activeElement).toBe(view.get('#share-warm').element)

    await view.get('#share-warm').setValue('10')
    await submit(view)

    expect((sent[0] as { phases: { share: number }[] }).phases.map((p) => p.share)).toEqual([10, 20, 20, 40, 10])
  })

  it('refuses minutes per song that leave a phase without one', async () => {
    const { view } = await form()
    await view.get('#duration').setValue('20')
    await view.get('#per-track').setValue('10')

    await submit(view)

    expect(sent).toEqual([])
    expect(view.get('#per-track-error').text()).toContain('cada una de las 5 fases')
    expect(document.activeElement).toBe(view.get('#per-track').element)
  })

  it('starts from the settings handed over, ignoring what cannot be read', async () => {
    const settings = { trackMinutes: 5, popularity: 80, phases: [{ key: 'peak', popularity: 10 }], allowRepeated: true }
    const { view } = await form(`/crear?settings=${encodeURIComponent(JSON.stringify(settings))}`)

    await submit(view)

    expect(sent[0]).toMatchObject(settings)
    view.unmount()
    const broken = await form('/crear?settings=%7Bnope')
    expect(broken.view.findAll('[data-phase]')).toHaveLength(5)
  })
})

describe('a set', () => {
  it('shows its tracks, warnings, gaps and what is missing, in both languages', async () => {
    const { view } = await open(`/sesiones/${id}`, () => Response.json(detail))
    const text = () => view.text().replace(/\s+/g, ' ')

    expect(document.title).toBe('House, 25 dic | setcraft')
    expect(text()).toContain('House, 60 min, 126 BPM. 3 canciones y 1 hueco.')
    expect(view.get('[role="tab"][data-tab="review"]').attributes('aria-label')).toBe('Revisar: 3 cosas por revisar')
    expect(text()).toContain('Salto forzado. Chocan las tonalidades: +4,0 % de BPM (ideal hasta 3 %), de 8A a 10A')
    expect(text()).toContain('Transición sin comprobar: faltan datos')
    expect(text()).toContain('Sin datos de BPM ni tonalidad')
    expect(text()).toContain('ya están en esta sesión o en otras tuyas')
    expect(text()).toContain('se hizo sin canciones de: FISHER')
    // Each track links to Spotify from its detail.
    const links: (string | undefined)[] = []
    for (const row of view.findAll('li[data-entry] [data-action="open"]')) {
      await row.trigger('click')
      await flushPromises()
      links.push(view.findAll('article a').find((a) => a.text() === 'Abrir en Spotify')!.attributes('href'))
    }
    expect(links).toEqual([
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
      Response.json({ ...detail, profile: 'techno', duration: 86, askedDuration: 90, bpm: 138 }),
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

const button = (view: Awaited<ReturnType<typeof open>>['view'], text: string) =>
  view.findAll('button').find((b) => b.text() === text)!
/** The open one, with its buttons. */
const dialog = (view: Awaited<ReturnType<typeof open>>['view']) => view.find('dialog[open]')
const choose = async (view: Awaited<ReturnType<typeof open>>['view'], text: string) => {
  await dialog(view).findAll('button').find((b) => b.text() === text)!.trigger('click')
  await flushPromises()
}
const noContent = () => new Response(null, { status: 204 })

describe('the curve on the page of a set', () => {
  it('describes what it draws, in both languages', async () => {
    const { view } = await open(`/sesiones/${id}`, () => Response.json(detail))
    const label = () => view.find('svg[role="img"]').attributes('aria-label')

    expect(label()).toBe(
      'Curva de la sesión. La energía va de 5 a 5 sobre 10. Media por fase: Calentamiento 5, Subida 5. ' +
        'El BPM va de 126 a 131. 1 transición con aviso. 1 hueco. 1 canción sin BPM.',
    )

    view.vm.$i18n.locale = 'en'
    await flushPromises()

    expect(label()).toContain('Curve of the set. Energy goes from 5 to 5 out of 10.')
    expect(label()).toContain('BPM goes from 126 to 131. 1 transition with a warning. 1 gap. 1 track without BPM.')
  })
})

describe('renaming a set', () => {
  async function ask(answer: Answer) {
    const opened = await open(`/sesiones/${id}`, (path, method, body) =>
      method === 'GET' ? Response.json(detail) : answer(path, method, body),
    )
    await button(opened.view, 'Cambiar nombre').trigger('click')
    return opened
  }
  const save = async (view: Awaited<ReturnType<typeof open>>['view'], name: string) => {
    await view.find('#set-name').setValue(name)
    await view.find('dialog[open] form').trigger('submit')
    await flushPromises()
  }

  it('saves the name without the spaces around and shows it', async () => {
    const sent: unknown[] = []
    const { view } = await ask((path, method, body) => {
      sent.push([path, method, JSON.parse(body!)])
      return noContent()
    })
    expect((view.find('#set-name').element as HTMLInputElement).value).toBe('House, 25 dic')

    await save(view, `  ${'x'.repeat(60)}  `)

    expect(sent).toEqual([[`/api/sets/${id}`, 'PATCH', { name: 'x'.repeat(60) }]])
    expect(view.find('h1').text()).toBe('x'.repeat(60))
    expect(document.title).toBe(`${'x'.repeat(60)} | setcraft`)
    expect(dialog(view).exists()).toBe(false)
  })

  it.each(['   ', 'x'.repeat(61)])('does not send "%s"', async (name) => {
    const answer = vi.fn()
    const { view } = await ask(answer)

    await save(view, name)

    expect(answer).not.toHaveBeenCalled()
    expect(view.text()).toContain('Escribe entre 1 y 60 caracteres.')
    expect(document.activeElement?.id).toBe('set-name')
  })

  it('keeps the old name and what was written when it fails', async () => {
    const { view } = await ask(() => new Response(null, { status: 500 }))

    await save(view, 'Other')

    expect(dialog(view).text()).toContain('No se ha confirmado el cambio')
    expect(view.find('h1').text()).toBe('House, 25 dic')
    expect((view.find('#set-name').element as HTMLInputElement).value).toBe('Other')
  })

  it('does not send again nor close while it waits', async () => {
    let respond!: (response: Response) => void
    const answer = vi.fn(() => new Promise<Response>((resolve) => (respond = resolve)))
    const { view } = await ask(answer)

    await save(view, 'Other')
    await view.find('dialog[open] form').trigger('submit')
    await choose(view, 'Cancelar')

    expect(answer).toHaveBeenCalledTimes(1)
    expect(dialog(view).exists()).toBe(true)
    respond(noContent())
    await flushPromises()
    expect(dialog(view).exists()).toBe(false)
  })

  it('says when the set is not there', async () => {
    const { view } = await ask(() => Response.json({ error: 'not_found' }, { status: 404 }))

    await save(view, 'Other')

    expect(view.text()).toContain('No encontramos esta sesión')
  })
})

describe('deleting a set', () => {
  const other = { ...summary, id: '00000000-0000-4000-8000-000000000002', phases: [] }

  async function ask(answer: Answer) {
    const calls: string[] = []
    const opened = await open(`/sesiones/${id}`, (path, method) => {
      if (method !== 'GET') {
        calls.push(`${method} ${path}`)
        return answer(path, method)
      }
      return Response.json(path === '/api/sets' ? { sets: [other] } : detail)
    })
    await button(opened.view, 'Borrar sesión').trigger('click')
    return { ...opened, calls }
  }

  it('asks first, and cancelling changes nothing', async () => {
    const { view, router, calls } = await ask(vi.fn())
    expect(dialog(view).text()).toContain('¿Borrar «House, 25 dic»?')

    await choose(view, 'Cancelar')

    expect(calls).toEqual([])
    expect(dialog(view).exists()).toBe(false)
    expect(router.currentRoute.value.path).toBe(`/sesiones/${id}`)
  })

  it.each([204, 404])('goes to the list, on its title, after a %i', async (status) => {
    const { view, router, calls } = await ask(() => new Response(null, { status }))

    await choose(view, 'Borrar sesión')

    expect(calls).toEqual([`DELETE /api/sets/${id}`])
    expect(router.currentRoute.value.path).toBe('/')
    expect(document.activeElement?.textContent).toBe('Mis sesiones')
  })

  it('stays and says so when it fails', async () => {
    const { view, router } = await ask(() => {
      throw new TypeError('network')
    })

    await choose(view, 'Borrar sesión')

    expect(dialog(view).text()).toContain('No se ha confirmado el borrado')
    expect(router.currentRoute.value.path).toBe(`/sesiones/${id}`)
  })

  it('does not move whoever left before the answer', async () => {
    let respond!: (response: Response) => void
    const { view, router } = await ask(() => new Promise<Response>((resolve) => (respond = resolve)))
    await choose(view, 'Borrar sesión')
    await router.push('/cuenta')

    respond(noContent())
    await flushPromises()

    expect(router.currentRoute.value.path).toBe('/cuenta')
  })
})

describe('duplicating a set', () => {
  const copyId = '00000000-0000-4000-8000-000000000003'
  const copy = { ...detail, id: copyId, name: 'House, 25 dic (2)' }

  async function ask(answer: () => Response | Promise<Response>) {
    const calls: string[] = []
    const opened = await open(`/sesiones/${id}`, (path, method) => {
      if (method !== 'GET') {
        calls.push(`${method} ${path}`)
        return answer()
      }
      return Response.json(path === `/api/sets/${copyId}` ? copy : detail)
    })
    // Its name goes with its help line.
    const entry = () => opened.view.get('[data-set-action="duplicate"]')
    const press = async () => {
      await entry().trigger('click')
      await flushPromises()
    }
    return { ...opened, calls, press, entry }
  }

  it('says in the menu what it does', async () => {
    const { entry } = await ask(vi.fn())

    expect(entry().text()).toContain('Duplicar')
    expect(entry().text()).toContain('Crea una copia para editar aparte')
  })

  it('opens the copy, on its name', async () => {
    const { router, calls, press } = await ask(() => Response.json({ id: copyId }, { status: 201 }))

    await press()

    expect(calls).toEqual([`POST /api/sets/${id}/duplicate`])
    expect(router.currentRoute.value.path).toBe(`/sesiones/${copyId}`)
    expect(document.querySelector('h1')!.textContent?.trim()).toBe('House, 25 dic (2)')
    expect(document.activeElement).toBe(document.querySelector('h1'))
    expect(toast()).toContain('Copia creada. Estás en ella.')
  })

  it.each([
    [() => Response.json({ error: 'too_many_copies' }, { status: 429 }), 'Demasiadas copias seguidas'],
    [() => new Response('no', { status: 429 }), 'No se ha podido duplicar'],
    [() => Promise.reject(new TypeError('network')), 'No se ha confirmado la copia'],
  ])('stays and says why when it is not done', async (answer, said) => {
    const { router, press } = await ask(answer)

    await press()

    expect(router.currentRoute.value.path).toBe(`/sesiones/${id}`)
    expect(toast()).toContain(said)
  })

  it('says a set that is gone is not there', async () => {
    const { view, press } = await ask(() => new Response('{"error":"not_found"}', { status: 404 }))

    await press()

    expect(view.text()).not.toContain('Same title')
  })

  it('lets nothing of the original change while it is copied', async () => {
    const { view, calls, press } = await ask(() => new Promise<Response>(() => {}))

    await press()

    for (const action of ['must-have', 'rename', 'regenerate']) {
      expect(view.get(`[data-set-action="${action}"]`).attributes('aria-disabled'), action).toBe('true')
    }
    expect(calls).toHaveLength(1)
  })

  it('reads the list again for whoever is back on it when the copy is made', async () => {
    let respond!: (response: Response) => void
    const made = [summary, { ...summary, id: copyId, name: copy.name }].map((set) => ({ ...set, phases: [{ key: 'warm', minutes: 60 }] }))
    let done = false
    const { view, router } = await open(`/sesiones/${id}`, (path, method) => {
      if (method !== 'GET') return new Promise<Response>((resolve) => (respond = resolve))
      return Response.json(path === '/api/sets' ? { sets: made.slice(0, done ? 2 : 1) } : detail)
    })
    await view.get('[data-set-action="duplicate"]').trigger('click')
    await router.push('/')
    await flushPromises()
    done = true

    respond(Response.json({ id: copyId }, { status: 201 }))
    await flushPromises()

    expect(view.findAll('h2').map((h) => h.text())).toContain(copy.name)
  })

  it('does not ask twice, nor move whoever left, who is led to the copy', async () => {
    let respond!: (response: Response) => void
    const { router, calls, press, entry } = await ask(() => new Promise<Response>((resolve) => (respond = resolve)))
    await press()
    await press()
    await router.push('/cuenta')
    await router.push(`/sesiones/${id}`)
    await flushPromises()
    expect(entry().attributes('aria-disabled')).toBe('true')
    await router.push('/cuenta')

    respond(Response.json({ id: copyId }, { status: 201 }))
    await flushPromises()

    expect(calls).toHaveLength(1)
    expect(router.currentRoute.value.path).toBe('/cuenta')
    expect(toast()).toContain('Copia de «House, 25 dic» creada')
    expect(toast()).toContain('Ver copia')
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

describe('editing a set', () => {
  type View = Awaited<ReturnType<typeof open>>['view']
  type Detail = typeof detail
  const titled = (position: number, title: string) => track(position, { title })
  const [warm, rise] = detail.phases
  /** Two tracks, then a track and a gap. */
  const made = {
    ...detail,
    phases: [
      { ...warm!, entries: [titled(0, 'First'), titled(1, 'Second')] },
      { ...rise!, entries: [titled(2, 'Third'), rise!.entries[1]!] },
    ],
  } as Detail
  /** As the server would answer: the given positions in each phase, one revision later. */
  const answered = (revision: number, ...phases: number[][]) => {
    const all = made.phases.flatMap((phase) => phase.entries)
    return Response.json({
      ...made,
      revision,
      phases: made.phases.map((phase, i) => ({ ...phase, entries: phases[i]!.map((position) => all[position]) })),
    })
  }

  async function edit(answer: (body: Record<string, unknown>, path: string) => Response | Promise<Response>, read = () => Response.json(made)) {
    const sent: [string, Record<string, unknown>][] = []
    const opened = await open(`/sesiones/${id}`, (path, method, body) => {
      if (method === 'GET') return read()
      sent.push([path, JSON.parse(body!)])
      return answer(JSON.parse(body!), path)
    })
    return { ...opened, sent }
  }
  const titles = (view: View) => view.findAll('ol').map((list) => list.findAll('li[data-entry] [data-title]').map((t) => t.text()))
  const control = (view: View, label: string) => view.get(`button[aria-label="${label}"]`)
  const press = async (view: View, label: string, key: string) => {
    await control(view, label).trigger('keydown', { key })
    await flushPromises()
  }
  const said = (view: View) => view.get('[data-announcement]').text()
  const focused = () => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent?.trim()
  const click = async (element: ReturnType<View['get']>) => {
    await element.trigger('click')
    await flushPromises()
  }
  const path = (position: number) => `/api/sets/${id}/entries/${entryId(position)}`
  /** Opens the detail of a track, unless it is the open one. */
  const openTrack = async (view: View, title: string) => {
    const row = control(view, `Ver la ficha de ${title}`)
    if (row.attributes('aria-expanded') !== 'true') await click(row)
  }
  const detailOf = (view: View, title: string) => view.get(`article[aria-label="Ficha de ${title}"]`)
  const pinSwitch = (view: View, title: string) => detailOf(view, title).get('button[role="switch"]')
  const pin = async (view: View, title: string) => {
    await openTrack(view, title)
    await click(pinSwitch(view, title))
  }
  const fromMenu = async (view: View, title: string, item: string) => {
    await openTrack(view, title)
    await click(control(view, `Más acciones para ${title}`))
    expect(view.get('dialog[open]').findAll('[data-spotify-logo]')).toHaveLength(1)
    await click(view.get('dialog[open]').findAll('button').find((b) => b.text() === item)!)
  }
  const remove = (view: View, title: string) => fromMenu(view, title, 'Quitar de esta sesión')
  const alternatives = async (view: View, title: string) => {
    await openTrack(view, title)
    await click(detailOf(view, title).findAll('button').find((b) => b.text() === 'Alternativas')!)
  }

  const head = (view: View, phase: number) => view.get(`[data-phase-card="${phase}"] [data-phase-head]`)
  const openHeads = (view: View) => view.findAll('[data-phase-head]').map((h) => h.attributes('aria-expanded'))
  const headText = (view: View, phase: number) => head(view, phase).text().replace(/\s+/g, ' ')
  const listShown = (view: View, phase: number) => !view.get(`ol[data-phase="${phase}"]`).classes('hidden')

  it('sends no change of the original while it is being copied: no move, no pin', async () => {
    const sent: string[] = []
    const { view } = await open(`/sesiones/${id}`, (path, method) => {
      if (method === 'GET') return Response.json(made)
      sent.push(`${method} ${path}`)
      return new Promise<Response>(() => {})
    })
    await click(view.get('[data-set-action="duplicate"]'))

    for (const key of ['Enter', 'ArrowDown', 'Enter']) await press(view, 'Mover Second', key)
    await pin(view, 'Second')

    expect(sent).toEqual([`POST /api/sets/${id}/duplicate`])
  })

  describe('its phases', () => {
    it('keeps exactly one open, and a closed one says what comes in and goes out', async () => {
      const { view } = await edit(vi.fn())

      expect(openHeads(view)).toEqual(['true', 'false'])
      expect([listShown(view, 0), listShown(view, 1)]).toEqual([true, false])
      // The range is that of the songs in the open one; a closed one does without it.
      expect(headText(view, 0)).toContain('126 a 126 BPM')
      expect(headText(view, 1)).toContain('12 min1 canción')
      expect(headText(view, 1)).not.toContain(' a 126 BPM')
      expect(headText(view, 1)).toContain('Entra 126 BPM 8A')
      expect(headText(view, 1)).toContain('Sale 126 BPM 8A')
      expect(headText(view, 1)).toContain('Energía 5')
      expect(headText(view, 1)).toContain('hueco')

      await click(head(view, 1))

      expect(openHeads(view)).toEqual(['false', 'true'])
      expect(headText(view, 0)).toContain('Entra 126 BPM 8A')
      expect(headText(view, 0)).toContain('Sale 126 BPM 8A')
      expect(headText(view, 1)).not.toContain('Entra')

      // The open one does not close.
      await click(head(view, 1))
      expect(openHeads(view)).toEqual(['false', 'true'])
    })

    it('says so when nothing tells what comes in and goes out', async () => {
      // The only track of the second phase has no BPM; the other entry is a gap.
      const { view } = await edit(vi.fn(), () => Response.json(detail))

      expect(headText(view, 1)).toContain('Entra sin datos')
      expect(headText(view, 1)).toContain('Sale sin datos')
    })

    it('counts the warnings of a phase, and says that an empty one is', async () => {
      const { view } = await edit(vi.fn(), () =>
        Response.json({ ...detail, phases: [detail.phases[0], { ...detail.phases[1]!, entries: [] }] }))

      expect(headText(view, 0)).toContain('1 aviso')
      expect(headText(view, 1)).toContain('Sin canciones. Arrastra una aquí')
    })

    it('closes the detail of a track when another phase is opened', async () => {
      const { view } = await edit(vi.fn())
      await openTrack(view, 'Second')

      await click(head(view, 1))

      expect(view.find('article').exists()).toBe(false)
    })

    it('opens the phase a track is moved into with the keyboard, and goes back on cancel', async () => {
      const { view, sent } = await edit(vi.fn())

      await press(view, 'Mover Second', 'Enter')
      await press(view, 'Mover Second', 'ArrowDown')

      expect(openHeads(view)).toEqual(['false', 'true'])
      expect(focused()).toBe('Mover Second')

      await press(view, 'Mover Second', 'Escape')

      expect(openHeads(view)).toEqual(['true', 'false'])
      expect(focused()).toBe('Mover Second')
      expect(sent).toEqual([])
    })

    it('stays on the phase a track is moved to from its menu, and back if it fails', async () => {
      let fails = true
      const { view } = await edit(() => (fails ? new Response(null, { status: 500 }) : answered(1, [0], [2, 1, 3])))

      await fromMenu(view, 'Second', 'Bajar a Subida')
      expect(openHeads(view)).toEqual(['true', 'false'])

      fails = false
      await fromMenu(view, 'Second', 'Bajar a Subida')
      expect(openHeads(view)).toEqual(['false', 'true'])
      expect(document.activeElement?.closest('[data-detail]')).not.toBeNull()
    })

    /** Drags the first track; the pointer, which happy-dom cannot place, is over that card. */
    function dragFirstOver(view: View, card: number) {
      const list = view.get('ol[data-phase="0"]').element as HTMLElement
      const item = list.querySelector<HTMLElement>(`[data-entry="${entryId(0)}"]`)!
      const sortable = Sortable.get(list)!
      sortable.option('onStart')!({ item, from: list, oldDraggableIndex: 0 } as unknown as SortableEvent)
      const over = view.get(`[data-phase-card="${card}"] h3`).element
      document.elementFromPoint = () => over
      document.dispatchEvent(new MouseEvent('dragover', { clientX: 10, clientY: 10 }))
      return (originalEvent?: object) =>
        sortable.option('onEnd')!({ item, from: list, to: list, newDraggableIndex: 0, originalEvent } as unknown as SortableEvent)
    }

    it.each([
      ['Escape or a drop outside the window', { dataTransfer: { dropEffect: 'none' } }],
      ['a touch the system takes away', { type: 'pointercancel' }],
    ])('leaves a track where it was when the drag is cancelled by %s', async (_, event) => {
      const { view, sent } = await edit(() => answered(1, [1], [0, 2, 3]))

      const drop = dragFirstOver(view, 1)
      drop(event)
      await flushPromises()

      expect(sent).toEqual([])
    })

    it('takes what is dropped on a closed phase at the end it comes in by', async () => {
      const { view, sent } = await edit(() => answered(1, [1], [0, 2, 3]))

      const drop = dragFirstOver(view, 1)
      await flushPromises()
      expect(view.get('[data-phase-card="1"]').classes()).toContain('outline-dashed')
      // The closed card has no hole: the one in the list speaks for it.
      const held = view.get<HTMLElement>(`ol[data-phase="0"] [data-entry="${entryId(0)}"]`).element
      expect(held.dataset.hole).toMatch(/^Subida, posición 1$/)
      // Safari drops nowhere unless the card takes every step of the drop.
      for (const type of ['dragenter', 'dragover', 'drop']) {
        const event = new MouseEvent(type, { clientX: 10, clientY: 10, cancelable: true })
        document.dispatchEvent(event)
        expect(event.defaultPrevented, type).toBe(true)
      }
      drop()
      await flushPromises()

      expect(sent).toEqual([[path(0), { revision: 0, move: { phase: 1, index: 0 } }]])
      expect(openHeads(view)).toEqual(['false', 'true'])
      expect(view.get('[data-phase-card="1"]').classes()).not.toContain('outline-dashed')
    })

    it('opens a closed phase held over for a moment, not before', async () => {
      const { view } = await edit(vi.fn())
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

      dragFirstOver(view, 1)
      vi.advanceTimersByTime(500)
      await flushPromises()
      expect(openHeads(view)).toEqual(['true', 'false'])

      vi.advanceTimersByTime(100)
      vi.useRealTimers()
      await flushPromises()
      expect(openHeads(view)).toEqual(['false', 'true'])
    })

    it('keeps the title of the graph while dragging over another phase', async () => {
      const { view } = await edit(vi.fn())
      const title = () => view.get('[data-graph-title]').text()
      const before = title()
      expect(before).toMatch(/^Calentamiento: /)
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

      const drop = dragFirstOver(view, 1)
      vi.advanceTimersByTime(600)
      vi.useRealTimers()
      await flushPromises()
      expect(openHeads(view)).toEqual(['false', 'true'])
      expect(title()).toBe(before)

      drop({ type: 'pointercancel' })
      await flushPromises()
      expect(title()).toMatch(/^Subida: /)
    })
  })

  it('pins and unpins, sending the revision it saw', async () => {
    const pinned = (revision: number, value: boolean) =>
      Response.json({
        ...made,
        revision,
        phases: [{ ...made.phases[0]!, entries: [titled(0, 'First'), track(1, { title: 'Second', pinned: value })] }, made.phases[1]],
      })
    const { view, sent } = await edit((body) => pinned((body.revision as number) + 1, body.pinned as boolean))

    await pin(view, 'Second')

    expect(pinSwitch(view, 'Second').attributes('aria-checked')).toBe('true')
    expect(view.text()).toContain('Fijada')

    await pin(view, 'Second')

    expect(sent).toEqual([
      [path(1), { revision: 0, pinned: true }],
      [path(1), { revision: 1, pinned: false }],
    ])
    expect(pinSwitch(view, 'Second').attributes('aria-checked')).toBe('false')
  })

  it('pins without mounting the detail or the list again, keeping the focus', async () => {
    const { view } = await edit(() =>
      Response.json({
        ...made,
        revision: 1,
        phases: [{ ...made.phases[0]!, entries: [titled(0, 'First'), track(1, { title: 'Second', pinned: true })] }, made.phases[1]],
      }),
    )
    await openTrack(view, 'Second')
    const before = [detailOf(view, 'Second').element, ...view.findAll('li[data-entry]').map((li) => li.element)]
    const toggle = pinSwitch(view, 'Second')
    ;(toggle.element as HTMLElement).focus()
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll

    await click(toggle)

    const after = [detailOf(view, 'Second').element, ...view.findAll('li[data-entry]').map((li) => li.element)]
    expect(after.map((element, i) => element === before[i])).toEqual([true, true, true, true, true])
    expect(document.activeElement).toBe(toggle.element)
    expect(scroll).not.toHaveBeenCalled()
    const help = view.get(`[id="${toggle.attributes('aria-describedby')}"]`)
    expect(help.text()).toBe('No cambia al regenerar')
  })

  it('shows what a track is and where it comes from, without ways to remove next to the close', async () => {
    const { view } = await edit(vi.fn())

    await openTrack(view, 'Second')

    const detail = detailOf(view, 'Second')
    expect(detail.text()).toContain('Calentamiento, 2 de 4')
    expect(detail.findAll('dd').map((dd) => dd.text())).toEqual(['126', '8A', '5'])
    expect(detail.get('[data-from]').text()).toBe('Desde «First»Transición sin comprobar: faltan datos')
    expect(detail.get('a').attributes('href')).toBe('https://open.spotify.com/track/t1')
    expect(detail.findAll('[data-spotify-logo]')).toHaveLength(1)
    expect(detail.findAll('button').map((b) => b.attributes('aria-label') ?? b.text())).toEqual([
      'Más acciones para Second',
      'Cerrar la canción',
      'Fijar',
      'Alternativas',
    ])
    expect(document.activeElement?.textContent).toBe('Second')
  })

  it('opens one track at a time, moves between them with the arrows and closes back to its row', async () => {
    const { view, sent } = await edit(vi.fn())
    const heading = () => view.findAll('article h2').map((h2) => h2.text())

    await openTrack(view, 'First')
    await view.get('article').trigger('keydown', { key: 'ArrowLeft' })
    expect(heading()).toEqual(['First'])
    await view.get('article').trigger('keydown', { key: 'ArrowRight' })
    await flushPromises()
    expect(heading()).toEqual(['Second'])
    expect(document.activeElement?.textContent).toBe('Second')

    // With a modifier the arrow belongs to the browser.
    for (const modifier of ['altKey', 'metaKey', 'ctrlKey', 'shiftKey']) {
      const press = new KeyboardEvent('keydown', { key: 'ArrowLeft', [modifier]: true, bubbles: true, cancelable: true })
      view.get('article').element.dispatchEvent(press)
      await flushPromises()
      expect(press.defaultPrevented, modifier).toBe(false)
      expect(heading(), modifier).toEqual(['Second'])
    }
    // The button names the track, so what else it shows describes it.
    const open = view.get('button[aria-label="Ver la ficha de First"]')
    const described = open.attributes('aria-describedby')!.split(' ').map((part) => view.get(`[id="${part}"]`).element.textContent!.trim())
    expect(described).toEqual(['1', 'One, Two', '', '126 BPM', 'Tonalidad 8A'])

    await view.get('article').trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(heading()).toEqual([])
    expect(focused()).toBe('Ver la ficha de Second')

    await openTrack(view, 'Second')
    await click(control(view, 'Cerrar la canción'))
    expect(heading()).toEqual([])
    expect(focused()).toBe('Ver la ficha de Second')
    expect(sent).toEqual([])
  })

  it('leaves Escape to a notification before closing the detail', async () => {
    const { view } = await edit(() => answered(1, [1], [2, 3]))
    await remove(view, 'First')
    await openTrack(view, 'Second')

    await view.get('article').trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(view.findAll('article')).toHaveLength(1)
  })

  it('keeps the focus on the switch when the window crosses the breakpoint', async () => {
    let wide = true
    const listeners = new Set<() => void>()
    vi.stubGlobal('matchMedia', (query: string) => ({
      get matches() {
        return query.includes('64rem') && wide
      },
      addEventListener: (_: string, listener: () => void) => query.includes('64rem') && listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    }))
    const { view } = await edit(vi.fn())
    await openTrack(view, 'Second')
    const toggle = pinSwitch(view, 'Second').element as HTMLElement
    toggle.focus()

    for (const next of [false, true]) {
      wide = next
      listeners.forEach((listener) => listener())
      await flushPromises()
      expect(!!toggle.closest('li[data-entry]'), `${next}`).toBe(!next)
      expect(document.activeElement, `${next}`).toBe(toggle)
    }
  })

  it('shows a notification inside the open dialog, and outside once it closes', async () => {
    let fail!: () => void
    const { view } = await edit(() => new Promise<Response>((resolve) => (fail = () => resolve(Response.json({}, { status: 500 })))))
    await pin(view, 'Second')
    await click(view.findAll('button').find((b) => b.text() === 'Borrar sesión')!)
    fail()
    await flushPromises()
    const dialog = document.querySelector('dialog[open]')!
    expect(dialog.textContent).toContain('No se ha confirmado el cambio')

    await click(view.get('dialog[open] button[aria-label="Cerrar"]'))
    expect(dialog.textContent).not.toContain('No se ha confirmado el cambio')
    expect(document.body.textContent).toContain('No se ha confirmado el cambio')
  })

  it('asks for alternatives from the detail', async () => {
    const { view } = await edit(() => Response.json({ candidates: [], next: null, missingArtists: [] }))
    await alternatives(view, 'Second')

    expect(view.get('dialog[open] h2').text()).toBe('Alternativas a «Second»')
  })

  it('removes a track, offers to undo it and keeps the focus on something', async () => {
    const { view, sent } = await edit((body) => (body.removed ? answered(1, [1], [2, 3]) : answered(2, [0, 1], [2, 3])))

    await remove(view, 'First')

    expect(titles(view)).toEqual([['Second'], ['Third']])
    expect(view.findAll('article')).toEqual([])
    expect(view.text()).toContain('«First» quitada')
    expect(focused()).toBe('Deshacer')

    await click(button(view, 'Deshacer'))

    expect(sent).toEqual([
      [path(0), { revision: 0, removed: true }],
      [path(0), { revision: 1, removed: false }],
    ])
    expect(titles(view)).toEqual([['First', 'Second'], ['Third']])
    expect(view.text()).not.toContain('quitada')
    expect(focused()).toBe('Ver la ficha de First')
  })

  it('removes a gap', async () => {
    const { view, sent } = await edit(() => answered(1, [0, 1], [2]))

    await click(button(view, 'Quitar hueco'))

    expect(sent).toEqual([[path(3), { revision: 0, removed: true }]])
    expect(view.text()).toContain('Hueco quitado')
    expect(view.text()).not.toContain('Hueco de unos')
  })

  it('moves from the menu into the next phase', async () => {
    const { view, sent } = await edit(() => answered(1, [0], [2, 1, 3]))

    await openTrack(view, 'Second')
    await click(control(view, 'Más acciones para Second'))
    await click(button(view, 'Bajar a Subida'))

    expect(sent).toEqual([[path(1), { revision: 0, move: { phase: 1, index: 1 } }]])
    expect(titles(view)).toEqual([['First'], ['Third', 'Second']])
    expect(toast()).toContain('Movida a Subida. Queda fijada. Second movida: posición 2 de 3 en Subida. Transiciones recalculadas.')
    // The title and the place are only said, and only once.
    expect(document.querySelector('[data-toast] .sr-only')!.textContent).toContain('Second movida')
    expect(said(view)).toBe('')
    expect(focused()).toBe('Más acciones para Second')
  })

  it('does not offer to move past the start of the set', async () => {
    const { view, sent } = await edit(() => answered(1, [0, 1], [2, 3]))

    await openTrack(view, 'First')
    await click(control(view, 'Más acciones para First'))

    expect(button(view, 'Subir una posición').attributes('aria-disabled')).toBe('true')
    await click(button(view, 'Subir una posición'))
    expect(sent).toEqual([])
  })

  it('moves with the keyboard, sending only where it is dropped', async () => {
    const { view, sent } = await edit(() => answered(1, [0, 2, 1], [3]))

    await press(view, 'Mover Third', 'Enter')
    expect(said(view)).toContain('Third cogida')
    await press(view, 'Mover Third', 'ArrowUp')

    expect(titles(view)).toEqual([['First', 'Third', 'Second'], []])
    expect(said(view)).toBe('Third: posición 2 de 3 en Calentamiento.')
    expect(focused()).toBe('Mover Third')
    expect(sent).toEqual([])

    await press(view, 'Mover Third', 'Enter')

    expect(sent).toEqual([[path(2), { revision: 0, move: { phase: 0, index: 1 } }]])
    expect(focused()).toBe('Mover Third')
    expect(toast()).toContain('Movida a Calentamiento. Queda fijada.')
    expect(toast()).toContain('Third movida: posición 2 de 3 en Calentamiento.')
  })

  describe('taking a move back', () => {
    const undoButton = () => document.querySelector<HTMLButtonElement>('[data-toast-action]')!
    const undo = async () => {
      undoButton().click()
      await flushPromises()
    }
    /** Third goes to the start of the first phase; the server marks it, and warns of one jump. */
    const movedThird = (revision: number, warned = false) =>
      Response.json({
        ...made,
        revision,
        phases: [
          {
            ...made.phases[0]!,
            entries: [
              { ...made.phases[1]!.entries[0], pinned: true },
              { ...made.phases[0]!.entries[0], ...(warned && { transition: { percent: 30, from: '8A', to: '8A', warnings: ['bpm'] } }) },
              made.phases[0]!.entries[1],
            ],
          },
          { ...made.phases[1]!, entries: [made.phases[1]!.entries[1]] },
        ],
      })
    const moveThird = async (view: View) => {
      await press(view, 'Mover Third', 'Enter')
      await press(view, 'Mover Third', 'ArrowUp')
      await press(view, 'Mover Third', 'ArrowUp')
      await press(view, 'Mover Third', 'Enter')
    }

    it.each([
      [false, 'sin fijar'],
      [true, 'fijada como estaba'],
    ])('sends the old place and the old mark (pinned: %s), and says it', async (pinned, words) => {
      const read = structuredClone(made)
      Object.assign(read.phases[1]!.entries[0]!, { pinned })
      const { view, sent } = await edit(
        (body) => ((body.revision as number) === 0 ? movedThird(1) : Response.json({ ...read, revision: 2 })),
        () => Response.json(read),
      )

      await moveThird(view)
      expect(toast()).toContain('Movida a Calentamiento. Queda fijada.')
      expect(undoButton().getAttribute('aria-label')).toBe('Deshacer')
      await undo()

      expect(sent.at(-1)).toEqual([path(2), { revision: 1, move: { phase: 1, index: 0, pinned } }])
      expect(titles(view)).toEqual([['First', 'Second'], ['Third']])
      expect(said(view)).toBe(`Movimiento deshecho. Third vuelve a Subida, posición 1, ${words}.`)
      expect(openHeads(view)).toEqual(['false', 'true'])
      expect(focused()).toBe('Mover Third')
    })

    it('counts the forced jumps when the move changes them', async () => {
      const { view } = await edit(() => movedThird(1, true))

      await moveThird(view)

      expect(toast()).toContain('1 salto forzado en la sesión.')
    })

    it('counts the other dialog by the phases as they are after the undo', async () => {
      const { view, sent } = await edit(
        (body) => ((body.revision as number) === 0 ? movedThird(1) : Response.json({ ...made, revision: (body.revision as number) + 1 })),
        () => Response.json(made),
      )

      await moveThird(view)
      await openTrack(view, 'First')
      await click(control(view, 'Más acciones para First'))
      await click(button(view, 'Mover a otra fase'))
      expect(view.get('dialog[open]').findAll('[data-spotify-logo]')).toHaveLength(1)
      await undo()
      const dialog = view.get('dialog[open]')
      await dialog.get('select').setValue('end')
      await dialog.get('form').trigger('submit')
      await flushPromises()

      // Third is back in Subida: the end of it is after both.
      expect(sent.at(-1)).toEqual([path(0), { revision: 2, move: { phase: 1, index: 2 } }])
    })

    it('offers it again when the undo is not confirmed', async () => {
      let moved = false
      const { view } = await edit(
        () => (moved ? new Response(null, { status: 500 }) : ((moved = true), movedThird(1))),
        () => (moved ? movedThird(1) : Response.json(made)),
      )

      await moveThird(view)
      await undo()

      expect(toast()).toContain('No se ha confirmado el cambio')
      expect(undoButton().getAttribute('aria-label')).toBe('Deshacer')
    })

    it('keeps it through a pin made meanwhile', async () => {
      const { view, sent } = await edit((body) => movedThird((body.revision as number) + 1))

      await moveThird(view)
      await pin(view, 'First')
      await undo()

      expect(sent.at(-1)).toEqual([path(2), { revision: 2, move: { phase: 1, index: 0, pinned: false } }])
    })
  })

  it('changes no number nor mark while a track is held', async () => {
    const warned = structuredClone(made)
    Object.assign(warned.phases[0]!.entries[1]!, { transition: { percent: 30, from: '8A', to: '8A', warnings: ['bpm'] } })
    const { view } = await edit(vi.fn(), () => Response.json(warned))
    const row = (title: string) => control(view, `Ver la ficha de ${title}`).text().replace(/\s+/g, ' ')
    const before = ['First', 'Second'].map(row)
    const heads = [0, 1].map((phase) => headText(view, phase))

    await press(view, 'Mover Second', 'Enter')
    await press(view, 'Mover Second', 'ArrowUp')

    expect(titles(view)[0]).toEqual(['Second', 'First'])
    expect(['First', 'Second'].map(row)).toEqual(before)
    expect([0, 1].map((phase) => headText(view, phase))).toEqual(heads)
  })

  it('moves to the start or the end of another phase from the menu', async () => {
    const { view, sent } = await edit(() => answered(1, [1], [2, 3, 0]))

    await openTrack(view, 'First')
    await click(control(view, 'Más acciones para First'))
    // At the end of a phase the step names the one it goes into.
    expect(button(view, 'Subir una posición').exists()).toBe(true)
    await click(button(view, 'Mover a otra fase'))
    const dialog = view.get('dialog[open]')
    expect(dialog.get('h2').text()).toBe('Mover «First»')
    expect(dialog.findAll('label').map((l) => l.text().replace(/\s+/g, ' '))).toContain('Subida1 canción')
    await dialog.get('select').setValue('end')
    await dialog.get('form').trigger('submit')
    await flushPromises()

    expect(sent).toEqual([[path(0), { revision: 0, move: { phase: 1, index: 2 } }]])
    expect(toast()).toContain('Movida a Subida. Queda fijada.')
    expect(focused()).toBe('Más acciones para First')
  })

  it('still opens after the track it last moved leaves the set', async () => {
    const without = structuredClone(made)
    without.phases[0]!.entries.shift()
    const { view } = await edit(() => Response.json({ ...without, revision: 1 }))
    const warned = vi.spyOn(console, 'warn')

    await openTrack(view, 'First')
    await click(control(view, 'Más acciones para First'))
    await click(button(view, 'Mover a otra fase'))
    await click(button(view, 'Cancelar'))
    await click(control(view, 'Más acciones para First'))
    await click(button(view, 'Quitar de esta sesión'))
    await openTrack(view, 'Second')
    await click(control(view, 'Más acciones para Second'))
    await click(button(view, 'Mover a otra fase'))

    expect(view.get('dialog[open] h2').text()).toBe('Mover «Second»')
    expect(view.find('dialog[open] form').exists()).toBe(true)
    // A render that throws is only warned of.
    expect(warned).not.toHaveBeenCalled()
  })

  it('names the phase a step from the menu goes into', async () => {
    const { view } = await edit(vi.fn())

    await openTrack(view, 'Second')
    await click(control(view, 'Más acciones para Second'))

    expect(button(view, 'Bajar a Subida').exists()).toBe(true)
  })

  it('says the position when a move stays in its phase', async () => {
    const { view } = await edit(() => answered(1, [1, 0], [2, 3]))

    await press(view, 'Mover First', 'Enter')
    await press(view, 'Mover First', 'ArrowDown')
    await press(view, 'Mover First', 'Enter')

    expect(toast()).toContain('Movida a la posición 2. Queda fijada.')
  })

  it('cancels a keyboard move with Escape, and when the focus leaves', async () => {
    const { view, sent } = await edit(vi.fn())

    await press(view, 'Mover First', ' ')
    await press(view, 'Mover First', 'ArrowDown')
    await press(view, 'Mover First', 'Escape')

    expect(titles(view)).toEqual([['First', 'Second'], ['Third']])
    expect(said(view)).toBe('Movimiento cancelado.')
    expect(focused()).toBe('Mover First')

    await press(view, 'Mover First', 'Enter')
    await press(view, 'Mover First', 'ArrowDown')
    await control(view, 'Mover First').trigger('blur')

    expect(titles(view)).toEqual([['First', 'Second'], ['Third']])
    expect(sent).toEqual([])
  })

  it('moves what is dragged, and leaves the page as the data says', async () => {
    const { view, sent } = await edit(() => answered(1, [1], [2, 0, 3]))
    const [from, to] = view.findAll('ol').map((list) => list.element as HTMLElement)
    const sortable = Sortable.get(from!)!
    const item = from!.querySelector<HTMLElement>(`[data-entry="${entryId(0)}"]`)!

    // What the library does on a drop, which happy-dom cannot drag.
    sortable.option('onStart')!({ item, from, oldDraggableIndex: 0 } as unknown as SortableEvent)
    to!.insertBefore(item, to!.children[1]!)
    // The hole says where it would land.
    expect(item.dataset.hole).toBe('Calentamiento, posición 1')
    sortable.option('onChange')!({ item, from, to, newDraggableIndex: 1 } as unknown as SortableEvent)
    expect(item.dataset.hole).toMatch(/, posición 2$/)
    sortable.option('onEnd')!({ item, from, to, newDraggableIndex: 1 } as unknown as SortableEvent)
    await flushPromises()

    expect(sent).toEqual([[path(0), { revision: 0, move: { phase: 1, index: 1 } }]])
    expect(titles(view)).toEqual([['Second'], ['Third', 'First']])
  })

  it('reads the set again and says so when it had changed', async () => {
    let reads = 0
    const { view } = await edit(
      () => Response.json({ error: 'stale_revision' }, { status: 409 }),
      () => (reads++ ? answered(5, [1], [2, 3]) : Response.json(made)),
    )

    await pin(view, 'Second')

    expect(reads).toBe(2)
    expect(titles(view)).toEqual([['Second'], ['Third']])
    expect(view.text()).toContain('La sesión había cambiado')
    expect(document.activeElement?.textContent).toContain('La sesión había cambiado')
  })

  it.each([
    [409, 'ni se ha podido volver a cargar'],
    [500, 'No se ha confirmado el cambio'],
  ])('keeps what it had when a %i cannot be followed by a read', async (status, message) => {
    let reads = 0
    const { view } = await edit(
      () => new Response(null, { status }),
      () => (reads++ ? new Response(null, { status: 500 }) : Response.json(made)),
    )

    await remove(view, 'First')

    expect(titles(view)).toEqual([['First', 'Second'], ['Third']])
    expect(view.text()).toContain(message)
    expect(view.text()).not.toContain('quitada')
  })

  it.each([409, 500])('still offers to undo after a change that answers %i', async (status) => {
    let fails = false
    let gone = false
    const { view, sent } = await edit(
      (body) => {
        if (fails) return new Response(null, { status })
        gone = !!body.removed
        return gone ? answered(1, [1], [2, 3]) : answered(2, [0, 1], [2, 3])
      },
      () => (gone ? answered(1, [1], [2, 3]) : Response.json(made)),
    )
    await remove(view, 'First')
    fails = true

    await pin(view, 'Second')
    await click(button(view, 'Deshacer'))

    expect(button(view, 'Deshacer')).toBeDefined()
    fails = false
    await click(button(view, 'Deshacer'))
    expect(sent.at(-1)).toEqual([path(0), { revision: 1, removed: false }])
    expect(titles(view)).toEqual([['First', 'Second'], ['Third']])
    expect(button(view, 'Deshacer')).toBeUndefined()
  })

  it('takes the offer to undo away when the set read again has it back', async () => {
    let gone = false
    const { view } = await edit(
      (body) => {
        if (!body.removed) return Response.json({ error: 'stale_revision' }, { status: 409 })
        gone = true
        return answered(1, [1], [2, 3])
      },
      () => (gone ? answered(3, [0, 1], [2, 3]) : Response.json(made)),
    )
    await remove(view, 'First')

    await click(button(view, 'Deshacer'))

    expect(titles(view)).toEqual([['First', 'Second'], ['Third']])
    expect(button(view, 'Deshacer')).toBeUndefined()
    expect(view.text()).not.toContain('quitada')
  })

  it('sends nothing else while an edit waits', async () => {
    let respond!: (response: Response) => void
    const { view, sent } = await edit(() => new Promise<Response>((resolve) => (respond = resolve)))

    await pin(view, 'First')
    await pin(view, 'First')
    await click(control(view, 'Más acciones para First'))
    expect(view.find('dialog[open]').exists()).toBe(false)
    await pin(view, 'Second')
    await press(view, 'Mover First', 'Enter')

    expect(sent).toHaveLength(1)
    respond(answered(1, [0, 1], [2, 3]))
    await flushPromises()
    await pin(view, 'Second')
    expect(sent[1]![1]).toEqual({ revision: 1, pinned: true })
  })

  const candidate = (letter: string, over: object = {}) => ({
    trackId: letter.repeat(22),
    title: `Option ${letter}`,
    artists: ['One'],
    bpm: 126,
    camelot: '8A',
    url: `https://open.spotify.com/track/${letter.repeat(22)}`,
    warnings: [],
    ...over,
  })
  const offer = (letter: string, more: boolean) =>
    Response.json({ alternatives: [candidate(letter)], more, missingArtists: ['FISHER'] })
  const dialog = (heading: string) =>
    [...document.querySelectorAll('dialog')].find((d) => d.querySelector('h2')?.textContent === heading)!
  const inDialog = (heading: string, label: string) =>
    [...dialog(heading).querySelectorAll('button')].find(
      (b) => (b.getAttribute('aria-label') ?? b.textContent!.trim()) === label,
    )!
  const tap = async (element: HTMLElement) => {
    element.click()
    await flushPromises()
  }

  it('offers alternatives, then others, and places the one used', async () => {
    const { view, sent } = await edit((body) => {
      if ('page' in body) return body.page ? offer('b', false) : offer('a', true)
      return answered(1, [1, 0], [2, 3])
    })
    const heading = 'Alternativas a «First»'

    await alternatives(view, 'First')
    expect(dialog(heading).textContent).toContain('Option a')
    expect(dialog(heading).textContent).toContain('Faltan candidatas de: FISHER.')
    expect(dialog(heading).querySelectorAll('[data-spotify-logo]')).toHaveLength(1)
    await tap(inDialog(heading, 'Ver otras tres'))
    expect(dialog(heading).textContent).toContain('Option b')
    expect(inDialog(heading, 'Ver otras tres').getAttribute('aria-disabled')).toBe('true')
    await tap(inDialog(heading, 'Usar Option b, de One'))

    expect(sent).toEqual([
      [`${path(0)}/alternatives`, { revision: 0, page: 0 }],
      [`${path(0)}/alternatives`, { revision: 0, page: 1 }],
      [path(0), { revision: 0, trackId: 'b'.repeat(22) }],
    ])
    expect(titles(view)).toEqual([['Second', 'First'], ['Third']])
    expect(toast()).toBe('Cambiada por «Option b». Transiciones recalculadas.')
    expect(focused()).toBe('Alternativas')
  })

  it('keeps what was offered when the next ones cannot be read, and can try again', async () => {
    let down = false
    const { view } = await edit((body) =>
      down ? Response.json({ error: 'catalog_unavailable' }, { status: 503 }) : offer(body.page ? 'b' : 'a', true),
    )
    const heading = 'Alternativas a «First»'
    await alternatives(view, 'First')
    down = true

    await tap(inDialog(heading, 'Ver otras tres'))

    expect(dialog(heading).textContent).toContain('Option a')
    expect(dialog(heading).textContent).toContain('El catálogo no responde')
    down = false
    await tap(inDialog(heading, 'Volver a intentar'))
    expect(dialog(heading).textContent).toContain('Option b')
    expect(dialog(heading).textContent).not.toContain('El catálogo no responde')
    expect(dialog(heading).contains(document.activeElement)).toBe(true)
  })

  it('ignores the alternatives that arrive after closing', async () => {
    const answers: ((response: Response) => void)[] = []
    const { view } = await edit(() => new Promise<Response>((resolve) => answers.push(resolve)))
    await alternatives(view, 'First')
    await tap(inDialog('Alternativas a «First»', 'Cerrar'))
    await alternatives(view, 'Second')

    answers[0]!(offer('a', false))
    await flushPromises()

    expect(dialog('Alternativas a «Second»').textContent).not.toContain('Option a')
    expect(dialog('Alternativas a «Second»').textContent).toContain('Buscando candidatas…')
  })

  it.each([
    [503, 'catalog_unavailable', 'El catálogo no responde'],
    [429, 'too_many_sets', 'Has llegado al límite de hoy'],
    [409, 'stale_revision', 'La sesión había cambiado'],
  ])('says why it did not regenerate with a %i, changing nothing', async (status, error, message) => {
    const { view } = await edit(() => Response.json({ error }, { status }))

    await click(view.get('[data-set-action="regenerate"]'))
    await tap(inDialog('¿Regenerar lo no fijado?', 'Regenerar'))

    expect(view.text()).toContain(message)
    expect(titles(view)).toEqual([['First', 'Second'], ['Third']])
  })

  it('says in separate sentences what regenerating does', async () => {
    const pinned = { ...made.phases[0]!, entries: [{ ...titled(0, 'First'), pinned: true }, titled(1, 'Second')] }
    const { view } = await edit(vi.fn(), () => Response.json({ ...made, phases: [pinned, made.phases[1]] }))

    await click(view.get('[data-set-action="regenerate"]'))

    expect(dialog('¿Regenerar lo no fijado?').querySelector('p')!.textContent).toBe(
      'Se vuelven a buscar 2 canciones. Se queda 1 fijada, en su sitio. Los huecos se intentan rellenar. ' +
        'Lo que hayas quitado se descarta. Cuenta como una de tus 20 sesiones del día.',
    )
  })

  it('marks a track that was asked for, and counts it among those that stay', async () => {
    const asked = { ...titled(0, 'First'), mustHave: true, pinned: true }
    const phase = { ...made.phases[0]!, entries: [asked, titled(1, 'Second')] }
    const { view } = await edit(vi.fn(), () => Response.json({ ...made, phases: [phase, made.phases[1]] }))

    expect(view.get(`li[data-entry="${entryId(0)}"]`).text()).toContain('Imprescindible')
    expect(view.text()).not.toContain('Fijada')

    await click(view.get('[data-set-action="regenerate"]'))

    expect(dialog('¿Regenerar lo no fijado?').querySelector('p')!.textContent).toContain(
      'Se vuelven a buscar 2 canciones. Se queda 1 imprescindible, en su sitio.',
    )
  })

  it('counts pinned tracks and must-haves apart, and says both stay while it waits', async () => {
    const entries = [{ ...titled(0, 'First'), mustHave: true }, { ...titled(1, 'Second'), pinned: true }]
    const phase = { ...made.phases[0]!, entries }
    const { view } = await edit(
      () => new Promise<Response>(() => {}),
      () => Response.json({ ...made, phases: [phase, made.phases[1]] }),
    )

    await click(view.get('[data-set-action="regenerate"]'))
    expect(dialog('¿Regenerar lo no fijado?').querySelector('p')!.textContent).toContain(
      'Se vuelve a buscar 1 canción. Se quedan 1 fijada y 1 imprescindible, en su sitio.',
    )
    await tap(inDialog('¿Regenerar lo no fijado?', 'Regenerar'))

    expect(toast()).toContain('Las fijadas y las imprescindibles se quedan.')
  })

  it('says why there is nothing to regenerate when every track was asked for', async () => {
    const phase = { ...made.phases[0]!, entries: [{ ...titled(0, 'First'), mustHave: true }] }
    const { view } = await edit(vi.fn(), () => Response.json({ ...made, phases: [phase] }))

    expect(view.get('[data-set-action="regenerate"]').text()).toContain('Todas las canciones son imprescindibles')
  })

  it('says in the detail of a must-have that it does not change, with nothing to switch', async () => {
    const phase = { ...made.phases[0]!, entries: [{ ...titled(0, 'First'), mustHave: true }, titled(1, 'Second')] }
    const { view } = await edit(vi.fn(), () => Response.json({ ...made, phases: [phase, made.phases[1]] }))

    await openTrack(view, 'First')

    expect(detailOf(view, 'First').find('button[role="switch"]').exists()).toBe(false)
    expect(detailOf(view, 'First').text()).toContain('Imprescindible')
    expect(detailOf(view, 'First').get('[data-kept]').text()).toBe('No cambia al regenerar')
    expect(detailOf(view, 'First').text()).toContain('Alternativas')
    await openTrack(view, 'Second')
    expect(pinSwitch(view, 'Second').text()).toBe('Fijar')
  })

  it('moves a must-have without saying it gets pinned, and takes the move back', async () => {
    const entries = [{ ...titled(0, 'First'), mustHave: true }, titled(1, 'Second')]
    const phases = [{ ...made.phases[0]!, entries }, made.phases[1]!]
    const moved = [{ ...made.phases[0]!, entries: [entries[1]!, entries[0]!] }, made.phases[1]!]
    let revision = 0
    const { view, sent } = await edit(
      () => Response.json({ ...made, revision: ++revision, phases: revision === 1 ? moved : phases }),
      () => Response.json({ ...made, phases }),
    )

    await fromMenu(view, 'First', 'Bajar una posición')
    expect(toast()).toContain('Movida a la posición 2.')
    expect(toast()).not.toContain('fijada')
    await click(view.get('[data-toast] button'))

    expect(sent[1]![1]).toEqual({ revision: 1, move: { phase: 0, index: 0, pinned: false } })
    expect(said(view)).toBe('Movimiento deshecho. First vuelve a Calentamiento, posición 1.')
  })

  it('keeps the offer to undo through a change that fails and then works', async () => {
    let fails = false
    const { view } = await edit(
      (body) => {
        if (fails) return new Response(null, { status: 500 })
        return 'removed' in body ? answered(1, [1], [2, 3]) : answered(2, [1], [2, 3])
      },
      () => (fails ? answered(1, [1], [2, 3]) : Response.json(made)),
    )
    await remove(view, 'First')
    fails = true
    await pin(view, 'Second')
    expect(toast()).toContain('No se ha confirmado el cambio')
    fails = false

    await pin(view, 'Second')

    expect(toast()).toContain('«First» quitada')
    expect(toast()).toContain('Deshacer')
  })

  it('says it is regenerating in place of the offer to undo, which comes back if it fails', async () => {
    let answer: (response: Response) => void = () => {}
    let removed = false
    const { view } = await edit(
      (body) => {
        if (!('removed' in body)) return new Promise<Response>((resolve) => (answer = resolve))
        removed = true
        return answered(1, [1], [2, 3])
      },
      () => (removed ? answered(1, [1], [2, 3]) : Response.json(made)),
    )
    await remove(view, 'First')
    await click(view.get('[data-set-action="regenerate"]'))
    await tap(inDialog('¿Regenerar lo no fijado?', 'Regenerar'))
    expect(toast()).toContain('Buscando canciones')

    answer(new Response(null, { status: 500 }))
    await flushPromises()

    expect(toast()).toContain('No se ha confirmado el cambio')
    expect(toast()).toContain('Deshacer')
  })

  it('regenerates once confirmed, saying what changes, and drops the offer to undo', async () => {
    const { view, sent } = await edit((body) => ('removed' in body ? answered(1, [1], [2, 3]) : answered(2, [1], [2, 0])))
    await remove(view, 'First')

    await click(view.get('[data-set-action="regenerate"]'))
    expect(dialog('¿Regenerar lo no fijado?').textContent).toContain('Se vuelven a buscar 2 canciones.')
    expect(sent).toHaveLength(1)
    await tap(inDialog('¿Regenerar lo no fijado?', 'Regenerar'))

    expect(sent[1]).toEqual([`/api/sets/${id}/regenerate`, { revision: 1 }])
    expect(titles(view)).toEqual([['Second'], ['Third', 'First']])
    expect(view.text()).not.toContain('Deshacer')
    expect(toast()).toBe('Canciones cambiadas. Transiciones recalculadas.')
  })
})

describe('banning', () => {
  const artistId = (n: number) => `artist${n}`.padEnd(22, '0')
  const credited = { artists: ['One', 'Two'], artistIds: [artistId(1), artistId(2)] }
  const first = track(0, { title: 'First', ...credited })
  const made = { ...detail, phases: [{ ...detail.phases[0]!, entries: [first, track(1, { title: 'Second' })] }] }
  const without = { ...made, revision: 1, phases: [{ ...made.phases[0]!, entries: [made.phases[0]!.entries[1]!] }] }
  const click = async (element: Element | null | undefined) => {
    ;(element as HTMLElement).click()
    await flushPromises()
  }
  const openDialog = () => document.querySelector('dialog[open]')!
  const named = (text: string) => [...openDialog().querySelectorAll('button')].find((b) => b.textContent!.trim() === text)
  async function choosing(answer: (body: unknown, path: string) => Response) {
    const opened = await open(`/sesiones/${id}`, (path, method, body) =>
      method === 'GET' ? Response.json(made) : answer(JSON.parse(body!), path),
    )
    await click(opened.view.get('button[aria-label="Ver la ficha de First"]').element)
    await click(opened.view.get('button[aria-label="Más acciones para First"]').element)
    await click(named('Vetar canción o artista'))
    return opened
  }

  it.each([
    [0, { revision: 0, kind: 'track' }, '«First» vetada'],
    [2, { revision: 0, kind: 'artist', artistId: artistId(2) }, 'Todo lo de Two vetado'],
  ])('sends what was chosen and says what left (option %i)', async (option, sent, said) => {
    const requests: unknown[] = []
    const { view } = await choosing((body, path) => {
      requests.push([path, body])
      return Response.json(without)
    })
    expect([...openDialog().querySelectorAll('label')].map((label) => label.textContent!.trim())).toEqual([
      'Solo la canción «First»',
      'Todo lo de One',
      'Todo lo de Two',
    ])
    expect(openDialog().querySelectorAll('[data-spotify-logo]')).toHaveLength(1)
    const radio = openDialog().querySelectorAll('input')[option]!
    radio.checked = true
    radio.dispatchEvent(new Event('change'))

    await click(named('Vetar'))

    expect(requests).toEqual([[`/api/sets/${id}/entries/${entryId(0)}/ban`, sent]])
    expect(view.text()).toContain(said)
    expect(view.text()).toContain('Ha salido 1 canción de esta sesión.')
    expect(view.findAll('li[data-entry]')).toHaveLength(1)
    expect(document.activeElement?.textContent).toContain(said)
  })

  it('says that a ban was not confirmed, keeping the set', async () => {
    const { view } = await choosing(() => new Response(null, { status: 500 }))

    await click(named('Vetar'))

    expect(view.text()).toContain('No se ha confirmado el cambio')
    expect(view.findAll('li[data-entry]')).toHaveLength(2)
  })
})

describe('the bans of the account', () => {
  const bans = [
    { id: '20000000-0000-4000-8000-000000000001', kind: 'track', name: 'Same', artists: ['One'] },
    { id: '20000000-0000-4000-8000-000000000002', kind: 'track', name: 'Same', artists: ['One'] },
  ]
  const lifts = (view: Awaited<ReturnType<typeof open>>['view']) => view.findAll('[data-lift]')
  const click = async (element: { trigger(event: string): unknown }) => {
    await element.trigger('click')
    await flushPromises()
  }

  it('lifts one of two that look alike, moving the focus to what is left', async () => {
    const lifted: string[] = []
    const { view } = await open('/cuenta', (path, method) => {
      if (method !== 'DELETE') return Response.json({ bans })
      lifted.push(path)
      return new Response(null, { status: 204 })
    })
    expect(lifts(view)).toHaveLength(2)
    // Empty, the corrections card has none.
    expect(view.findAll('[data-spotify-logo]')).toHaveLength(1)

    await click(lifts(view)[0]!)

    expect(lifted).toEqual([`/api/bans/${bans[0]!.id}`])
    expect(lifts(view)).toHaveLength(1)
    expect(document.activeElement).toBe(lifts(view)[0]!.element)

    await click(lifts(view)[0]!)

    expect(view.text()).toContain('No tienes nada vetado.')
    expect(document.activeElement?.textContent).toBe('Vetos')
  })

  it('keeps the ban when lifting it fails, saying so', async () => {
    const { view } = await open('/cuenta', (_path, method) =>
      method === 'DELETE' ? new Response(null, { status: 500 }) : Response.json({ bans }),
    )

    await click(lifts(view)[1]!)

    expect(lifts(view)).toHaveLength(2)
    expect(view.get('[data-toast][role="alert"]').text()).toContain('No se ha confirmado el cambio')
  })

  it('says that the list could not be loaded, and loads it again', async () => {
    let down = true
    const { view } = await open('/cuenta', () =>
      down ? new Response(null, { status: 500 }) : Response.json({ bans: [] }),
    )
    expect(view.text()).toContain('No se han podido cargar tus vetos')
    expect(view.text()).not.toContain('No tienes nada vetado.')
    down = false

    await click(view.get('[data-reload]'))

    expect(view.text()).toContain('No tienes nada vetado.')
  })
})

describe('correcting a track', () => {
  const noData = track(1, { title: 'Second', bpm: null, camelot: null })
  const made = { ...detail, phases: [{ ...detail.phases[0]!, entries: [track(0, { title: 'First' }), noData] }] }
  const fixed = track(1, {
    title: 'Second',
    bpm: 124.5,
    camelot: '9A',
    correction: { bpm: 124.5, camelot: '9A', original: { bpm: null, camelot: null } },
  })
  const after = { ...made, revision: 1, phases: [{ ...made.phases[0]!, entries: [made.phases[0]!.entries[0]!, fixed] }] }

  async function writing(answer: (body: Record<string, unknown>) => Response) {
    const sent: [string, string, unknown][] = []
    const { view } = await open(`/sesiones/${id}`, (path, method, body) => {
      if (method === 'GET') return Response.json(made)
      sent.push([method, path, JSON.parse(body!)])
      return answer(JSON.parse(body!))
    })
    await view.get('button[aria-label="Ver la ficha de Second"]').trigger('click')
    await flushPromises()
    await view.get('button[aria-label="Escribir los datos de Second"]').trigger('click')
    const form = () => view.get('input[name="bpm"]').element.closest('form')!
    const save = async (bpm: string, camelot = '') => {
      await view.get('input[name="bpm"]').setValue(bpm)
      await view.get('select[name="camelot"]').setValue(camelot)
      form().dispatchEvent(new Event('submit'))
      await flushPromises()
    }
    return { view, sent, save }
  }

  it.each(['abc', '39', '251', '12,3,4', ''])('explains next to the field why "%s" is not sent', async (text) => {
    const { view, sent, save } = await writing(() => Response.json(after))

    await save(text)

    const field = view.get('input[name="bpm"]')
    expect(sent).toEqual([])
    expect(field.attributes('aria-invalid')).toBe('true')
    expect(view.get('[role="alert"]').text()).toBe(
      text ? 'Escribe un número entre 40 y 250.' : 'Escribe un BPM o elige una tonalidad.',
    )
    expect(document.activeElement).toBe(field.element)
  })

  it('saves what was written, marks it and goes back to the original', async () => {
    const restored = { ...made, revision: 2 }
    const { view, sent, save } = await writing((body) => Response.json(body.bpm === null ? restored : after))

    await save(' 124,5 BPM ', '9A')

    const path = `/api/sets/${id}/entries/${entryId(1)}/correction`
    expect(sent).toEqual([['PUT', path, { revision: 0, bpm: 124.5, camelot: '9A' }]])
    expect(view.text()).toContain('Corregido por ti')
    expect(toast()).toBe('Guardado. Transiciones recalculadas.')
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Más acciones para Second')

    await view.get('button[aria-label="Más acciones para Second"]').trigger('click')
    await view.get('button[data-correct]').trigger('click')
    expect(view.get('dialog[open]').findAll('[data-spotify-logo]')).toHaveLength(1)
    expect((view.get('input[name="bpm"]').element as HTMLInputElement).value).toBe('124,5')
    await view.get('button[data-restore]').trigger('click')
    await flushPromises()

    expect(sent[1]).toEqual(['PUT', path, { revision: 1, bpm: null, camelot: null }])
    expect(view.text()).not.toContain('Corregido por ti')
  })

  it('says that a correction was not confirmed, keeping the set', async () => {
    const { view, save } = await writing(() => new Response(null, { status: 500 }))

    await save('124')

    expect(view.text()).toContain('No se ha confirmado el cambio')
    expect(view.findAll('li[data-entry]')).toHaveLength(2)
  })
})

describe('the corrections of the account', () => {
  const corrections = ['a', 'b'].map((letter) => ({
    trackId: letter.repeat(22),
    title: 'Same',
    artists: ['One'],
    bpm: 124.5,
    camelot: null,
  }))
  const account = (restore: () => Response) => {
    const restored: string[] = []
    return open('/cuenta', (path, method) => {
      if (path.startsWith('/api/bans')) return Response.json({ bans: [] })
      if (method !== 'DELETE') return Response.json({ corrections })
      restored.push(path)
      return restore()
    }).then((opened) => ({ ...opened, restored }))
  }

  it('undoes one of two that look alike, moving the focus to the other', async () => {
    const { view, restored } = await account(() => new Response(null, { status: 204 }))
    expect(view.text()).toContain('124,5 BPM')
    expect(view.findAll('[data-spotify-logo]')).toHaveLength(1)

    await view.findAll('[data-restore]')[0]!.trigger('click')
    await flushPromises()

    expect(restored).toEqual([`/api/corrections/${'a'.repeat(22)}`])
    expect(view.findAll('[data-restore]')).toHaveLength(1)
    expect(document.activeElement).toBe(view.get('[data-restore]').element)
  })

  it('keeps it when undoing fails, saying so', async () => {
    const { view } = await account(() => new Response(null, { status: 500 }))

    await view.findAll('[data-restore]')[1]!.trigger('click')
    await flushPromises()

    expect(view.findAll('[data-restore]')).toHaveLength(2)
    expect(view.get('[data-toast][role="alert"]').text()).toContain('No se ha confirmado el cambio')
  })
})

describe('opening a song from the graph', () => {
  // happy-dom lays nothing out: what is checked is what the low desktop window is given.
  it('keeps the column of the graph in sight on a low desktop window, scrolling on its own', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
    const { view } = await open(`/sesiones/${id}`, () => Response.json(detail))
    expect(view.get('section[aria-label="Resumen"]').classes()).toEqual(
      expect.arrayContaining([
        'short:sticky',
        'short:top-4',
        'short:max-h-[calc(100dvh-var(--sp-20))]',
        'short:overflow-y-auto',
      ]),
    )
  })

  async function onScreen(wide: boolean) {
    vi.stubGlobal('matchMedia', () => ({ matches: wide, addEventListener() {}, removeEventListener() {} }))
    const { view } = await open(`/sesiones/${id}`, () => Response.json(detail))
    const slider = view.find('[role="slider"]')
    ;(slider.element as HTMLElement).focus()
    await slider.trigger('keydown', { key: 'End' })
    await slider.trigger('keydown', { key: 'ArrowLeft' })
    await slider.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    return { view, slider }
  }

  it('beside the list: opens its phase and detail, keeping the focus on the graph', async () => {
    const { view, slider } = await onScreen(true)

    expect(view.find(`[data-detail="${entryId(2)}"]`).exists()).toBe(true)
    expect(view.find('[data-phase-card="1"] [data-phase-head]').attributes('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(slider.element)
    expect(view.find('[data-announcement]').text()).toBe('«Same title» abierta')

    await slider.trigger('keydown', { key: 'Escape' })
    await flushPromises()

    expect(view.find('[data-detail]').exists()).toBe(false)
    expect(document.activeElement?.closest('[data-entry]')?.getAttribute('data-entry')).toBe(entryId(2))
  })

  it.each([
    [true, 'none'],
    [false, ''],
  ])('wide %s: the open song takes the place of the panel', async (wide, display) => {
    await onScreen(wide)

    expect(document.querySelector<HTMLElement>('[data-summary]')!.style.display).toBe(display)
  })

  it('on a narrow screen: the focus goes to the detail under its row', async () => {
    await onScreen(false)

    expect(document.activeElement?.tagName).toBe('H2')
    expect(document.activeElement?.closest('[data-detail]')?.getAttribute('data-detail')).toBe(entryId(2))
  })

  it('goes to the card of a gap', async () => {
    const { view } = await open(`/sesiones/${id}`, () => Response.json(detail))
    const slider = view.find('[role="slider"]')

    await slider.trigger('keydown', { key: 'End' })
    await slider.trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(document.activeElement?.closest('[data-entry]')?.getAttribute('data-entry')).toBe(entryId(3))
  })
})

describe('the panel in a set', () => {
  const summary = () => document.querySelector<HTMLElement>('[data-summary]')!
  const figures = () => [...summary().querySelectorAll('[role="tab"]')].map((tab) => tab.textContent!.replace(/\s+/g, ' ').trim())
  const chosen = () => summary().querySelector('[aria-selected="true"]')!.getAttribute('data-tab')

  it('stays as it was when another phase is opened', async () => {
    const { view } = await open(`/sesiones/${id}`, () => Response.json(detail))
    await view.get('[data-tab="artists"]').trigger('click')
    const before = summary().innerHTML

    await view.findAll('[data-phase-card] > h3 button, [data-phase-card] button[aria-expanded]')[1]!.trigger('click')
    await flushPromises()

    expect(chosen()).toBe('artists')
    expect(summary().innerHTML).toBe(before)
    expect(figures()).toHaveLength(5)
  })

  it('opens the song of an entry, gives its place to the detail and takes the focus back', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
    const { view } = await open(`/sesiones/${id}`, () => Response.json(detail))
    const item = view.get<HTMLButtonElement>(`[data-review="${entryId(2)}"]`)

    await item.trigger('click')
    await flushPromises()

    expect(document.querySelector(`[data-detail="${entryId(2)}"]`)).not.toBeNull()
    expect(document.activeElement!.closest('[data-detail]')).not.toBeNull()
    expect(summary().style.display).toBe('none')

    await view.get('[data-detail] [data-action="close"]').trigger('click')
    await flushPromises()

    expect(summary().style.display).not.toBe('none')
    expect(document.activeElement).toBe(item.element)
  })
})

describe('adding a must-have to a saved set', () => {
  const trackId = 'n'.repeat(22)
  const found = { id: trackId, title: 'New one', artists: ['Someone'] }
  /** The set with the new track in the gap. */
  const filled = () => ({
    ...detail,
    revision: 1,
    phases: [
      detail.phases[0]!,
      {
        ...detail.phases[1]!,
        entries: [
          detail.phases[1]!.entries[0]!,
          track(3, { title: 'New one', mustHave: true, url: `https://open.spotify.com/track/${trackId}` }),
        ],
      },
    ],
  })

  async function setPage({
    must = () => Response.json({ done: 'filled', entryId: entryId(3), set: filled() }),
    add = () => Response.json(found),
    read = () => Response.json(detail) as Response,
  } = {}) {
    const sent: [string, unknown][] = []
    const opened = await open(`/sesiones/${id}`, (path, method, body) => {
      if (path.startsWith('/api/tracks?')) return Response.json({ tracks: [found] })
      if (method === 'GET') return read()
      sent.push([path, JSON.parse(body!)])
      if (path === '/api/tracks') return add()
      if (path.endsWith('/undo')) return Response.json({ ...detail, revision: 2 })
      return must()
    })
    return { ...opened, sent }
  }
  type View = Awaited<ReturnType<typeof open>>['view']
  const press = async (element: { trigger(event: string): Promise<unknown> }) => {
    await element.trigger('click')
    await flushPromises()
  }
  const dialog = (view: View) => view.get('#track-search').element.closest('dialog')!
  const choose = async (view: View) => {
    await view.get('#track-search').setValue('new')
    await view.get('#track-search').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    await press(view.get('[data-add]'))
  }
  const fromGap = async (view: View) => {
    await press(view.get('[data-action="must-have"]'))
    await choose(view)
  }
  const fromMenu = async (view: View) => {
    await press(view.get('[data-set-menu]'))
    await press(view.get('[data-set-action="must-have"]'))
    await choose(view)
  }
  const undoButton = () =>
    [...document.querySelectorAll<HTMLButtonElement>('[data-toast] button')].find((b) => b.textContent?.trim() === 'Deshacer')!

  it('from a gap goes to it, says the phase and undoes it', async () => {
    const { view, sent } = await setPage()

    await fromGap(view)

    expect(sent).toEqual([
      ['/api/tracks', { id: trackId }],
      [`/api/sets/${id}/must-haves`, { revision: 0, trackId, entryId: entryId(3) }],
    ])
    expect(dialog(view).open).toBe(false)
    expect(toast()).toContain('«New one», imprescindible, ha rellenado un hueco de Subida.')
    expect(document.activeElement).toBe(undoButton())

    undoButton().click()
    await flushPromises()

    expect(sent[2]).toEqual([`/api/sets/${id}/must-haves/${entryId(3)}/undo`, { revision: 1, done: 'filled' }])
    expect(view.find('[data-action="must-have"]').exists()).toBe(true)
    expect(document.activeElement).toBe(view.get('[data-action="must-have"]').element)
  })

  it('from the menu leaves the place to the app, and says where one already there is', async () => {
    const { view, sent } = await setPage({
      must: () => Response.json({ done: 'marked', entryId: entryId(3), set: filled() }),
    })

    await fromMenu(view)

    expect(sent[1]).toEqual([`/api/sets/${id}/must-haves`, { revision: 0, trackId }])
    expect(toast()).toContain('«New one» ya estaba en Subida, posición 2. Ahora es imprescindible.')
  })

  it('says it in the dialog when the track cannot be added, and leaves the set as it was', async () => {
    const { view, sent } = await setPage({ add: () => Response.json({ error: 'track_data' }, { status: 404 }) })

    await fromGap(view)

    expect(sent).toHaveLength(1)
    expect(dialog(view).open).toBe(true)
    expect(dialog(view).textContent).toContain('New one')
    expect(view.find('[data-action="must-have"]').exists()).toBe(true)
  })

  it('explains that there are twenty, and takes no more', async () => {
    const full = {
      ...detail,
      phases: [
        {
          ...detail.phases[0]!,
          entries: Array.from({ length: 20 }, (_, i) =>
            track(i + 10, { mustHave: true, url: `https://open.spotify.com/track/${String(i).padStart(22, '0')}` }),
          ),
        },
        detail.phases[1]!,
      ],
    }
    const { view, sent } = await setPage({ read: () => Response.json(full) })

    await fromMenu(view)

    expect(dialog(view).textContent).toContain('20')
    expect(view.get('[data-add]').attributes('aria-disabled')).toBe('true')
    expect(sent).toEqual([])
  })

  it('stops offering to undo a removal once the same track is back', async () => {
    const warm = detail.phases[0]!
    const before = { ...detail, phases: [{ ...warm, entries: [track(0, { title: 'Gone' }), warm.entries[1]!] }, detail.phases[1]!] }
    const without = { ...before, revision: 1, phases: [{ ...warm, entries: [warm.entries[1]!] }, detail.phases[1]!] }
    // The add is saved and its answer lost: the track is back, under another entry.
    const again = track(7, { title: 'Gone', mustHave: true })
    const back = { ...without, revision: 2, phases: [{ ...warm, entries: [warm.entries[1]!, again] }, detail.phases[1]!] }
    let now: object = before
    const sent: unknown[] = []
    const { view } = await open(`/sesiones/${id}`, (path, method, body) => {
      if (path.startsWith('/api/tracks?')) return Response.json({ tracks: [found] })
      if (path === '/api/tracks') return Response.json(found)
      if (method === 'GET') return Response.json(now)
      sent.push(JSON.parse(body!))
      if (method === 'PATCH') {
        if (!JSON.parse(body!).removed) return Response.json({ error: 'already_must_have' }, { status: 409 })
        return Response.json((now = without))
      }
      now = back
      return Response.json({}, { status: 500 })
    })
    await press(view.get('[aria-label="Ver la ficha de Gone"]'))
    await press(view.get('[aria-label="Más acciones para Gone"]'))
    await press(view.get('dialog[open]').findAll('button').find((b) => b.text() === 'Quitar de esta sesión')!)
    await fromMenu(view)

    undoButton().click()
    await flushPromises()

    expect(sent.at(-1)).toEqual({ revision: 2, removed: false })
    expect(toast()).toContain('Esa canción ya está en la sesión como imprescindible.')
    expect(toast()).not.toContain('otra edición')
    expect(undoButton()).toBeUndefined()
  })

  it.each([
    ['stale_revision', 'La sesión había cambiado'],
    ['too_many_must_haves', 'Ya tienes 20 imprescindibles'],
    ['already_must_have', 'Ya era imprescindible'],
  ])('says %s and reads the set again', async (error, title) => {
    let reads = 0
    const { view } = await setPage({
      must: () => Response.json({ error }, { status: 409 }),
      read: () => (reads++, Response.json(detail)),
    })

    await fromGap(view)

    expect(reads).toBe(2)
    expect(toast()).toContain(title)
  })
})

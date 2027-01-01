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
  vi.useRealTimers()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

const id = '00000000-0000-4000-8000-000000000001'
const playlist = 'https://open.spotify.com/playlist/abc'
const entry = (n: number) => `10000000-0000-4000-8000-00000000000${n}`
const track = (n: number) => ({
  type: 'track',
  id: entry(n),
  position: n,
  pinned: false,
  title: 'Same title',
  artists: ['One'],
  bpm: null,
  camelot: null,
  energy: null,
  url: `https://open.spotify.com/track/t${n}`,
  transition: null,
})
const gap = { type: 'gap', id: entry(9), position: 2, reason: 'used', bpmFrom: 120, bpmTo: 124 }
const detail = (over: object = {}) => ({
  id,
  name: 'Friday',
  profile: 'house',
  duration: 60,
  bpm: 126,
  createdAt: '2026-12-25T10:00:00.000Z',
  revision: 0,
  askedDuration: 60,
  missingArtists: [],
  export: null,
  phases: [{ key: 'warm', minutes: 60, bpmFrom: 121, bpmTo: 123, entries: [track(0), track(1), gap] }],
  ...over,
})

/** `answers`: one for each export asked for. `reads`: what each read of the set gives. */
async function open(answers: (() => Response)[], reads: object[] = [detail()]) {
  const sent: unknown[] = []
  let read = 0
  /** A read after an export that went well knows of its playlist. */
  let made: object | null = null
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    if (url === '/api/me') return Response.json({ role: 'member' })
    if (url === '/api/auth/login') return Response.json({ url: 'https://accounts.example/authorize' })
    if (url === `/api/sets/${id}/export`) {
      sent.push(JSON.parse(init.body as string))
      const response = await answers.shift()!()
      if (response.ok) made = { state: 'done', url: playlist }
      return response
    }
    const set = reads[Math.min(read++, reads.length - 1)] as { export?: unknown }
    return Response.json(made && !set.export ? { ...set, export: made } : set)
  })
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createAppRouter(createMemoryHistory())
  await router.push(`/sesiones/${id}`)
  const view = mount(App, { attachTo: document.body, global: { plugins: [pinia, router, createAppI18n()] } })
  await flushPromises()
  const click = async (selector: string) => {
    await view.find(selector).trigger('click')
    await flushPromises()
  }
  const submit = async () => {
    await view.find('[data-export-form]').trigger('submit')
    await flushPromises()
  }
  const status = () => view.find('[data-export-status]')
  const link = () => view.find('a[data-set-action="open"]')
  const action = (id: string) => view.find(`[data-set-action="${id}"]`)
  const toast = () => view.find('[data-toast]')
  return { view, router, sent, click, submit, status, link, toast, action }
}

const ok = (created: boolean) => () => Response.json({ url: playlist, total: 2, created })
const refuse = (status: number, body: object, headers?: HeadersInit) => () => Response.json(body, { status, headers })

describe('exporting a set', () => {
  it('asks for the name, says gaps are left out, and shows the link to the playlist', async () => {
    const page = await open([ok(true)])
    await page.click('[data-set-action="export"]')
    expect(page.view.text()).toContain('Se crea una lista privada con 2 canciones en este orden. El hueco no se exporta.')
    const input = page.view.find('#playlist-name')
    expect((input.element as HTMLInputElement).value).toBe('Friday')
    await input.setValue('  At home ')

    await page.submit()

    expect(page.sent).toEqual([{ name: 'At home' }])
    expect(page.toast().text()).toContain('«At home», privada, con 2 canciones.')
    expect(page.link().attributes('href')).toBe(playlist)
    expect(page.link().text()).toBe('Abrir lista en Spotify')
    expect(page.action('update').text()).toContain('Actualizar en Spotify')
    // The main action is a link now, another element: it is the one focused.
    expect(document.activeElement).toBe(page.view.get('[data-primary]').element)
  })

  it('says the set changed while it was being exported', async () => {
    const changed = detail({ revision: 1, export: { state: 'done', url: playlist, changed: true } })
    const page = await open([ok(true)], [detail(), changed])
    await page.click('[data-set-action="export"]')

    await page.submit()

    expect(page.view.text()).toContain('La sesión ha cambiado')
    expect(page.view.get('[data-primary]').text()).toContain('Actualizar en Spotify')
  })

  it('does not send an empty name', async () => {
    const page = await open([])
    await page.click('[data-set-action="export"]')
    await page.view.find('#playlist-name').setValue('  ')

    await page.submit()

    expect(page.sent).toEqual([])
    expect(page.view.text()).toContain('Escribe entre 1 y 60 caracteres.')
  })

  it('leaves its place to an open song, except what needs attention', async () => {
    const done = { state: 'done', url: playlist }
    const page = await open([refuse(502, { reason: 'failed' })], [detail({ export: done })])
    const status = () => page.view.get('[data-export-status]').element as HTMLElement
    expect(status().style.display).toBe('')

    await page.click(`[data-entry="${entry(0)}"] [data-action="open"]`)
    expect(status().style.display).toBe('none')

    await page.click('[data-set-menu]')
    await page.click('[data-set-action="update"]')
    await page.click('[data-confirm]')
    expect(status().style.display).toBe('')
  })

  it('where the page does not scroll, keeps the lines of state out of the column of the graph', async () => {
    const page = await open([], [detail({ export: { state: 'done', url: playlist }, missingArtists: ['Same name', 'Same name'] })])

    // That it was exported goes with what there is to export; the catalog line, in the name row.
    expect(page.view.get('[data-page="export"]').text()).toContain('Esta sesión se exportó')
    expect(page.view.get('[data-export-status]').text()).toBe('')
    expect(page.view.get('[data-name-row]').text()).toContain('Esta sesión se hizo sin canciones de: Same name, Same name.')
  })

  it('asks for confirmation before updating', async () => {
    const page = await open([ok(false)], [detail({ export: { state: 'done', url: playlist } })])
    await page.click('[data-set-action="update"]')
    expect(page.sent).toEqual([])
    expect(page.view.text()).toContain('pasa a llamarse «Friday»')

    const confirm = page.view.findAll('dialog [data-confirm]').find((button) => button.text() === 'Actualizar la lista')!
    await confirm.trigger('click')
    await flushPromises()

    expect(page.sent).toEqual([{ confirmUpdate: true }])
    expect(page.toast().text()).toContain('Lista actualizada en Spotify')
    // Asked from the menu: back to the dots. It is announced by the live region.
    expect(document.activeElement).toBe(page.view.get('[data-set-menu]').element)
    expect(page.view.get('[data-toasts]').attributes('aria-live')).toBe('polite')
  })

  it('offers another one when the playlist was deleted', async () => {
    const done = detail({ export: { state: 'done', url: playlist } })
    const page = await open([refuse(409, { error: 'playlist_gone' }), ok(true)], [done])
    await page.click('[data-set-action="update"]')
    await page.view.findAll('dialog [data-confirm]').find((b) => b.text() === 'Actualizar la lista')!.trigger('click')
    await flushPromises()
    expect(page.status().text()).toContain('La lista ya no está en Spotify')
    expect(page.link().exists()).toBe(false)
    // Nothing offers to update what is not there, and the focus is on what says so.
    expect(page.action('update').exists()).toBe(false)
    expect(document.activeElement).toBe(page.status().element)
    // The line has no button: the action is the one of the row.
    expect(page.status().findAll('button')).toHaveLength(0)

    await page.click('[data-set-action="export"]')
    await page.submit()

    expect(page.sent).toEqual([{ confirmUpdate: true }, { confirmUpdate: true, createNew: true, name: 'Friday' }])
    expect(page.toast().text()).toContain('Lista creada en Spotify')
    expect(page.action('update').exists()).toBe(true)
    expect(document.activeElement).toBe(page.view.get('[data-primary]').element)
  })

  it('explains a half export and tries again with the same name', async () => {
    const page = await open(
      [refuse(502, { error: 'export_partial', added: 0, total: 2 }), ok(false)],
      [detail(), detail({ export: { state: 'partial', url: playlist } })],
    )
    await page.click('[data-set-action="export"]')
    await page.view.find('#playlist-name').setValue('At home')
    await page.submit()
    expect(page.status().text()).toContain('Solo hay confirmación de 0 de 2 canciones.')
    expect(page.view.get('[data-toast][role="alert"]').text()).toBe('Exportación a mediasVan 0 de 2. No se duplica.')
    expect(page.link().attributes('href')).toBe(playlist)

    await page.click('[data-set-action="retry"]')

    expect(page.sent).toEqual([{ name: 'At home' }, { name: 'At home' }])
    expect(page.toast().text()).toContain('Lista actualizada en Spotify')
  })

  it.each([
    [502, { error: 'spotify_unavailable' }],
    [429, { error: 'spotify_limit', quota: false }],
  ])('lets the name change before trying again when no playlist was created: %i %j', async (status, body) => {
    const page = await open([refuse(status, body, { 'retry-after': '60' }), ok(true)])
    await page.click('[data-set-action="export"]')
    await page.view.find('#playlist-name').setValue('At home')
    await page.submit()

    await page.click('[data-change-name]')
    const input = page.view.find('#playlist-name')
    expect((input.element as HTMLInputElement).value).toBe('At home')
    await input.setValue('Another')
    await page.submit()

    expect(page.sent).toEqual([{ name: 'At home' }, { name: 'Another' }])
    expect(page.toast().text()).toContain('«Another», privada')
  })

  it.each([
    [{ error: 'export_partial', added: 0, total: 2 }, 502],
    [{ error: 'spotify_limit', quota: false, added: 0, total: 2 }, 429],
    [{ error: 'create_unconfirmed' }, 502],
  ])('does not offer another name once there is a playlist: %j', async (body, status) => {
    const page = await open([refuse(status, body, { 'retry-after': '60' })])
    await page.click('[data-set-action="export"]')
    await page.submit()

    expect(page.view.find('[data-change-name]').exists()).toBe(false)
  })

  it('offers another name when the one that replaces a deleted playlist fails', async () => {
    const page = await open(
      [refuse(409, { error: 'playlist_gone' }), refuse(502, { error: 'spotify_unavailable' }), ok(true)],
      [detail({ export: { state: 'done', url: playlist } })],
    )
    await page.click('[data-set-action="update"]')
    await page.view.findAll('dialog [data-confirm]').find((b) => b.text() === 'Actualizar la lista')!.trigger('click')
    await flushPromises()
    await page.click('[data-set-action="export"]')
    await page.submit()

    await page.click('[data-change-name]')
    await page.view.find('#playlist-name').setValue('Another')
    await page.submit()

    expect(page.sent.at(-1)).toMatchObject({ name: 'Another', createNew: true })
  })

  it('does not offer another name once the replacement of a deleted playlist exists', async () => {
    const page = await open(
      [
        refuse(409, { error: 'playlist_gone' }),
        refuse(502, { error: 'export_partial', added: 0, total: 2 }),
        refuse(502, { error: 'spotify_unavailable' }),
      ],
      [detail({ export: { state: 'done', url: playlist } })],
    )
    await page.click('[data-set-action="update"]')
    await page.view.findAll('dialog [data-confirm]').find((b) => b.text() === 'Actualizar la lista')!.trigger('click')
    await flushPromises()
    await page.click('[data-set-action="export"]')
    await page.submit()
    await page.click('[data-set-action="retry"]')

    expect(page.sent).toHaveLength(3)
    expect(page.view.find('[data-change-name]').exists()).toBe(false)
  })

  it.each([
    ['the answer was lost', () => { throw new TypeError('offline') }],
    ['creation was unconfirmed', refuse(502, { error: 'create_unconfirmed' })],
  ])('keeps not offering another name after %s and a retry fails', async (_, first) => {
    const page = await open([first, refuse(502, { error: 'spotify_unavailable' })])
    await page.click('[data-set-action="export"]')
    await page.submit()
    await page.click('[data-set-action="retry"]')

    expect(page.sent).toHaveLength(2)
    expect(page.view.find('[data-change-name]').exists()).toBe(false)
  })

  it('does not offer another name when the answer was lost: there may be a playlist', async () => {
    const page = await open([
      () => {
        throw new TypeError('offline')
      },
    ])
    await page.click('[data-set-action="export"]')
    await page.submit()

    expect(page.status().text()).not.toBe('')
    expect(page.view.find('[data-change-name]').exists()).toBe(false)
  })

  it('does not offer another name when updating a playlist fails', async () => {
    const page = await open([refuse(502, { error: 'spotify_unavailable' })], [detail({ export: { state: 'done', url: playlist } })])
    await page.click('[data-set-action="update"]')
    await page.view.findAll('dialog [data-confirm]').find((b) => b.text() === 'Actualizar la lista')!.trigger('click')
    await flushPromises()

    expect(page.status().text()).toContain('No se ha podido exportar')
    expect(page.view.find('[data-change-name]').exists()).toBe(false)
  })

  it('shows a half export left from before', async () => {
    const page = await open([ok(false)], [detail({ export: { state: 'partial', url: playlist } })])

    expect(page.status().text()).toContain('La exportación se quedó a medias')
    await page.click('[data-set-action="retry"]')

    expect(page.sent).toEqual([{}])
  })

  it('asks before replacing a playlist the screen did not know of', async () => {
    const page = await open(
      [refuse(409, { error: 'confirm_update' }), ok(false)],
      [detail(), detail({ export: { state: 'done', url: playlist } })],
    )
    await page.click('[data-set-action="export"]')
    await page.submit()
    const dialog = page.view.findAll('dialog').find((d) => d.text().includes('¿Actualizar la lista?'))!
    expect((dialog.element as HTMLDialogElement).open).toBe(true)
    expect(page.sent).toEqual([{ name: 'Friday' }])

    await dialog.find('[data-confirm]').trigger('click')
    await flushPromises()

    expect(page.sent).toEqual([{ name: 'Friday' }, { confirmUpdate: true }])
    expect(page.toast().text()).toContain('Lista actualizada en Spotify')
  })

  it.each([
    [429, { error: 'spotify_limit', quota: false }],
    [429, { error: 'spotify_limit', quota: true }],
    [403, { error: 'spotify_permission' }],
  ])('says the playlist is incomplete with a %i %j', async (status, body) => {
    const page = await open(
      [refuse(status, { ...body, added: 100, total: 120 }, { 'retry-after': '60' })],
      [detail(), detail({ export: { state: 'partial', url: playlist } })],
    )
    await page.click('[data-set-action="export"]')

    await page.submit()

    expect(page.status().text()).toContain('La lista está incompleta: solo hay confirmación de 100 de 120 canciones.')
  })

  it('keeps saying it is incomplete when trying again cannot even start', async () => {
    const page = await open(
      [refuse(429, { error: 'spotify_limit', quota: false }, { 'retry-after': '60' })],
      [detail({ export: { state: 'partial', url: playlist } })],
    )

    await page.click('[data-set-action="retry"]')

    expect(page.status().text()).toContain('La lista está incompleta. No la cargues')
  })

  it('asks to sign in again and keeps the set on screen', async () => {
    const page = await open([refuse(403, { error: 'spotify_permission' })])
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {})
    await page.click('[data-set-action="export"]')
    await page.submit()
    expect(page.status().text()).toContain('Tu sesión sigue guardada')
    expect(page.view.text()).toContain('Same title')
    expect(page.status().findAll('[data-accept-terms] a[target="_blank"]').map((a) => a.attributes('href'))).toEqual(['/condiciones', '/privacidad'])

    await page.click('[data-sign-in]')

    expect(assign).toHaveBeenCalledWith('https://accounts.example/authorize')
  })

  it.each([
    [{ error: 'spotify_limit', quota: false }, '120', 429, 'Vuelve a intentarlo en 2 minutos.'],
    [{ error: 'spotify_limit', quota: true }, '7200', 429, 'No vuelvas a intentarlo hasta dentro de 2 horas.'],
    [{ error: 'create_unconfirmed' }, '', 502, 'podrías acabar con dos'],
    [{ error: 'spotify_unavailable' }, '', 502, 'Spotify no responde'],
    [{ error: 'export_running' }, '', 409, 'Hay una exportación en marcha'],
  ])('explains %j', async (body, wait, status, text) => {
    const page = await open([refuse(status, body, { 'retry-after': wait })])
    await page.click('[data-set-action="export"]')

    await page.submit()

    expect(page.status().text()).toContain(text)
    expect(document.activeElement).toBe(page.status().element)
  })
})

describe('the Spotify logo', () => {
  const logos = (element: Element) => element.querySelectorAll('[data-spotify-logo]').length

  it('is once in the foot of the set, in the menu of its actions and in each export dialog', async () => {
    const page = await open([], [detail({ export: { state: 'done', url: playlist } })])
    const foot = page.view.findAll('p').find((p) => p.text() === 'Títulos y artistas de Spotify, a través de ReccoBeats.')!
    expect(logos(foot.element.parentElement!)).toBe(1)
    // The menu and the two dialogs of the export.
    const holding = (selector: string) => page.view.findAll('dialog').find((d) => d.find(selector).exists())!.element
    expect(logos(holding('[data-set-action="update"]'))).toBe(1)
    expect(logos(holding('[data-export-form]'))).toBe(1)
    expect(logos(page.view.findAll('dialog').find((d) => d.text().includes('Actualizar la lista'))!.element)).toBe(1)
  })

  it('is not in a menu with nothing for Spotify', async () => {
    const page = await open([])
    const menu = page.view.findAll('dialog').find((d) => d.find('[data-set-action="rename"]').exists())!
    // Wide, the only Spotify action is in the row.
    expect(logos(menu.element)).toBe(0)
  })
})

describe('one place for each action of a set', () => {
  /** The row shows its main action from 64rem only. */
  function narrow() {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: !query.includes('64rem'),
      addEventListener: () => {},
      removeEventListener: () => {},
    }))
  }
  const rest = ['must-have', 'rename', 'regenerate', 'duplicate', 'delete']
  const states: [string, object | null, string[]][] = [
    ['not exported', null, ['export']],
    ['being exported', { state: 'exporting', url: null }, ['export']],
    ['exported', { state: 'done', url: playlist }, ['open', 'update']],
    ['exported and then changed', { state: 'done', url: playlist, changed: true }, ['update', 'open']],
    ['half exported', { state: 'partial', url: playlist }, ['retry', 'open']],
  ]
  const row = (view: Awaited<ReturnType<typeof open>>['view']) =>
    view.findAll('[data-name-row] [data-set-action]').map((e) => e.attributes('data-set-action'))
  const menu = (view: Awaited<ReturnType<typeof open>>['view']) =>
    view.findAll('dialog [data-set-action]').map((e) => e.attributes('data-set-action'))

  it.each(states)('wide, %s: the main one in the row and the rest behind the dots', async (_, state, spotify) => {
    const { view } = await open([], [detail({ export: state })])

    expect(row(view)).toEqual(spotify.slice(0, 1))
    expect(menu(view)).toEqual([...spotify.slice(1), ...rest])
    expect(view.findAll('[data-set-action]')).toHaveLength(spotify.length + rest.length)
  })

  it.each(states)('narrow, %s: all behind the dots, the main one first and filled', async (_, state, spotify) => {
    narrow()
    const { view } = await open([], [detail({ export: state })])

    expect(row(view)).toEqual([])
    expect(menu(view)).toEqual([...spotify, ...rest])
    expect(view.findAll('dialog .btn-primary[data-set-action]').map((e) => e.attributes('data-set-action'))).toEqual(spotify.slice(0, 1))
  })

  it('leaves no other button that exports, regenerates, renames or deletes in the page', async () => {
    const { view } = await open([], [detail({ export: { state: 'partial', url: playlist } })])

    const loose = view
      .findAll('button, a')
      // A tab of the panel only shows what there is: it does nothing with the set.
      .filter((e) => !e.element.closest('dialog') && !e.attributes('data-set-action') && e.attributes('role') !== 'tab')
      .map((e) => e.text())
    expect(loose.filter((text) => /Exportar|Reintentar|Regenerar|Cambiar nombre|Borrar|Abrir lista/.test(text))).toEqual([])
  })

  it.each(['rename', 'regenerate', 'delete'])('closes the menu, opens %s and gives the focus back to the dots', async (action) => {
    const { view } = await open([])
    const dots = view.get('[data-set-menu]')
    expect(dots.attributes('aria-label')).toBe('Más acciones de la sesión')
    await dots.trigger('click')
    await flushPromises()
    const opened = () => view.findAll('dialog').filter((d) => (d.element as HTMLDialogElement).open)
    expect(opened()).toHaveLength(1)

    await view.get(`[data-set-action="${action}"]`).trigger('click')
    await flushPromises()
    expect(opened()).toHaveLength(1)
    expect(opened()[0]!.find(`[data-set-action="${action}"]`).exists()).toBe(false)
    await opened()[0]!.get('button[aria-label="Cerrar"]').trigger('click')

    expect(opened()).toHaveLength(0)
    expect(document.activeElement).toBe(dots.element)
  })

  it('says why it cannot regenerate, and does nothing', async () => {
    const pinned = { ...detail().phases[0]!, entries: [{ ...track(0), pinned: true }] }
    const { view } = await open([], [detail({ phases: [pinned] })])
    const item = view.get('[data-set-action="regenerate"]')

    expect(item.attributes('aria-disabled')).toBe('true')
    expect(view.get(`[id="${item.attributes('aria-describedby')}"]`).text()).toBe(
      'Todo está fijado: suelta alguna canción para regenerar.',
    )
    await item.trigger('click')
    expect(view.findAll('dialog').filter((d) => (d.element as HTMLDialogElement).open)).toHaveLength(0)
  })

  it('does not say everything is pinned when some of it is a must-have', async () => {
    const mixed = { ...detail().phases[0]!, entries: [{ ...track(0), pinned: true }, { ...track(1), mustHave: true }] }
    const { view } = await open([], [detail({ phases: [mixed] })])
    const item = view.get('[data-set-action="regenerate"]')

    expect(item.attributes('aria-disabled')).toBe('true')
    expect(view.get(`[id="${item.attributes('aria-describedby')}"]`).text()).toBe(
      'Todo está fijado o es imprescindible: suelta alguna canción fijada para regenerar.',
    )
  })

  it('narrow: after exporting, the focus is back on the dots', async () => {
    narrow()
    const page = await open([ok(true)])
    await page.click('[data-set-menu]')
    await page.click('[data-set-action="export"]')

    await page.submit()

    expect(document.activeElement).toBe(page.view.get('[data-set-menu]').element)
  })

  it('leaves the focus where it was taken while the export was on its way', async () => {
    let answer: (response: Response) => void = () => {}
    const page = await open([() => new Promise<Response>((resolve) => (answer = resolve)) as unknown as Response])
    await page.click('[data-set-action="export"]')
    await page.submit()
    const elsewhere = document.body.appendChild(document.createElement('button'))
    elsewhere.focus()

    answer(Response.json({ url: playlist, total: 2, created: true }))
    await flushPromises()

    expect(document.activeElement).toBe(elsewhere)
    elsewhere.remove()
  })

  it('has nothing to export without tracks', async () => {
    const empty = { ...detail().phases[0]!, entries: [gap] }
    const { view, action, sent } = await open([], [detail({ phases: [empty] })])

    expect(action('export').attributes('aria-disabled')).toBe('true')
    expect(action('export').attributes('aria-describedby')).toBe('nothing-to-export')
    await action('export').trigger('click')

    expect(view.findAll('dialog').filter((d) => (d.element as HTMLDialogElement).open)).toHaveLength(0)
    expect(sent).toEqual([])
  })

  it('shows in the row that it is exporting, and does not send twice', async () => {
    let answer: (response: Response) => void = () => {}
    const page = await open([() => new Promise<Response>((resolve) => (answer = resolve)) as unknown as Response])
    await page.click('[data-set-action="export"]')
    await page.submit()

    const primary = page.view.get('[data-primary]')
    expect(primary.attributes('aria-busy')).toBe('true')
    expect(primary.attributes('aria-disabled')).toBe('true')
    await primary.trigger('click')
    expect(page.sent).toHaveLength(1)
    answer(Response.json({ url: playlist, total: 2, created: true }))
    await flushPromises()

    expect(page.view.get('[data-primary]').text()).toBe('Abrir lista en Spotify')
  })

  it('closes into a spinner, then a check for 1.1 s, and rests; its name stays', async () => {
    let answer: (response: Response) => void = () => {}
    const page = await open([() => new Promise<Response>((resolve) => (answer = resolve)) as unknown as Response])
    const primary = () => page.view.get('[data-primary]')
    await page.click('[data-set-action="export"]')
    await page.submit()
    expect(primary().find('[data-spinner]').exists()).toBe(true)
    expect(primary().text()).toBe('Exportar a Spotify')

    vi.useFakeTimers()
    answer(Response.json({ url: playlist, total: 2, created: true }))
    await flushPromises()
    expect(primary().find('[data-check]').exists()).toBe(true)
    expect(primary().find('[data-spinner]').exists()).toBe(false)
    expect(primary().text()).toBe('Abrir lista en Spotify')
    expect(document.activeElement).toBe(primary().element)

    await vi.advanceTimersByTimeAsync(1099)
    expect(primary().find('[data-check]').exists()).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(primary().find('[data-check]').exists()).toBe(false)
    vi.useRealTimers()
  })

  it('goes back to rest, without a check, when the export fails', async () => {
    const page = await open([refuse(502, { reason: 'failed' })])
    await page.click('[data-set-action="export"]')
    await page.submit()

    const primary = page.view.get('[data-primary]')
    expect(primary.find('[data-check]').exists()).toBe(false)
    expect(primary.find('[data-spinner]').exists()).toBe(false)
    expect(primary.text()).toBe('Reintentar exportación')
  })
})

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
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    if (url === '/api/me') return Response.json({ role: 'member' })
    if (url === '/api/auth/login') return Response.json({ url: 'https://accounts.example/authorize' })
    if (url === `/api/sets/${id}/export`) {
      sent.push(JSON.parse(init.body as string))
      return answers.shift()!()
    }
    return Response.json(reads[Math.min(read++, reads.length - 1)])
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
  const link = () => view.find('[data-playlist]')
  const toast = () => view.find('[data-toast]')
  return { view, router, sent, click, submit, status, link, toast }
}

const ok = (created: boolean) => () => Response.json({ url: playlist, total: 2, created })
const refuse = (status: number, body: object, headers?: HeadersInit) => () => Response.json(body, { status, headers })

describe('exporting a set', () => {
  it('asks for the name, says gaps are left out, and shows the link to the playlist', async () => {
    const page = await open([ok(true)])
    await page.click('[data-export]')
    expect(page.view.text()).toContain('Se crea una lista privada con 2 canciones en este orden. El hueco no se exporta.')
    const input = page.view.find('#playlist-name')
    expect((input.element as HTMLInputElement).value).toBe('Friday')
    await input.setValue('  At home ')

    await page.submit()

    expect(page.sent).toEqual([{ name: 'At home' }])
    expect(page.toast().text()).toContain('«At home», privada, con 2 canciones.')
    expect(page.link().attributes('href')).toBe(playlist)
    expect(page.link().text()).toBe('Abrir en Spotify')
    expect(page.view.find('[data-export]').text()).toBe('Actualizar la lista')
    expect(document.activeElement).toBe(page.status().element)
  })

  it('does not send an empty name', async () => {
    const page = await open([])
    await page.click('[data-export]')
    await page.view.find('#playlist-name').setValue('  ')

    await page.submit()

    expect(page.sent).toEqual([])
    expect(page.view.text()).toContain('Escribe entre 1 y 60 caracteres.')
  })

  it('asks for confirmation before updating', async () => {
    const page = await open([ok(false)], [detail({ export: { state: 'done', url: playlist } })])
    await page.click('[data-export]')
    expect(page.sent).toEqual([])
    expect(page.view.text()).toContain('pasa a llamarse «Friday»')

    const confirm = page.view.findAll('dialog [data-confirm]').find((button) => button.text() === 'Actualizar la lista')!
    await confirm.trigger('click')
    await flushPromises()

    expect(page.sent).toEqual([{ confirmUpdate: true }])
    expect(page.toast().text()).toContain('Lista actualizada en Spotify')
  })

  it('offers another one when the playlist was deleted', async () => {
    const done = detail({ export: { state: 'done', url: playlist } })
    const page = await open([refuse(409, { error: 'playlist_gone' }), ok(true)], [done])
    await page.click('[data-export]')
    await page.view.findAll('dialog [data-confirm]').find((b) => b.text() === 'Actualizar la lista')!.trigger('click')
    await flushPromises()
    expect(page.status().text()).toContain('La lista ya no está en Spotify')
    expect(page.link().exists()).toBe(false)
    // Nothing offers to update what is not there, and the focus is on what says so.
    expect(page.view.find('[data-export]').exists()).toBe(false)
    expect(document.activeElement).toBe(page.status().element)
    expect(page.status().find('[data-create-another]').exists()).toBe(true)

    await page.click('[data-create-another]')

    expect(page.sent).toEqual([{ confirmUpdate: true }, { confirmUpdate: true, createNew: true }])
    expect(page.toast().text()).toContain('Lista creada en Spotify')
    expect(page.view.find('[data-export]').text()).toBe('Actualizar la lista')
    expect(document.activeElement).toBe(page.status().element)
  })

  it('explains a half export and tries again with the same name', async () => {
    const page = await open(
      [refuse(502, { error: 'export_partial', added: 0, total: 2 }), ok(false)],
      [detail(), detail({ export: { state: 'partial', url: playlist } })],
    )
    await page.click('[data-export]')
    await page.view.find('#playlist-name').setValue('At home')
    await page.submit()
    expect(page.status().text()).toContain('Solo hay confirmación de 0 de 2 canciones.')
    expect(page.view.get('[data-toast][role="alert"]').text()).toBe('Exportación a mediasVan 0 de 2. No se duplica.')
    expect(page.link().attributes('href')).toBe(playlist)

    await page.click('[data-retry]')

    expect(page.sent).toEqual([{ name: 'At home' }, { name: 'At home' }])
    expect(page.toast().text()).toContain('Lista actualizada en Spotify')
  })

  it('shows a half export left from before', async () => {
    const page = await open([ok(false)], [detail({ export: { state: 'partial', url: playlist } })])

    expect(page.status().text()).toContain('La exportación se quedó a medias')
    await page.click('[data-retry]')

    expect(page.sent).toEqual([{}])
  })

  it('asks before replacing a playlist the screen did not know of', async () => {
    const page = await open(
      [refuse(409, { error: 'confirm_update' }), ok(false)],
      [detail(), detail({ export: { state: 'done', url: playlist } })],
    )
    await page.click('[data-export]')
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
    await page.click('[data-export]')

    await page.submit()

    expect(page.status().text()).toContain('La lista está incompleta: solo hay confirmación de 100 de 120 canciones.')
  })

  it('keeps saying it is incomplete when trying again cannot even start', async () => {
    const page = await open(
      [refuse(429, { error: 'spotify_limit', quota: false }, { 'retry-after': '60' })],
      [detail({ export: { state: 'partial', url: playlist } })],
    )

    await page.click('[data-retry]')

    expect(page.status().text()).toContain('La lista está incompleta. No la cargues')
  })

  it('asks to sign in again and keeps the set on screen', async () => {
    const page = await open([refuse(403, { error: 'spotify_permission' })])
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {})
    await page.click('[data-export]')
    await page.submit()
    expect(page.status().text()).toContain('Tu sesión sigue guardada')
    expect(page.view.text()).toContain('Same title')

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
    await page.click('[data-export]')

    await page.submit()

    expect(page.status().text()).toContain(text)
    expect(document.activeElement).toBe(page.status().element)
  })
})

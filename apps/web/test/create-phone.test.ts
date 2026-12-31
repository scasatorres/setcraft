// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import App from '../src/App.vue'
import { createAppI18n } from '../src/i18n'
import { createAppRouter } from '../src/router'

const viewport = (width: number) => {
  // happy-dom only reports a change of a media query after a first resize has told it where it stands.
  window.dispatchEvent(new Event('resize'))
  ;(window as unknown as { happyDOM: { setViewport(v: object): void } }).happyDOM.setViewport({ width, height: 768 })
  window.dispatchEvent(new Event('resize'))
}

beforeEach(() => {
  localStorage.setItem('setcraft.locale', 'es')
  viewport(390)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  document.body.innerHTML = ''
  viewport(1024)
})

const ids = (letters: string) => [...letters].map((letter) => letter.repeat(22))
let sent: unknown[] = []

/** Only the network is replaced. Without `answer`, a set sent is never answered. */
async function open(artists = ids('abc'), answer?: () => Response) {
  sent = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    if (url === '/api/me') return Response.json({ role: 'member' })
    if (url.startsWith('/api/artists/reference/'))
      return Response.json({ artists: artists.map((id) => ({ id, name: 'Same name' })), initial: [] })
    if (url === '/api/sets' && init.method === 'POST') {
      sent.push(JSON.parse(init.body as string))
      return answer ? answer() : new Promise<Response>(() => {})
    }
    return Response.json({ artists: [{ id: 'n'.repeat(22), name: 'Nuevo' }] })
  })
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createAppRouter(createMemoryHistory())
  await router.push('/crear')
  const view = mount(App, { attachTo: document.body, global: { plugins: [pinia, router, createAppI18n()] } })
  await flushPromises()
  return view
}
type View = Awaited<ReturnType<typeof open>>

const press = async (view: View, selector: string) => {
  const target = view.get(selector)
  ;(target.element as HTMLElement).focus()
  await target.trigger('click')
  await flushPromises()
}
const sheet = (view: View) => view.get('dialog[aria-labelledby] h2').element.closest('dialog')!
const title = (view: View) => view.get('dialog[aria-labelledby] h2').text()
const submit = async (view: View) => {
  await view.get('form').trigger('submit')
  await flushPromises()
}

describe('creating a set on a phone', () => {
  it.each([
    ['[data-token="duration"]', 'Duración'],
    ['[data-token="profile"]', 'Perfil'],
    ['[data-token="bpm"]', 'BPM central'],
    ['[data-token="artists"]', 'Artistas de referencia'],
    ['[data-token="popularity"]', 'Popularidad'],
    ['[data-tape="rise"]', 'Subida'],
  ])('opens a sheet from %s, takes the focus to its title and gives it back on closing', async (from, name) => {
    const view = await open()
    expect(sheet(view).open).toBe(false)
    expect(view.get(from).attributes('aria-expanded')).toBe('false')

    await press(view, from)

    expect(sheet(view).open).toBe(true)
    expect(title(view)).toBe(name)
    expect(document.activeElement?.textContent?.trim()).toBe(name)
    expect(view.get(from).attributes('aria-expanded')).toBe('true')

    await press(view, '[data-sheet-close]')

    expect(sheet(view).open).toBe(false)
    expect(document.activeElement).toBe(view.get(from).element)
  })

  it('stays open when the close of a sheet just shut arrives after it opened again', async () => {
    const view = await open()
    await press(view, '[data-token="bpm"]')

    // A browser sends `close` some time after closing: here it lands on the sheet already reopened.
    await view.get('dialog[aria-labelledby]').trigger('close')

    expect(sheet(view).open).toBe(true)
    expect(view.get('[data-token="bpm"]').attributes('aria-expanded')).toBe('true')
  })

  it('locks the height its content has on opening, anew on a resize, but not for the artists', async () => {
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(297)
    const view = await open()
    const panel = () => sheet(view).firstElementChild as HTMLElement

    await press(view, '[data-token="duration"]')
    expect(panel().style.height).toBe('297px')

    height.mockReturnValue(250)
    window.dispatchEvent(new Event('resize'))
    expect(panel().style.height).toBe('250px')

    await press(view, '[data-sheet-close]')
    await press(view, '[data-token="artists"]')
    expect(panel().style.height).toBe('')
    height.mockRestore()
  })

  it('brings an error that comes up in an open sheet into view', async () => {
    const view = await open()
    await press(view, '[data-token="duration"]')
    const seen: (string | null)[] = []
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      seen.push(this.textContent)
    })

    await view.get('#duration').setValue('5')
    await flushPromises()

    expect(seen).toContain('Entre 20 y 240 minutos.')
    scroll.mockRestore()
  })

  it('says popularity in a second sentence, and a phase in a row with its BPM and minutes', async () => {
    const view = await open()

    expect(view.get('[data-token="popularity"]').element.closest('p')!.textContent!.replace(/\s+/g, ' ').trim()).toBe(
      'Y sin imprescindibles , popularidad Popularidad: media',
    )
    expect(view.findAll('[data-tape]').map((button) => button.element.closest('li')!.textContent!.replace(/\s+/g, ' ').trim())[0]).toMatch(/^Calentamiento\s*\d+ a \d+ BPM\s*12 min$/)
    expect(view.findAll('[data-tape]')).toHaveLength(5)
  })

  it('sends the same request as on a desktop', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-25T12:00:00'))
    const bodies: unknown[] = []
    for (const width of [390, 1280]) {
      viewport(width)
      const view = await open()
      await submit(view)
      bodies.push(sent[0])
      view.unmount()
    }

    expect(bodies[0]).toEqual(bodies[1])
    expect(bodies[0]).toMatchObject({ profile: 'house', duration: 60, name: 'House, 25 dic', artistIds: ids('abc') })
  })

  it('with fewer than 3 artists, sends nothing: opens their sheet with the search focused and says why inside it', async () => {
    const view = await open(ids('ab'))

    await submit(view)

    expect(sent).toEqual([])
    expect(sheet(view).open).toBe(true)
    expect(title(view)).toBe('Artistas de referencia')
    expect(document.activeElement?.id).toBe('artist-search')
    expect(sheet(view).querySelector('[data-toast]')!.textContent).toContain('Elige al menos 3 artistas')

    await press(view, '[data-sheet-close]')

    expect(sheet(view).querySelector('[data-toast]')).toBeNull()
  })

  it('leaves a searched field with Escape, keeping the sheet for the next one', async () => {
    const view = await open()
    await press(view, '[data-token="artists"]')
    const field = view.get('#artist-search')
    await field.setValue('nue')
    await field.trigger('keydown.enter')
    await flushPromises()
    expect(view.get('[data-results]').text()).toContain('Nuevo')

    const first = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
    field.element.dispatchEvent(first)
    await flushPromises()

    expect(first.defaultPrevented).toBe(true)
    expect((field.element as HTMLInputElement).value).toBe('')
    expect(view.get('[data-results]').text()).toBe('')

    const second = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
    field.element.dispatchEvent(second)
    expect(second.defaultPrevented).toBe(false)
  })

  it('takes the floating results away when the focus goes to what they cover', async () => {
    const view = await open()
    await press(view, '[data-token="artists"]')
    await view.get('#artist-search').setValue('nue')
    await view.get('#artist-search').trigger('keydown.enter')
    await flushPromises()

    const remove = view.get('[data-remove]').element
    view.get('#artist-search').element.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: remove }))
    await flushPromises()

    expect(view.get('[data-results]').text()).toBe('')
  })

  it('keeps a search when the window crosses the breakpoint, as a tablet being turned', async () => {
    viewport(1280)
    const view = await open()
    await view.get('#artist-search').setValue('nue')
    await view.get('#artist-search').trigger('keydown.enter')
    await flushPromises()

    viewport(390)
    await flushPromises()

    const dialog = sheet(view)
    expect(dialog.contains(view.get('#artist-search').element)).toBe(true)
    expect((view.get('#artist-search').element as HTMLInputElement).value).toBe('nue')
    expect(view.get('[data-results]').text()).toContain('Nuevo')

    viewport(1280)
    await flushPromises()

    expect(dialog.contains(view.get('#artist-search').element)).toBe(false)
    expect((view.get('#artist-search').element as HTMLInputElement).value).toBe('nue')
  })

  it('keeps the floating results while the focus goes to what they do not cover, so nothing moves under a tap', async () => {
    const view = await open()
    await press(view, '[data-token="artists"]')
    await view.get('#artist-search').setValue('nue')
    await view.get('#artist-search').trigger('keydown.enter')
    await flushPromises()

    const close = view.get('[data-sheet-close]').element
    view.get('#artist-search').element.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: close }))
    await flushPromises()

    expect(view.get('[data-results]').text()).toContain('Nuevo')
  })

  it('says once why the last phase stays, in its sheet', async () => {
    const view = await open()
    for (const [key, name] of [['warm', 'Calentamiento'], ['rise', 'Subida'], ['known', 'Reconocibles'], ['close', 'Cierre']]) {
      await press(view, `[data-tape="${key}"]`)
      await press(view, `[aria-label="Quitar la fase ${name}"]`)
    }

    await press(view, '[data-tape="peak"]')

    expect(view.text().split('La última fase no se puede quitar.')).toHaveLength(2)
  })

  it('turns the button into a spinner that keeps its name while the set is created', async () => {
    const view = await open()

    await submit(view)

    const button = view.get('button[type="submit"]')
    expect(button.text()).toBe('Crear sesión')
    expect(button.attributes('aria-busy')).toBe('true')
    expect(button.find('[data-spinner]').exists()).toBe(true)
    expect(view.text()).toContain('Creando tu sesión…')
    await submit(view)
    expect(sent).toHaveLength(1)
  })

  it('says it does not know whether the set was created when the answer is lost', async () => {
    const view = await open(ids('abc'), () => {
      throw new TypeError('Failed to fetch')
    })

    await submit(view)

    expect(view.get('[data-notices]').text()).toContain('No sabemos si se ha creado')
    expect(view.get('button[type="submit"]').attributes('aria-busy')).toBe('false')
  })

  it('removes a phase from its sheet, closing it, and brings it back from the button left', async () => {
    const view = await open()
    await press(view, '[data-tape="rise"]')

    await press(view, '[aria-label="Quitar la fase Subida"]')

    expect(sheet(view).open).toBe(false)
    expect(document.activeElement).toBe(view.get('[data-restore="rise"]').element)

    await press(view, '[data-restore="rise"]')

    expect(document.activeElement).toBe(view.get('[data-tape="rise"]').element)
    expect(sheet(view).open).toBe(false)
  })

  it('opens the sheet of a wrong value on creating, with the focus in it', async () => {
    const view = await open()
    await view.get('#per-track').setValue('muchos')

    await submit(view)

    expect(sent).toEqual([])
    expect(title(view)).toBe('Duración')
    expect(document.activeElement?.id).toBe('per-track')
  })
})

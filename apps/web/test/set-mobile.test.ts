// @vitest-environment happy-dom
// The set on a phone: its two pages, the steps of the history and the song deck.
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createWebHistory } from 'vue-router'
import App from '../src/App.vue'
import { createAppI18n } from '../src/i18n'
import { createAppRouter } from '../src/router'
import { useToastsStore } from '../src/stores/toasts'

const id = '00000000-0000-4000-8000-000000000001'
const set = `/sesiones/${id}`
const entryId = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const track = (n: number, over: object = {}) => ({
  type: 'track',
  id: entryId(n),
  pinned: false,
  position: n,
  // Two songs with the same title: they are told apart by their id.
  title: 'Same title',
  artists: ['One'],
  bpm: 126,
  camelot: '8A',
  energy: 0.5,
  url: `https://open.spotify.com/track/t${n}`,
  transition: null,
  ...over,
})
const gap = { type: 'gap', id: entryId(3), position: 3, reason: 'used', bpmFrom: 124, bpmTo: 128 }
const made = (warned: boolean) => ({
  id,
  name: 'House, 25 dic',
  profile: 'house',
  duration: 60,
  bpm: 126,
  createdAt: '2026-12-25T10:00:00.000Z',
  revision: 0,
  askedDuration: 60,
  missingArtists: [],
  settings: { allowRepeated: false },
  trackMinutes: 4,
  referenceArtists: [],
  phases: [
    {
      key: 'warm',
      minutes: 12,
      bpmFrom: 121,
      bpmTo: 123,
      entries: [
        track(0),
        track(1, warned ? { bpm: 131, transition: { percent: 4, from: '8A', to: '10A', warnings: ['bpm', 'key'] } } : {}),
      ],
    },
    { key: 'rise', minutes: 12, bpmFrom: 123, bpmTo: 126, entries: [track(2), ...(warned ? [gap] : [])] },
  ],
})

// A mounted app left behind would still answer to the history and the window of the next test.
enableAutoUnmount(afterEach)

beforeEach(() => {
  localStorage.setItem('setcraft.locale', 'es')
})
afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

/** What the browser takes to go back or forward. */
async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 20))
  await flushPromises()
}

async function open({ wide = false, warned = true, from = '/' as string | null, path = set } = {}) {
  let isWide = wide
  const onWidth = new Set<() => void>()
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return query.includes('64rem') && isWide
    },
    addEventListener(_: string, listener: () => void) {
      if (query === '(min-width: 64rem)') onWidth.add(listener)
    },
    removeEventListener(_: string, listener: () => void) {
      onWidth.delete(listener)
    },
  }))
  let answer: object = made(warned)
  let held = false
  let over = false
  vi.stubGlobal('fetch', async (url: string) => {
    if (held && url === '/api/me') return new Promise<Response>(() => {})
    if (over && url === '/api/me') return Response.json({ error: 'session_expired' }, { status: 401 })
    return Response.json(url === '/api/me' ? { role: 'member' } : url === '/api/sets' ? { sets: [] } : answer)
  })
  const pinia = createPinia()
  setActivePinia(pinia)
  window.history.replaceState(null, '', from ?? path)
  const router = createAppRouter(createWebHistory())
  await router.push(from ?? path)
  if (from) await router.push(path)
  const view = mount(App, { attachTo: document.body, global: { plugins: [pinia, router, createAppI18n()] } })
  await settle()

  const $ = (selector: string) => document.querySelector<HTMLElement>(selector)
  const url = () => router.currentRoute.value.fullPath
  const click = async (selector: string) => {
    $(selector)!.focus()
    $(selector)!.click()
    await settle()
  }
  const back = async () => {
    router.back()
    await settle()
  }
  const key = async (selector: string, name: string) => {
    $(selector)!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }))
    await settle()
  }
  const openSong = (n: number) => click(`[data-entry="${entryId(n)}"] [data-action="open"]`)
  const shows = (page: 'fases' | 'analisis') => $(`[data-only="${page}"]`)!.style.display !== 'none'
  const resize = async (to: 'wide' | 'phone') => {
    isWide = to === 'wide'
    onWidth.forEach((listener) => listener())
    await settle()
  }
  /** What the server says from now on. */
  const answers = (next: object) => (answer = next)
  /** From now on the server does not answer about the session. */
  const holdSession = () => (held = true)
  /** From now on the session is over. */
  const endSession = () => (over = true)
  return { view, router, pinia, $, url, click, back, key, openSong, shows, resize, answers, holdSession, endSession }
}

const song = (n: number) => `${set}?cancion=${entryId(n)}`
const opened = () => [...document.querySelectorAll('article[data-detail]')].map((a) => a.getAttribute('data-detail'))
const go = (page: 'fases' | 'analisis') => `[data-go="${page}"]`
const warning = `[data-summary] [data-review="${entryId(1)}"]`

describe('the pages of a set on a phone', () => {
  it('has a bar with both, what is left to review and the current one marked', async () => {
    const { $, shows, click, url, back } = await open()

    expect($('[data-bar]')!.getAttribute('aria-label')).toBe('Páginas de la sesión')
    expect($(go('fases'))!.getAttribute('aria-label')).toBe('Fases y canciones')
    expect($(go('fases'))!.getAttribute('aria-current')).toBe('page')
    const items = document.querySelectorAll('[data-summary] [data-review]').length
    expect(items).toBeGreaterThan(0)
    expect($(go('analisis'))!.getAttribute('aria-label')).toBe(`Análisis, ${items} por revisar`)
    expect($('[data-badge]')!.textContent).toBe(String(items))
    expect([shows('fases'), shows('analisis')]).toEqual([true, false])

    await click(go('analisis'))

    expect(url()).toBe(`${set}/analisis`)
    expect($(go('analisis'))!.getAttribute('aria-current')).toBe('page')
    expect([shows('fases'), shows('analisis')]).toEqual([false, true])
    expect($('[data-announcement]')!.textContent).toBe('Análisis de la sesión')
    expect(document.title).toBe('House, 25 dic | setcraft')

    await back()

    expect(url()).toBe(set)
    expect(shows('fases')).toBe(true)
    await back()
    expect(url()).toBe('/')
  })

  it('has no counter with nothing to review', async () => {
    const { $ } = await open({ warned: false })

    expect($('[data-badge]')).toBeNull()
    expect($(go('analisis'))!.getAttribute('aria-label')).toBe('Análisis')
  })

  it('goes back one step from the analysis with its own link', async () => {
    const { click, url, back } = await open()

    await click(go('analisis'))
    await click(go('fases'))
    expect(url()).toBe(set)

    await back()
    expect(url()).toBe('/')
  })

  it('opens on the analysis by its address, and its songs take its place', async () => {
    const { shows, click, url, back } = await open({ path: `${set}/analisis` })

    expect(shows('analisis')).toBe(true)
    await click(go('fases'))
    expect(url()).toBe(set)
    await back()
    expect(url()).toBe('/')
  })

  it('has neither bar nor back arrow nor steps of its own on a wide screen', async () => {
    const { $, url, openSong } = await open({ wide: true })

    await openSong(0)

    expect(opened()).toEqual([entryId(0)])
    expect(url()).toBe(set)
    expect($('[data-bar]')).toBeNull()
    expect($('[data-back]')).toBeNull()
    expect($('[data-deck]')).toBeNull()
  })
})

describe('the song deck', () => {
  it('opens in the phase, with its place and close in the header, and "back" closes it', async () => {
    const { $, url, openSong, back } = await open()

    await openSong(1)

    expect(url()).toBe(song(1))
    expect(opened()).toEqual([entryId(1)])
    expect($('[data-deck]')!.getAttribute('aria-label')).toBe('Canción 2 de 4. Desliza o usa las flechas')
    expect($('[data-deck]')!.getAttribute('aria-roledescription')).toBe('carrusel')
    expect($('[data-deck-head]')!.textContent).toContain('2 de 4')
    expect($('[data-deck-head] [data-action="close"]')!.getAttribute('aria-label')).toBe('Cerrar la canción')
    // The neighbours peek without being reached.
    expect(document.querySelectorAll('[data-deck-side][inert][aria-hidden="true"]')).toHaveLength(2)
    expect($('[data-detail] [data-action="more"]')).not.toBeNull()
    expect(document.activeElement).toBe($('[data-detail] h2'))

    await back()

    expect(url()).toBe(set)
    expect(opened()).toEqual([])
    expect(document.activeElement).toBe($(`[data-entry="${entryId(1)}"] [data-action="open"]`))
  })

  it('changes song with its buttons and the arrows without adding steps', async () => {
    const { $, url, openSong, click, key, back } = await open()

    await openSong(0)
    expect($('[data-deck-step="-1"]')!.hasAttribute('disabled')).toBe(true)
    await click('[data-deck-step="1"]')

    expect(url()).toBe(song(1))
    expect(opened()).toEqual([entryId(1)])
    expect(document.activeElement).toBe($('[data-deck-step="1"]'))

    await key('[data-deck-step="1"]', 'ArrowRight')
    expect(url()).toBe(song(2))
    await key('[data-detail] h2', 'ArrowLeft')
    expect(url()).toBe(song(1))

    await back()
    expect(url()).toBe(set)
    await back()
    expect(url()).toBe('/')
  })

  it.each([
    ['its close', '[data-deck-head] [data-action="close"]', null],
    ['Escape on the card', '[data-detail] h2', 'Escape'],
    ['Escape on a button of the deck', '[data-deck-step="1"]', 'Escape'],
  ])('gives back its step on closing with %s', async (_, selector, name) => {
    const { url, openSong, click, key, back } = await open()

    await openSong(0)
    await (name ? key(selector, name) : click(selector))

    expect(url()).toBe(set)
    expect(opened()).toEqual([])
    await back()
    expect(url()).toBe('/')
  })

  it('opens the song of the address', async () => {
    const { url, click } = await open({ path: song(2) })

    expect(opened()).toEqual([entryId(2)])
    await click('[data-deck-head] [data-action="close"]')
    expect(url()).toBe(set)
  })

  it('follows a swipe, leaving the edges to the system', async () => {
    const { $, url, openSong } = await open()
    await openSong(1)
    const swipe = async (from: number, to: number) => {
      for (const [type, x] of [['pointerdown', from], ['pointermove', to], ['pointerup', to]] as const) {
        $('[data-deck]')!.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: 100, pointerId: 1, bubbles: true }))
      }
      await settle()
    }

    await swipe(10, 300)
    expect(url()).toBe(song(1))
    await swipe(300, 100)
    expect(url()).toBe(song(2))
    await swipe(100, 300)
    expect(url()).toBe(song(1))
  })

  it('adds no step when a phase is opened, and closes the song of another', async () => {
    const { url, openSong, click, back } = await open()

    await openSong(0)
    await click('[data-phase-card="1"] [data-phase-head]')

    expect(url()).toBe(set)
    expect(opened()).toEqual([])
    await back()
    expect(url()).toBe('/')
  })

  it('gives its place to the analysis page, without piling up steps', async () => {
    const { url, openSong, click, back } = await open()

    await openSong(0)
    await click(go('analisis'))

    expect(url()).toBe(`${set}/analisis`)
    expect(opened()).toEqual([])
    await back()
    expect(url()).toBe(set)
    await back()
    expect(url()).toBe('/')
  })
})

describe('the song deck with a slow server', () => {
  const graph = '[role="slider"][aria-valuemax="4"]'

  it('stays closed with Escape right after opening it from the graph', async () => {
    const { $, url, key, holdSession } = await open()
    holdSession()
    $(graph)!.focus()

    await key(graph, 'Enter')
    expect(url()).toBe(song(0))
    await key(graph, 'Escape')

    expect(opened()).toEqual([])
    expect(url()).toBe(set)
  })

  it('does not leave the focus on the page while changing song with its button', async () => {
    const { $, url, click, openSong, holdSession } = await open()
    await openSong(0)
    holdSession()

    await click('[data-deck-step="1"]')

    expect(url()).toBe(song(1))
    expect(opened()).toEqual([entryId(1)])
    expect(document.activeElement).toBe($('[data-deck-step="1"]'))
  })
})

describe('the song deck with the session over', () => {
  it('goes to the access screen after opening a song', async () => {
    const { url, openSong, endSession } = await open()
    endSession()

    await openSong(0)
    await flushPromises()

    expect(url()).toBe('/entrar')
  })
})

describe('from a warning of the analysis', () => {
  it('shows the song and comes back with "Volver a Análisis" to what was pressed', async () => {
    const { $, url, click, shows } = await open()
    await click(go('analisis'))

    await click(warning)

    expect(url()).toBe(song(1))
    expect(shows('fases')).toBe(true)
    expect(document.activeElement).toBe($('[data-detail] h2'))
    expect($('[data-to-analysis]')!.textContent!.trim()).toBe('Volver a Análisis')

    await click('[data-to-analysis]')

    expect(url()).toBe(`${set}/analisis`)
    expect($('[data-to-analysis]')).toBeNull()
    expect(document.activeElement).toBe($(warning))
  })

  it('comes back too on closing the song', async () => {
    const { $, url, click, back } = await open()
    await click(go('analisis'))
    await click(warning)

    await click('[data-deck-head] [data-action="close"]')

    expect(url()).toBe(`${set}/analisis`)
    expect(document.activeElement).toBe($(warning))
    await back()
    expect(url()).toBe(set)
  })

  it('goes to the card of a gap, a step from the analysis', async () => {
    const { $, url, click, back } = await open()
    await click(go('analisis'))

    await click(`[data-summary] [data-review="${entryId(3)}"]`)

    expect(url()).toBe(set)
    expect(document.activeElement!.closest('[data-entry]')!.getAttribute('data-entry')).toBe(entryId(3))
    expect($('[data-to-analysis]')).not.toBeNull()
    await back()
    expect(url()).toBe(`${set}/analisis`)
  })
})

describe('a song of a warning closed by something else', () => {
  async function fromWarning() {
    const page = await open()
    await page.click(go('analisis'))
    await page.click(warning)
    return page
  }

  it('stays on the songs when another phase is opened, with the analysis still behind', async () => {
    const { url, click, back } = await fromWarning()

    await click('[data-phase-card="1"] [data-phase-head]')

    expect(url()).toBe(set)
    expect(opened()).toEqual([])
    await back()
    expect(url()).toBe(`${set}/analisis`)
    await back()
    expect(url()).toBe(set)
    await back()
    expect(url()).toBe('/')
  })

  it('stays on the songs when the song is removed', async () => {
    const { url, click, back, answers } = await fromWarning()
    const next = made(true)
    next.phases[0]!.entries.splice(1, 1)
    answers({ ...next, revision: 1 })

    await click('[data-detail] [data-action="more"]')
    const remove = [...document.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Quitar de esta sesión')!
    remove.click()
    await settle()

    expect(opened()).toEqual([])
    expect(url()).toBe(set)
    await back()
    expect(url()).toBe(`${set}/analisis`)
  })
})

describe('widening and narrowing', () => {
  it('does not pile up steps with a song open', async () => {
    const { url, openSong, back, resize } = await open()
    await openSong(0)

    for (let i = 0; i < 3; i++) {
      await resize('wide')
      expect(url()).toBe(set)
      expect(opened()).toEqual([entryId(0)])
      await resize('phone')
      expect(url()).toBe(song(0))
    }

    await back()
    expect(url()).toBe(set)
    expect(opened()).toEqual([])
    await back()
    expect(url()).toBe('/')
  })

  it.each([
    ['the analysis', [go('analisis')]],
    ['a song of a warning', [go('analisis'), warning]],
    ['a gap of the analysis', [go('analisis'), `[data-summary] [data-review="${entryId(3)}"]`]],
  ])('undoes the steps of %s', async (_, presses) => {
    const { url, click, back, resize } = await open()
    for (const press of presses) await click(press)

    await resize('wide')

    expect(url()).toBe(set)
    await back()
    expect(url()).toBe('/')
  })

  it('takes the place of an analysis reached by a link', async () => {
    const { url, back, resize } = await open({ path: `${set}/analisis` })

    await resize('wide')

    expect(url()).toBe(set)
    await back()
    expect(url()).toBe('/')
  })
})

describe('Escape on the cross of the deck', () => {
  const cross = '[data-deck-head] [data-action="close"]'

  it('closes the song', async () => {
    const { url, openSong, key } = await open()
    await openSong(0)

    await key(cross, 'Escape')

    expect(url()).toBe(set)
  })

  it('takes a notification away first, and leaves the song', async () => {
    const { url, openSong, key, pinia } = await open()
    await openSong(0)
    useToastsStore(pinia).notify({ kind: 'done', text: 'Hecho' })

    await key(cross, 'Escape')

    expect(useToastsStore(pinia).current).toBeNull()
    expect(url()).toBe(song(0))
  })

  it.each(['altKey', 'ctrlKey', 'metaKey', 'shiftKey'])('does nothing with %s', async (modifier) => {
    const { $, url, openSong } = await open()
    await openSong(0)

    $(cross)!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', [modifier]: true, bubbles: true, cancelable: true }))
    await settle()

    expect(url()).toBe(song(0))
  })
})

describe('after a swipe', () => {
  it('still answers to the keyboard, and swallows the press of the pointer', async () => {
    const { $, url, openSong } = await open()
    await openSong(0)
    // Towards where there is no song: the card stays, with what it knows of the swipe.
    const swipe = async () => {
      for (const [type, x] of [['pointerdown', 100], ['pointermove', 300], ['pointerup', 300]] as const) {
        $('[data-deck]')!.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: 100, pointerId: 1, bubbles: true }))
      }
      await settle()
    }
    const press = async (detail: number) => {
      $('[data-deck-step="1"]')!.dispatchEvent(new MouseEvent('click', { detail, bubbles: true, cancelable: true }))
      await settle()
    }

    await swipe()
    await press(1)
    expect(url()).toBe(song(0))

    await swipe()
    await press(0)
    expect(url()).toBe(song(1))
  })
})

describe('a dialog as a bottom sheet', () => {
  it('keeps its foot clear of the home indicator', async () => {
    const { $, openSong, click } = await open()
    await openSong(0)

    await click('[data-detail] [data-action="more"]')

    expect($('[data-correct]')!.closest('dialog > div')!.classList).toContain('pb-[max(var(--sp-20),env(safe-area-inset-bottom))]')
  })
})

describe('the back arrow', () => {
  it.each([
    ['the set', null],
    ['a song', entryId(0)],
  ])('goes to the list from %s, undoing the steps of the set', async (_, entry) => {
    const { $, url, click, openSong } = await open()
    if (entry) await openSong(0)
    const before = window.history.state.position

    expect($('[data-back]')!.getAttribute('aria-label')).toBe('Volver a Sesiones')
    await click('[data-back]')

    expect(url()).toBe('/')
    expect(window.history.state.position).toBeLessThan(before)
    expect(window.history.state.position).toBe(before - (entry ? 2 : 1))
  })

  it.each([
    ['the set', false],
    ['the analysis', true],
  ])('takes the place of the set when it was reached by a link, from %s', async (_, analysis) => {
    const { url, click } = await open({ from: null })
    const start = window.history.state.position
    if (analysis) await click(go('analisis'))

    await click('[data-back]')

    expect(url()).toBe('/')
    expect(window.history.state.position).toBe(start)
  })
})

describe('the tabs of the panel on a phone', () => {
  it('are also changed with a swipe', async () => {
    const { $, click } = await open({ path: `${set}/analisis` })
    const chosen = () => $('[data-summary] [aria-selected="true"]')!.getAttribute('data-tab')
    const swipe = async (from: number, to: number) => {
      for (const [type, x] of [['pointerdown', from], ['pointermove', to], ['pointerup', to]] as const) {
        $('[data-pages]')!.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: 100, pointerId: 1, bubbles: true }))
      }
      await settle()
    }

    await swipe(100, 300)
    expect(chosen()).toBe('review')
    await swipe(300, 100)
    expect(chosen()).toBe('tempo')
    await click('[data-tab="artists"]')
    await swipe(100, 300)
    expect(chosen()).toBe('keys')
  })
})

// happy-dom lays nothing out: the boxes that are measured are given their place.
describe('the measures of the page on a phone', () => {
  afterEach(() => vi.restoreAllMocks())

  /** Where each box is, by what selects it, in a screen of 800px of height. */
  function layOut(boxes: Record<string, [top: number, bottom: number]>) {
    vi.stubGlobal('innerHeight', 800)
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const [top, bottom] = Object.entries(boxes).find(([selector]) => this.matches(selector))?.[1] ?? [0, 0]
      return new DOMRect(0, top, 300, bottom - top)
    })
    return vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  }
  const list = '[data-only="fases"][aria-label]'

  it('gives the phases what is left of the first screen', async () => {
    layOut({ [list]: [400, 600] })
    const { $ } = await open()

    // 800 of screen, less 400 above the list, 65 of the bottom bar and 8 of air.
    expect($(list)!.style.minHeight).toBe('327px')
  })

  it('leaves them alone on a wide screen', async () => {
    layOut({ [list]: [400, 600] })
    const { view } = await open({ wide: true })

    expect(view.get(list).attributes('style')).toBeUndefined()
  })

  it.each([
    ['under the bottom bar', [500, 900], 436],
    ['under what stays at the top', [20, 300], 0],
  ] as const)('brings an opened phase into sight when it is %s', async (_, at, to) => {
    const scrollTo = layOut({ '[data-phase-card="1"]': [...at] })
    const { click } = await open()
    scrollTo.mockClear()

    await click('[data-phase-card="1"] [data-phase-head]')

    // Under the strip of 60px of the graph, with 4px of air.
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ top: to, behavior: 'smooth' })
  })

  it('does not scroll to what is already all in sight', async () => {
    const scrollTo = layOut({ '[data-phase-card]': [200, 600] })
    const { click, openSong } = await open()
    scrollTo.mockClear()

    await openSong(0)
    await click('[data-phase-card="1"] [data-phase-head]')

    expect(scrollTo).not.toHaveBeenCalled()
  })

  it('brings the phase of an opened song into sight', async () => {
    const scrollTo = layOut({ '[data-phase-card="0"]': [500, 900] })
    const { openSong } = await open()
    scrollTo.mockClear()

    await openSong(0)

    expect(scrollTo).toHaveBeenCalledWith({ top: 436, behavior: 'smooth' })
  })
})

describe('what comes in on the screen of a set', () => {
  const entering = (selector: string) => document.querySelector(selector)!.hasAttribute('data-enter')
  const over = async (selector: string) => {
    document.querySelector(selector)!.dispatchEvent(new Event('animationend'))
    await settle()
  }
  const list = (phase: number) => `[data-phase-card="${phase}"] ol`

  it('the tabs, and the list of a phase as it is opened, not the one open from the start', async () => {
    const { click } = await open({ wide: true })
    expect(entering('[data-summary]')).toBe(true)
    expect(entering(list(0))).toBe(false)

    await click('[data-phase-card="1"] [data-phase-head]')
    expect(entering(list(1))).toBe(true)
  })

  it('beside the list, each song opened; closing it brings nothing in again', async () => {
    const { openSong, click } = await open({ wide: true })
    await over('[data-summary]')

    await openSong(0)
    expect(entering('[data-detail]')).toBe(true)
    await over('[data-detail]')
    await openSong(1)
    expect(entering('[data-detail]')).toBe(true)

    await click('[data-detail] [data-action="close"]')
    expect(entering('[data-summary]')).toBe(false)
  })

  it('not the song of the deck of a phone', async () => {
    const { openSong } = await open()
    await openSong(0)

    expect(entering('[data-detail]')).toBe(false)
  })

  it('what a dialog holds, after its sheet', async () => {
    const { click } = await open({ wide: true })
    await click('[data-set-menu]')

    const held = [...document.querySelectorAll<HTMLElement>('dialog[open] > .glass-strip > *')]
    expect(held.map((child) => child.style.getPropertyValue('--d'))).toEqual(['90ms', '90ms'])
    expect(held.every((child) => child.hasAttribute('data-enter'))).toBe(true)
  })
})

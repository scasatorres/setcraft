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
  viewport(1280)
})
afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
  viewport(1024)
})

/** Two tracks with the same title: only their IDs tell them apart. */
const FOUND = ['a', 'b'].map((letter) => ({ id: letter.repeat(22), title: 'Same title', artists: [`Artist ${letter}`] }))
let sent: { mustHaveIds?: string[] }[] = []

/** Only the network is replaced; a set sent is never answered. */
async function open({ search, add }: { search?: () => Response; add?: (id: string) => Response | Promise<Response> } = {}) {
  sent = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    if (url === '/api/me') return Response.json({ role: 'member' })
    if (url.startsWith('/api/artists/reference/')) {
      return Response.json({ artists: ['x', 'y', 'z'].map((l) => ({ id: l.repeat(22), name: l })), initial: [] })
    }
    if (url.startsWith('/api/tracks?')) return search ? search() : Response.json({ tracks: FOUND })
    if (url === '/api/tracks') {
      const { id } = JSON.parse(init.body as string) as { id: string }
      return add ? add(id) : Response.json(FOUND.find((track) => track.id === id))
    }
    if (url === '/api/sets' && init.method === 'POST') sent.push(JSON.parse(init.body as string))
    return new Promise<Response>(() => {})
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

const token = (view: View) => view.get('[data-token="mustHaves"]').text().replace(/\s+/g, ' ')
const panel = (view: View) => view.get('#editor-mustHaves')
async function search(view: View, text = 'same') {
  await view.get('#track-search').setValue(text)
  await view.get('#track-search').trigger('keydown', { key: 'Enter' })
  await flushPromises()
}
async function add(view: View, index: number) {
  await view.findAll('[data-add]')[index]!.trigger('click')
  await flushPromises()
}
const submit = async (view: View) => {
  await view.get('form').trigger('submit')
  await flushPromises()
}

describe('choosing tracks that must be in the set', () => {
  it('adds and removes them, counting in the token, and sends their IDs', async () => {
    const view = await open()
    expect(token(view)).toBe('sin imprescindibles')

    await search(view)
    expect(panel(view).get('a').attributes('href')).toBe(`https://open.spotify.com/track/${FOUND[0]!.id}`)
    expect(panel(view).findAll('li a').length).toBeGreaterThan(1)
    expect(panel(view).findAll('[data-spotify-logo]')).toHaveLength(1)
    await add(view, 0)
    expect(token(view)).toBe('1 imprescindible')
    await add(view, 1)
    expect(token(view)).toBe('2 imprescindibles')
    await panel(view).findAll('[data-remove]')[0]!.trigger('click')
    await flushPromises()
    expect(token(view)).toBe('1 imprescindible')
    expect(document.activeElement).toBe(panel(view).get('[data-remove]').element)

    await submit(view)

    expect(sent[0]!.mustHaveIds).toEqual([FOUND[1]!.id])
  })

  it('writes them in English', async () => {
    localStorage.setItem('setcraft.locale', 'en')
    const view = await open()

    await search(view)
    await add(view, 0)

    expect(token(view)).toBe('1 must-have')
  })

  it('has its own sentence and sheet on a phone', async () => {
    viewport(390)
    const view = await open()

    await view.get('[data-token="mustHaves"]').trigger('click')
    await flushPromises()

    expect(view.get('[data-token="mustHaves"]').element.closest('p')!.textContent).toContain('popularidad')
    expect(view.get('dialog[aria-labelledby] h2').text()).toBe('Imprescindibles')
  })

  it('says a track has no data and does not add it', async () => {
    const view = await open({ add: () => Response.json({ error: 'track_without_data' }, { status: 422 }) })

    await search(view)
    await add(view, 0)

    expect(panel(view).text()).toContain('No se puede añadir «Same title»')
    expect(token(view)).toContain('sin imprescindibles')
  })

  it('does not create while one is being checked', async () => {
    let answer!: (response: Response) => void
    const view = await open({ add: () => new Promise((resolve) => (answer = resolve)) })

    await search(view)
    await add(view, 0)
    await submit(view)
    expect(sent).toEqual([])

    answer(Response.json(FOUND[0]))
    await flushPromises()
    await submit(view)

    expect(sent[0]!.mustHaveIds).toEqual([FOUND[0]!.id])
  })

  it('creates without them when the search fails', async () => {
    const view = await open({ search: () => new Response(null, { status: 503 }) })

    await search(view)
    expect(panel(view).text()).toContain('La búsqueda no responde')
    await submit(view)

    expect(sent).toHaveLength(1)
    expect(sent[0]).not.toHaveProperty('mustHaveIds')
  })

  it('warns before creating when they pass the duration', async () => {
    const view = await open({ add: (id) => Response.json({ id, title: id.slice(0, 2), artists: ['x'] }) })
    const many = Array.from({ length: 6 }, (_, i) => ({ id: `${i}`.repeat(22), title: `T${i}`, artists: ['x'] }))
    await view.get('#duration').setValue('20')
    for (const track of many) {
      FOUND.push(track)
      await search(view, track.title)
      await add(view, FOUND.length - 1)
      expect(panel(view).text().includes('pasan de la duración')).toBe(track === many.at(-1))
    }
    FOUND.splice(2)

    expect(panel(view).text()).toContain('6 imprescindibles suman unos 24 min y pediste 20 min')
  })

  it('warns by the minutes per track that were chosen, from one over what fits', async () => {
    const view = await open({ add: (id) => Response.json({ id, title: id.slice(0, 2), artists: ['x'] }) })
    await view.get('#duration').setValue('20')
    await view.get('#per-track').setValue('3')
    for (let i = 0; i < 8; i++) {
      const track = { id: `${i}`.repeat(22), title: `M${i}`, artists: ['x'] }
      FOUND.push(track)
      await search(view, track.title)
      await add(view, FOUND.length - 1)
      // 20 min at 3 min a track hold 7.
      expect(panel(view).text().includes('pasan de la duración')).toBe(i === 7)
    }
    FOUND.splice(2)

    expect(panel(view).text()).toContain('8 imprescindibles suman unos 24 min y pediste 20 min')
  })

  it('says a track could not be checked, and adds it on trying again', async () => {
    let down = true
    const view = await open({
      add: () => (down ? Response.json({ error: 'catalog_unavailable' }, { status: 503 }) : Response.json(FOUND[0])),
    })

    await search(view)
    await add(view, 0)
    expect(token(view)).toContain('sin imprescindibles')
    expect(panel(view).text()).toContain('No se ha podido añadir «Same title»')

    down = false
    await add(view, 0)

    expect(token(view)).toBe('1 imprescindible')
  })

  it('can still create the set after a track could not be added', async () => {
    const view = await open({ add: () => Response.json({ error: 'track_without_data' }, { status: 422 }) })

    await search(view)
    await add(view, 0)
    await submit(view)

    expect(sent).toHaveLength(1)
    expect(sent[0]).not.toHaveProperty('mustHaveIds')
  })
})

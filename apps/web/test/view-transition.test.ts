// @vitest-environment happy-dom
/// <reference types="node" />
import { flushPromises, mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import App from '../src/App.vue'
import { createAppI18n } from '../src/i18n'
import { createAppRouter } from '../src/router'

const id = '00000000-0000-4000-8000-000000000001'
const phase = (key: string) => ({ key, minutes: 12, bpmFrom: 121, bpmTo: 123, entries: [] })
const detail = {
  id,
  name: 'House, 25 dic',
  profile: 'house',
  duration: 60,
  bpm: 126,
  createdAt: '2026-12-25T10:00:00.000Z',
  revision: 0,
  askedDuration: 60,
  missingArtists: [],
  phases: [phase('warm'), phase('rise')],
}

/** What the browser would show at each end of the transition. */
let shots: { morphing: boolean; path: string; names: string[] }[]
let finish: () => void
const start = vi.fn()

const names = () => [...document.querySelectorAll<HTMLElement>('[data-morph]')].map((element) => element.dataset.morph!)

function supportTransitions(path: () => string) {
  start.mockImplementation((update: () => Promise<void>) => {
    const shot = () => shots.push({ morphing: 'morphing' in document.documentElement.dataset, path: path(), names: names() })
    shot()
    const updated = update().then(shot)
    const finished = updated.then(() => new Promise<void>((resolve) => (finish = resolve)))
    return { finished }
  })
  Object.assign(document, { startViewTransition: start })
}

const reduceMotion = () => {
  const real = window.matchMedia.bind(window)
  vi.spyOn(window, 'matchMedia').mockImplementation((query) =>
    query === '(prefers-reduced-motion: reduce)' ? ({ matches: true, addEventListener() {} } as unknown as MediaQueryList) : real(query),
  )
}

beforeEach(() => {
  localStorage.setItem('setcraft.locale', 'es')
  shots = []
  start.mockReset()
})
afterEach(() => {
  delete (document as Partial<Document>).startViewTransition
  delete document.documentElement.dataset.morphing
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

/** Only the network and the browser's API are replaced. `read` answers the set just made. */
async function create(read: () => Response | Promise<Response> = () => Response.json(detail)) {
  let reads = 0
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    if (url === '/api/me') return Response.json({ role: 'member' })
    if (url.startsWith('/api/artists/reference/')) {
      return Response.json({ artists: ['a', 'b', 'c'].map((letter) => ({ id: letter.repeat(22), name: 'Same name' })), initial: [] })
    }
    if (init.method === 'POST') return Response.json({ id }, { status: 201 })
    reads++
    return read()
  })
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createAppRouter(createMemoryHistory())
  await router.push('/crear')
  const view = mount(App, { attachTo: document.body, global: { plugins: [pinia, router, createAppI18n()] } })
  await flushPromises()
  const submit = async () => {
    await view.get('form').trigger('submit')
    await flushPromises()
  }
  return { view, router, submit, reads: () => reads }
}

it('takes the phases, the sentence and the button to the page of the set', async () => {
  const { router, submit, reads } = await create()
  supportTransitions(() => router.currentRoute.value.path)

  await submit()

  expect(start).toHaveBeenCalledTimes(1)
  const [before, after] = shots
  expect(before).toMatchObject({ morphing: true, path: '/crear' })
  expect(before!.names).toEqual(expect.arrayContaining(['title', 'action', 'ph-warm', 'ph-rise', 'ph-known', 'ph-peak', 'ph-close']))
  // The set is already drawn when the browser takes its picture.
  expect(after).toMatchObject({ morphing: true, path: `/sesiones/${id}` })
  expect(after!.names).toEqual(expect.arrayContaining(['title', 'panel', 'ph-warm', 'ph-rise']))
  for (const shot of shots) expect(new Set(shot.names).size).toBe(shot.names.length)
  expect(reads()).toBe(1)

  finish()
  await flushPromises()
  expect(document.documentElement.dataset.morphing).toBeUndefined()
})

it('does not send twice while the set is read', async () => {
  const { view, router, submit } = await create(() => new Promise(() => {}))
  supportTransitions(() => router.currentRoute.value.path)

  await submit()

  expect(view.get('button[type="submit"]').attributes('aria-busy')).toBe('true')
  expect(router.currentRoute.value.path).toBe('/crear')
})

it('does not drag back whoever left while the set was read', async () => {
  let answer!: (response: Response) => void
  const { router, submit } = await create(() => new Promise((resolve) => (answer = resolve)))
  supportTransitions(() => router.currentRoute.value.path)
  await submit()

  await router.push('/cuenta')
  answer(Response.json(detail))
  await flushPromises()

  expect(router.currentRoute.value.path).toBe('/cuenta')
  expect(start).not.toHaveBeenCalled()
})

it('opens the set without a transition when it cannot be read, and its page tells', async () => {
  const { view, router, submit } = await create(() => Response.json({}, { status: 500 }))
  supportTransitions(() => router.currentRoute.value.path)

  await submit()

  expect(start).not.toHaveBeenCalled()
  expect(router.currentRoute.value.path).toBe(`/sesiones/${id}`)
  expect(view.text()).toContain('Volver a cargar')
})

it.each([
  ['with reduced motion', () => (supportTransitions(() => ''), reduceMotion())],
  ['in a browser without view transitions', () => {}],
])('just opens the set %s', async (_, prepare) => {
  const { view, router, submit, reads } = await create()
  prepare()

  await submit()

  expect(start).not.toHaveBeenCalled()
  expect(router.currentRoute.value.path).toBe(`/sesiones/${id}`)
  expect(view.get('h1').text()).toBe('House, 25 dic')
  expect(reads()).toBe(1)
  expect(document.documentElement.dataset.morphing).toBeUndefined()
})

it('names the shapes only while a transition lasts, and stills it with reduced motion', () => {
  const css = readFileSync(join(import.meta.dirname, '../src/style.css'), 'utf8')
  const named = css.split('\n').filter((line) => line.includes('view-transition-name:'))
  expect(named.length).toBeGreaterThan(0)
  for (const line of named) expect(line).toMatch(/^:root\[data-morphing\] /)
  expect(css).toMatch(/::view-transition-new\(\*\) \{\s*animation: none !important;/)
})

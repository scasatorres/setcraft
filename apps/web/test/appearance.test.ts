// @vitest-environment happy-dom
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import App from '../src/App.vue'
import { createAppI18n } from '../src/i18n'
import { createAppRouter } from '../src/router'

interface Sent {
  body: unknown
  answer: (status: number) => Promise<void>
}

/** What the account holds, and the changes asked of it. Only the network is replaced. */
let account: { theme?: string; glass?: boolean }
let signedIn: boolean
let sent: Sent[]
let unreachable: boolean
let view: VueWrapper

async function open(canGlass = true) {
  vi.stubGlobal('CSS', { supports: () => canGlass })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }))
  // @ts-expect-error A plain script of the page, with nothing to import.
  await import('../public/theme.js')
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    if (url === '/api/me') {
      if (unreachable) return Promise.reject(new TypeError('offline'))
      return Promise.resolve(
        signedIn
          ? Response.json({ role: 'member', ...account })
          : Response.json({ error: 'unauthenticated' }, { status: 401 }),
      )
    }
    if (url === '/api/me/appearance') {
      return new Promise<Response>((resolve) => {
        sent.push({
          body: JSON.parse(init!.body as string),
          answer: async (status) => {
            resolve(new Response(null, { status }))
            await flushPromises()
          },
        })
      })
    }
    return Promise.resolve(Response.json(url === '/api/bans' ? { bans: [] } : { corrections: [] }))
  })
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createAppRouter(createMemoryHistory())
  await router.push('/cuenta')
  view = mount(App, { attachTo: document.body, global: { plugins: [pinia, router, createAppI18n()] } })
  await flushPromises()
  return router
}

beforeEach(() => {
  localStorage.setItem('setcraft.locale', 'es')
  account = {}
  signedIn = true
  sent = []
  unreachable = false
  vi.resetModules()
})
afterEach(() => {
  view.unmount()
  vi.unstubAllGlobals()
  localStorage.clear()
  document.body.innerHTML = ''
})

const painted = () => ({ ...document.documentElement.dataset })
const theme = (value: 'light' | 'dark' | 'system') => view.find(`input[type=radio][value=${value}]`)
const checked = () => (['light', 'dark', 'system'] as const).filter((v) => (theme(v).element as HTMLInputElement).checked)
const glass = () => view.find('button[role=switch]')
// The one that leaves stays while it animates.
const toast = () => document.querySelector('[role=alert]:not(.toast-leave-active)')?.textContent ?? ''
const FAILED = 'No se ha guardado en tu cuenta'

it('follows the system while nothing was chosen', async () => {
  await open()

  expect(checked()).toEqual(['system'])
  expect(glass().attributes('aria-checked')).toBe('true')
  expect(painted()).toEqual({ theme: 'light', glass: 'on' })
  expect(sent).toEqual([])
})

it('shows and paints what the account holds, over an older copy of this browser', async () => {
  localStorage.setItem('setcraft.appearance', JSON.stringify({ theme: 'light', glass: true }))
  account = { theme: 'dark', glass: false }

  await open()

  expect(checked()).toEqual(['dark'])
  expect(glass().attributes('aria-checked')).toBe('false')
  expect(painted()).toEqual({ theme: 'dark', glass: 'off' })
})

it('applies a choice at once and saves only what changed', async () => {
  await open()

  await theme('dark').setValue()

  expect(painted().theme).toBe('dark')
  expect(sent.map((s) => s.body)).toEqual([{ theme: 'dark' }])
  await sent[0]!.answer(204)
  await glass().trigger('click')
  await flushPromises()
  expect(glass().attributes('aria-checked')).toBe('false')
  expect(sent[1]!.body).toEqual({ glass: false })
  await sent[1]!.answer(204)
  await theme('system').setValue()
  expect(sent[2]!.body).toEqual({ theme: null })
  expect(painted().theme).toBe('light')
})

it('does not overwrite what another device chose with what this screen still shows', async () => {
  await open()
  account = { theme: 'dark' }

  await glass().trigger('click')
  await flushPromises()

  expect(sent.map((s) => s.body)).toEqual([{ glass: false }])
})

it('takes from the account what was not left unsaved here', async () => {
  const router = await open()
  await theme('dark').setValue()
  await sent[0]!.answer(500)
  account = { glass: false }

  await router.push('/')
  await flushPromises()

  expect(painted()).toEqual({ theme: 'dark', glass: 'off' })
})

it('sends one change at a time, and then only the last', async () => {
  await open()

  await theme('dark').setValue()
  await theme('light').setValue()
  await glass().trigger('click')
  await flushPromises()
  expect(sent).toHaveLength(1)
  await sent[0]!.answer(204)

  expect(sent.map((s) => s.body)).toEqual([{ theme: 'dark' }, { theme: 'light', glass: false }])
})

it('says a choice was not saved, and sends it again with the next one', async () => {
  await open()

  await theme('dark').setValue()
  await sent[0]!.answer(500)

  expect(toast()).toContain(FAILED)
  expect(painted().theme).toBe('dark')

  await glass().trigger('click')
  await flushPromises()
  expect(sent[1]!.body).toEqual({ theme: 'dark', glass: false })
  await sent[1]!.answer(204)
  expect(toast()).not.toContain(FAILED)
})

it('takes back the failure once saved after leaving the screen and coming back', async () => {
  const router = await open()
  await theme('dark').setValue()
  await sent[0]!.answer(500)

  await router.push('/sesiones')
  await router.push('/cuenta')
  await flushPromises()
  await glass().trigger('click')
  await flushPromises()
  await sent[1]!.answer(204)

  expect(toast()).not.toContain(FAILED)
})

it('does not let the account undo a choice that is only here', async () => {
  const router = await open()
  await theme('dark').setValue()
  await sent[0]!.answer(500)

  await router.push('/')
  await router.push('/cuenta')
  await flushPromises()

  expect(painted().theme).toBe('dark')
  expect(checked()).toEqual(['dark'])
})

it('goes to the access screen and follows the system once the session is over', async () => {
  const router = await open()
  await theme('dark').setValue()
  signedIn = false

  await sent[0]!.answer(401)

  expect(router.currentRoute.value.path).toBe('/entrar')
  expect(painted().theme).toBe('light')
  expect(localStorage.getItem('setcraft.appearance')).toBeNull()
})

it('forgets the copy of this browser without a session, and saves nothing', async () => {
  localStorage.setItem('setcraft.appearance', JSON.stringify({ theme: 'dark', glass: false }))
  signedIn = false

  await open()

  expect(painted()).toEqual({ theme: 'light', glass: 'on' })
  expect(localStorage.getItem('setcraft.appearance')).toBeNull()
  expect(sent).toEqual([])
})

it('disables the switch and says why where the browser cannot blur', async () => {
  await open(false)

  expect(glass().attributes('disabled')).toBeDefined()
  expect(glass().attributes('aria-checked')).toBe('false')
  const hint = document.getElementById(glass().attributes('aria-describedby')!)!
  expect(hint.textContent).toContain('Este navegador no puede mostrarlas.')
})

it('says nothing about a save that fails after signing out', async () => {
  const router = await open()
  await theme('dark').setValue()
  signedIn = false
  await router.push('/')
  await router.push('/cuenta')
  await flushPromises()

  await sent[0]!.answer(500)

  expect(toast()).not.toContain(FAILED)
})

it('still says a save failed when the server cannot be reached', async () => {
  const router = await open()
  await theme('dark').setValue()
  unreachable = true
  await router.push('/')
  await flushPromises()

  await sent[0]!.answer(500)

  expect(toast()).toContain(FAILED)
})

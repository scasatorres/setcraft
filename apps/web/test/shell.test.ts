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
  ;(window as unknown as { happyDOM: { setViewport(size: { width: number }): void } }).happyDOM.setViewport({ width: 375 })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

/** Only the network is replaced. */
async function open(path: string, role: 'owner' | 'member' | null, waiting = 0) {
  vi.stubGlobal('fetch', async (url: string) =>
    url === '/api/me'
      ? role
        ? Response.json({ role, waiting })
        : Response.json({ error: 'unauthenticated' }, { status: 401 })
      : url === '/api/sets'
          ? Response.json([])
          : Response.json([]),
  )
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createAppRouter(createMemoryHistory())
  await router.push(path)
  const view = mount(App, { attachTo: document.body, global: { plugins: [pinia, router, createAppI18n()] } })
  await flushPromises()
  return { view, router }
}

const menuButton = () => document.querySelector<HTMLButtonElement>('header button[aria-haspopup="dialog"]')!
const menu = () => document.querySelector<HTMLDialogElement>('header dialog')!
const menuLinks = () => [...menu().querySelectorAll('nav a')] as HTMLAnchorElement[]
const press = (key: string, shiftKey = false) => {
  const event = new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true })
  document.activeElement!.dispatchEvent(event)
  return event
}
// Vue ignores a click not later than its listener when another listener on the way up saw it first,
// as the link does before the menu. A person is never that fast; a test can be, within one millisecond.
async function openMenu() {
  vi.useFakeTimers({ toFake: ['Date'] })
  menuButton().click()
  await flushPromises()
  vi.advanceTimersByTime(1)
}

describe('the menu', () => {
  it.each([
    ['owner', ['Sesiones', 'Invitaciones', 'Cuenta']],
    ['member', ['Sesiones', 'Cuenta']],
  ] as const)('shows the sections of an %s', async (role, sections) => {
    await open('/', role)

    await openMenu()

    expect(menu().open).toBe(true)
    expect(menuLinks().map((link) => link.textContent!.trim())).toEqual(sections)
    expect(menuButton().getAttribute('aria-expanded')).toBe('true')
  })

  it('takes the focus to the section open, and marks only that one', async () => {
    await open('/cuenta', 'member')

    await openMenu()

    expect(document.activeElement!.textContent!.trim()).toBe('Cuenta')
    expect(menu().querySelectorAll('[aria-current="page"]')).toHaveLength(1)
  })

  it('keeps Tab inside', async () => {
    await open('/', 'member')
    await openMenu()
    const close = menu().querySelector<HTMLButtonElement>('button[aria-label="Cerrar el menú"]')!

    menuLinks().at(-1)!.focus()
    expect(press('Tab').defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(close)

    expect(press('Tab', true).defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(menuLinks().at(-1))
  })

  // A click on the empty part of the menu leaves the focus on what can take it there.
  it.each([
    ['Tab', false, () => menu().querySelector('button[aria-label="Cerrar el menú"]')],
    ['Shift+Tab', true, () => menuLinks().at(-1)],
  ])('takes %s from the empty part of the menu back to a control', async (_, shift, expected) => {
    await open('/', 'member')
    await openMenu()
    const panel = menu().firstElementChild as HTMLElement
    expect(panel.getAttribute('tabindex')).toBe('-1')
    panel.focus()
    const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: shift, bubbles: true, cancelable: true })

    document.activeElement!.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(expected())
  })

  it('names its button for the tooltip, without the number', async () => {
    await open('/', 'owner', 2)

    expect(menuButton().dataset.tip).toBe('Menú')
  })

  it.each([
    ['Escape', () => press('Escape')],
    ['its button', () => menu().querySelector<HTMLButtonElement>('button[aria-label="Cerrar el menú"]')!.click()],
    [
      'a tap on the veil',
      () => {
        menu().dispatchEvent(new Event('pointerdown'))
        menu().click()
      },
    ],
    ['the section already open', () => menuLinks()[0]!.click()],
  ])('closes with %s and returns the focus to its button', async (_, act) => {
    await open('/', 'member')
    await openMenu()

    act()
    await flushPromises()

    expect(menu().open).toBe(false)
    expect(document.activeElement).toBe(menuButton())
    expect(menuButton().getAttribute('aria-expanded')).toBe('false')
  })

  it('closes when the window widens past 48rem, with the focus on the section of the header', async () => {
    const { happyDOM } = window as unknown as { happyDOM: { setViewport(size: { width: number }): void } }
    await open('/cuenta', 'member')
    await openMenu()

    happyDOM.setViewport({ width: 1280 })
    await flushPromises()

    expect(menu().open).toBe(false)
    expect(document.activeElement).toBe(document.querySelector('header > nav [aria-current="page"]'))
  })

  it('goes to the section chosen and closes', async () => {
    const { router } = await open('/', 'member')
    await openMenu()

    menuLinks()[1]!.click()
    await flushPromises()

    expect(router.currentRoute.value.path).toBe('/cuenta')
    expect(menu().open).toBe(false)
  })

  it('tells the owner how many accounts wait, on the button and by Invitaciones', async () => {
    await open('/', 'owner', 2)

    expect(menuButton().getAttribute('aria-label')).toBe('Menú, 2 cuentas por añadir en Spotify')
    expect(menuButton().querySelector('[data-dot]')).not.toBeNull()
    await openMenu()
    expect(menuLinks()[1]!.textContent).toContain('2 cuentas por añadir en Spotify')
  })

  it('has no dot when nobody waits', async () => {
    await open('/', 'owner')

    expect(menuButton().getAttribute('aria-label')).toBe('Menú')
    expect(menuButton().querySelector('[data-dot]')).toBeNull()
  })

  it('is not there without signing in: the languages take its place', async () => {
    await open('/entrar', null)

    expect(document.querySelector('header nav')).toBeNull()
    expect(document.querySelector('header dialog')).toBeNull()
    expect([...document.querySelectorAll('header button')].map((b) => b.textContent!.trim())).toEqual(['Español', 'English'])
  })
})

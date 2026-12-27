// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import AppToast from '../src/components/AppToast.vue'
import { useToastsStore, type Toast } from '../src/stores/toasts'

beforeEach(() => vi.useFakeTimers())
let mounted: { unmount: () => void }[] = []
afterEach(() => {
  mounted.forEach((view) => view.unmount())
  mounted = []
  vi.useRealTimers()
  document.body.innerHTML = ''
})

async function open() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createRouter({ history: createMemoryHistory(), routes: ['/', '/account'].map((path) => ({ path, component: { render: () => null } })) })
  document.body.innerHTML = '<main><h1>Title</h1><button id="opener">Opener</button></main><div id="host"></div>'
  const view = mount(AppToast, { attachTo: '#host', global: { plugins: [pinia, router] } })
  mounted.push(view)
  const toasts = useToastsStore()
  const card = () => document.querySelector<HTMLElement>('[data-toast]')
  const say = async (toast: Partial<Toast> = {}) => {
    const id = toasts.notify({ kind: 'done', text: 'Saved.', ...toast })
    await flushPromises()
    return id
  }
  const pass = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms)
  }
  const pointer = (type: string, over: PointerEventInit = {}) => {
    card()!.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'mouse', ...over }))
  }
  return { toasts, router, card, say, pass, pointer }
}

const escape = () => {
  const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  ;(document.activeElement ?? document.body).dispatchEvent(event)
  return event
}

const undo = (run = vi.fn()) => ({ label: 'Undo', undo: true, run })

describe('a notification', () => {
  it('leaves after 5 seconds and has no button to close it', async () => {
    const page = await open()
    await page.say()
    expect(page.card()!.textContent).toContain('Saved.')
    expect(document.querySelector('[data-toasts] button')).toBeNull()

    await page.pass(4999)
    expect(page.card()).not.toBeNull()
    await page.pass(1)

    expect(page.card()).toBeNull()
  })

  it.each([
    ['done', null],
    ['warning', null],
    ['error', 'alert'],
  ] as const)('of kind %s has the role %s, inside the live region', async (kind, role) => {
    const page = await open()
    await page.say({ kind })

    expect(page.card()!.getAttribute('role')).toBe(role)
    expect(page.card()!.closest('[role="status"][aria-live="polite"]')).not.toBeNull()
  })

  it('is the only one: a new one replaces it and has its own 5 seconds', async () => {
    const page = await open()
    await page.say({ text: 'First' })
    await page.pass(3000)
    await page.say({ text: 'Second' })

    expect(document.querySelectorAll('[data-toast]')).toHaveLength(1)
    await page.pass(4999)
    expect(page.card()!.textContent).toContain('Second')
    await page.pass(1)
    expect(page.card()).toBeNull()
  })

  it.each([
    ['the pointer is over it', 'pointerenter', 'pointerleave'],
    ['it is held', 'pointerdown', 'pointerup'],
  ])('stops its time while %s, and goes on with what was left', async (_, start, end) => {
    const page = await open()
    await page.say()
    await page.pass(3000)
    page.pointer(start)
    await page.pass(60_000)
    expect(page.card()).not.toBeNull()

    page.pointer(end)
    await page.pass(1999)
    expect(page.card()).not.toBeNull()
    await page.pass(1)

    expect(page.card()).toBeNull()
  })

  it('stops its time while it has the focus', async () => {
    const page = await open()
    await page.say({ action: undo() })
    await page.pass(3000)
    page.card()!.querySelector('button')!.focus()
    await page.pass(60_000)
    expect(page.card()).not.toBeNull()

    document.getElementById('opener')!.focus()
    await page.pass(2000)

    expect(page.card()).toBeNull()
  })

  it('leaves by Escape, giving the focus back to where it came from', async () => {
    const page = await open()
    document.getElementById('opener')!.focus()
    await page.say({ action: undo(), focus: 'action' })
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Undo')

    const event = escape()
    await flushPromises()

    expect(event.defaultPrevented).toBe(true)
    expect(page.card()).toBeNull()
    expect(document.activeElement?.id).toBe('opener')
  })

  it('gives the focus to the title when where it came from is gone', async () => {
    const page = await open()
    await page.say({ action: undo(), focus: 'action' })

    await page.say({ text: 'Other' })

    expect(document.activeElement?.textContent).toBe('Title')
  })

  it.each([
    ['a dialog is open', () => void document.body.insertAdjacentHTML('beforeend', '<dialog open></dialog>')],
    [
      'something else took the key',
      () => window.document.addEventListener('keydown', (event) => event.preventDefault(), { once: true }),
    ],
    [
      'a search has text to clear',
      () => {
        document.querySelector('main')!.insertAdjacentHTML('beforeend', '<input type="search" value="abc">')
        document.querySelector('input')!.focus()
      },
    ],
  ])('leaves Escape alone when %s', async (_, prepare) => {
    const page = await open()
    await page.say()
    prepare()

    escape()
    await flushPromises()

    expect(page.card()).not.toBeNull()
  })

  it('leaves when dragged up, and stays after a short drag', async () => {
    const page = await open()
    await page.say()
    page.pointer('pointerdown', { clientY: 40 })
    page.pointer('pointerup', { clientY: 30 })
    await flushPromises()
    expect(page.card()).not.toBeNull()

    page.pointer('pointerdown', { clientY: 40 })
    page.pointer('pointermove', { clientY: 5 })
    page.pointer('pointerup', { clientY: 5 })
    await flushPromises()

    expect(page.card()).toBeNull()
  })

  it('goes on with its time when what was pressed on the action is let go outside', async () => {
    const page = await open()
    const run = vi.fn()
    await page.say({ action: undo(run) })
    page.card()!.querySelector('button')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientY: 40 }))
    document.body.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientY: 400 }))

    await page.pass(5000)

    expect(run).not.toHaveBeenCalled()
    expect(page.card()).toBeNull()
  })

  it.each([
    ['a button', {}],
    ['a link', { to: '/account' }],
  ])('dragged up from %s does not also press it', async (_, extra) => {
    const page = await open()
    await page.router.push('/')
    const run = vi.fn()
    await page.say({ action: { label: 'Go', run, ...extra } })
    const action = page.card()!.querySelector<HTMLElement>('[data-toast-action]')!

    action.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientY: 50 }))
    action.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientY: 10 }))
    action.click()
    await flushPromises()

    expect(run).not.toHaveBeenCalled()
    expect(page.router.currentRoute.value.path).toBe('/')
    expect(page.card()).toBeNull()
  })

  it('runs its action and leaves, unless the action cannot run now', async () => {
    const page = await open()
    let busy = true
    const run = vi.fn(() => (busy ? false : undefined))
    await page.say({ action: undo(run) })
    const press = async () => {
      page.card()!.querySelector('button')!.click()
      await flushPromises()
    }

    await press()
    expect(page.card()).not.toBeNull()
    busy = false
    await press()

    expect(run).toHaveBeenCalledTimes(2)
    expect(page.card()).toBeNull()
  })

  it('of an operation lasts as long as it, under the others', async () => {
    const page = await open()
    page.toasts.progress = { title: 'Looking…', text: 'Wait.' }
    await page.pass(60_000)
    expect(page.card()!.textContent).toContain('Looking…')
    escape()
    await flushPromises()
    expect(page.card()).not.toBeNull()

    await page.say({ text: 'Meanwhile' })
    expect(page.card()!.textContent).toContain('Meanwhile')
    await page.pass(5000)
    expect(page.card()!.textContent).toContain('Looking…')
    page.toasts.progress = null
    await flushPromises()

    expect(page.card()).toBeNull()
  })
})

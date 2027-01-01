// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AppDialog from '../src/components/AppDialog.vue'
import AppTooltip from '../src/components/AppTooltip.vue'
import SegmentedControl from '../src/components/SegmentedControl.vue'
import SkeletonBlock from '../src/components/SkeletonBlock.vue'
import SwitchControl from '../src/components/SwitchControl.vue'
import { createAppI18n } from '../src/i18n'

beforeEach(() => localStorage.setItem('setcraft.locale', 'es'))
afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('dialog', () => {
  function open(busy = false) {
    const view = mount(AppDialog, {
      props: { title: 'A title', busy },
      slots: { default: '<p>Body</p>' },
      attachTo: document.body,
      global: { plugins: [createPinia(), createAppI18n()] },
    })
    view.vm.open()
    return { view, dialog: view.element as HTMLDialogElement }
  }
  const tap = (from: Element, to = from) => {
    from.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    ;(to as HTMLElement).click()
  }

  it('closes with its X', () => {
    const { view, dialog } = open()

    view.get<HTMLButtonElement>('button[aria-label="Cerrar"]').element.click()

    expect(dialog.open).toBe(false)
  })

  it('closes with a tap on the veil, not with one inside', () => {
    const { view, dialog } = open()

    tap(view.get('p').element)
    // A selection that starts inside and ends outside.
    tap(view.get('p').element, dialog)
    expect(dialog.open).toBe(true)

    tap(dialog)
    expect(dialog.open).toBe(false)
  })

  it.each([
    [true, true],
    [false, false],
  ])('while busy (%s) stops the Escape key itself, also with the focus outside', (busy, stopped) => {
    const { view } = open(busy)
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })

    document.body.dispatchEvent(escape)

    expect(escape.defaultPrevented).toBe(stopped)
    view.unmount()
  })

  it('cannot be dismissed while busy', () => {
    const { view, dialog } = open(true)
    const escape = new Event('cancel', { cancelable: true })

    tap(dialog)
    view.get<HTMLButtonElement>('button[aria-label="Cerrar"]').element.click()
    dialog.dispatchEvent(escape)

    expect(dialog.open).toBe(true)
    expect(escape.defaultPrevented).toBe(true)
  })
})

describe('switch', () => {
  it('says whether it is on and asks for the opposite', async () => {
    const view = mount(SwitchControl, { props: { label: 'Fijar', modelValue: false } })
    const button = view.get('button[role="switch"]')
    expect(button.text()).toBe('Fijar')
    expect(button.attributes('aria-checked')).toBe('false')

    await button.trigger('click')

    expect(view.emitted('update:modelValue')).toEqual([[true]])
    await view.setProps({ modelValue: true })
    expect(button.attributes('aria-checked')).toBe('true')
  })
})

describe('segmented control', () => {
  const options = [
    { value: 'light', label: 'Claro' },
    { value: 'dark', label: 'Oscuro' },
  ]

  it('is a named group of radios and emits the one chosen', async () => {
    const view = mount(SegmentedControl, { props: { label: 'Tema', options, modelValue: 'light' }, attachTo: document.body })
    const radios = view.findAll<HTMLInputElement>('input[type="radio"]')

    expect(view.get('legend').text()).toBe('Tema')
    expect(radios.map((radio) => radio.element.checked)).toEqual([true, false])
    await radios[1]!.setValue()

    expect(view.emitted('update:modelValue')).toEqual([['dark']])
  })

  it('does not share its radios with another one', () => {
    const one = mount(SegmentedControl, { props: { label: 'One', options, modelValue: 'light' }, attachTo: document.body })
    const two = mount({
      components: { SegmentedControl },
      data: () => ({ options }),
      template: `<div>
        <SegmentedControl label="A" :options="options" model-value="light" />
        <SegmentedControl label="B" :options="options" model-value="dark" />
      </div>`,
    })

    const names = two.findAll('input').map((input) => input.attributes('name'))

    expect(names[0]).toBe(names[1])
    expect(names[0]).not.toBe(names[2])
    one.unmount()
  })
})

it('hides a skeleton from screen readers', () => {
  const view = mount(SkeletonBlock, { attrs: { class: 'h-28' } })

  expect(view.attributes('aria-hidden')).toBe('true')
  expect(view.classes()).toContain('h-28')
})

describe('tooltip', () => {
  function setup() {
    document.body.innerHTML = '<button id="icon" data-tip="Quitar" aria-label="Quitar a X"><svg></svg></button><button id="text">Vetar</button>'
    const view = mount(AppTooltip, { attachTo: document.body })
    return {
      tip: () => view.get('[data-tooltip]').text(),
      icon: document.getElementById('icon')!,
      text: document.getElementById('text')!,
    }
  }
  const pointer = (target: Element, pointerType: string) => {
    target.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType }))
    return flushPromises()
  }

  it('names an icon button under the mouse and goes away elsewhere', async () => {
    const { tip, icon, text } = setup()

    await pointer(icon.firstElementChild!, 'mouse')
    expect(tip()).toBe('Quitar')

    await pointer(text, 'mouse')
    expect(tip()).toBe('')
  })

  // A sheet focuses its cross when it opens, and a finger tap must not label it.
  it('says nothing for a focus that follows a tap, and speaks again after a key', async () => {
    const { tip, icon } = setup()
    vi.spyOn(icon, 'matches').mockReturnValue(true)

    document.documentElement.setAttribute('data-pointer', '')
    icon.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    await flushPromises()
    expect(tip()).toBe('')

    document.documentElement.removeAttribute('data-pointer')
    icon.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    await flushPromises()
    expect(tip()).toBe('Quitar')
  })

  // happy-dom lays nothing out: the places are given by hand.
  const at = (element: Element, top: () => number) =>
    vi.spyOn(element, 'getBoundingClientRect').mockImplementation(() => new DOMRect(100, top(), 44, 44))
  const label = () => document.querySelector<HTMLElement>('[data-tooltip]')!

  it('waits for the dialog to come in before placing the label', async () => {
    const { icon } = setup()
    const dialog = document.createElement('dialog')
    document.body.append(dialog)
    dialog.append(icon)
    let arrive!: () => void
    const finished = new Promise<void>((resolve) => (arrive = resolve))
    dialog.getAnimations = () => [{ finished } as unknown as Animation]
    let top = 124
    at(icon, () => top)

    await pointer(icon, 'mouse')
    top = 100
    arrive()
    await flushPromises()

    expect(label().style.top).toBe('152px')
  })

  it('follows a button focused by keyboard when that scrolls the page', async () => {
    const { tip, icon } = setup()
    // happy-dom does not tell how the focus arrived.
    const matches = icon.matches.bind(icon)
    vi.spyOn(icon, 'matches').mockImplementation((selector) => selector === ':focus-visible' || matches(selector))
    let top = 900
    at(icon, () => top)
    icon.focus()
    await flushPromises()

    top = 300
    document.dispatchEvent(new Event('scroll'))
    await flushPromises()

    expect(tip()).toBe('Quitar')
    expect(label().style.top).toBe('352px')
  })

  it('keeps the label of the focused button when the mouse is over something else', async () => {
    const { tip, icon, text } = setup()
    const matches = icon.matches.bind(icon)
    vi.spyOn(icon, 'matches').mockImplementation((selector) => selector === ':focus-visible' || matches(selector))
    icon.focus()
    await flushPromises()

    await pointer(text, 'mouse')

    expect(tip()).toBe('Quitar')
  })

  it('never shows under a finger', async () => {
    const { tip, icon } = setup()

    await pointer(icon, 'touch')

    expect(tip()).toBe('')
  })

  it.each([
    ['a press', 'pointerdown'],
    ['a key', 'keydown'],
    ['a scroll', 'scroll'],
  ])('goes away with %s', async (_, type) => {
    const { tip, icon } = setup()
    await pointer(icon, 'mouse')

    icon.dispatchEvent(new Event(type, { bubbles: true }))
    await flushPromises()

    expect(tip()).toBe('')
  })
})

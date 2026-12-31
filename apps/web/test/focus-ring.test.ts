// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { followFocusInput } from '../src/focusRing'

describe('the focus ring', () => {
  const hidden = () => document.documentElement.hasAttribute('data-pointer')
  const key = (on: Element, name: string, held: KeyboardEventInit = {}) =>
    on.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, ...held }))

  it('shows only to whoever moves with the keyboard', () => {
    document.body.innerHTML = '<button></button><input />'
    const [button, input] = document.body.children
    followFocusInput()
    expect(hidden()).toBe(true)

    // A modifier alone moves nowhere, and neither does a shortcut.
    for (const name of ['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock']) key(button!, name)
    key(button!, 'c', { metaKey: true })
    key(button!, 'f', { ctrlKey: true })
    expect(hidden()).toBe(true)

    // Safari goes through the links with Alt+Tab.
    key(button!, 'Tab', { altKey: true })
    expect(hidden()).toBe(false)
    button!.dispatchEvent(new Event('pointerdown', { bubbles: true }))

    key(button!, 'Tab')
    expect(hidden()).toBe(false)

    button!.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    expect(hidden()).toBe(true)

    // Typing a name, on a phone too, is not moving around.
    key(input!, 'a')
    key(input!, 'Enter')
    expect(hidden()).toBe(true)

    key(input!, 'Tab')
    expect(hidden()).toBe(false)
  })
})

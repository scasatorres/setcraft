// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { followFocusInput } from '../src/focusRing'

describe('the focus ring', () => {
  const hidden = () => document.documentElement.hasAttribute('data-pointer')
  const key = (on: Element, name: string) => on.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }))

  it('shows only to whoever moves with the keyboard', () => {
    document.body.innerHTML = '<button></button><input />'
    const [button, input] = document.body.children
    followFocusInput()
    expect(hidden()).toBe(true)

    // A modifier alone moves nowhere.
    key(button!, 'Shift')
    key(button!, 'Meta')
    expect(hidden()).toBe(true)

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

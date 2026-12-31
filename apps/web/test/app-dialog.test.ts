// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { afterEach, expect, test, vi } from 'vitest'

import AppDialog from '../src/components/AppDialog.vue'
import { createAppI18n } from '../src/i18n'

afterEach(() => vi.useRealTimers())

function fakeModal() {
  HTMLDialogElement.prototype.showModal ??= function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close ??= function () {
    this.open = false
  }
}

test('the second click of a double one does not reach what was under the closed dialog', () => {
  vi.useFakeTimers()
  fakeModal()
  const under = document.body.appendChild(document.createElement('button'))
  const pressed = vi.fn()
  under.addEventListener('click', pressed)
  const wrapper = mount(AppDialog, {
    props: { title: 'x' },
    attachTo: document.body,
    global: { plugins: [createAppI18n(), createPinia()] },
  })
  const dialog = wrapper.vm as unknown as { open(): void; close(): void }
  const click = (detail: number) => under.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }))

  dialog.open()
  dialog.close()
  click(2)
  expect(pressed).not.toHaveBeenCalled()
  click(1)
  expect(pressed).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(500)
  click(2)
  expect(pressed).toHaveBeenCalledTimes(2)

  wrapper.unmount()
  under.remove()
})

// The test environment deletes the globals of the page while the timer is still pending.
test('the timer of a closed dialog does not need the page to still be there', () => {
  vi.useFakeTimers()
  fakeModal()
  const wrapper = mount(AppDialog, {
    props: { title: 'x' },
    attachTo: document.body,
    global: { plugins: [createAppI18n(), createPinia()] },
  })
  const dialog = wrapper.vm as unknown as { open(): void; close(): void }
  dialog.open()
  dialog.close()
  wrapper.unmount()

  const remove = Object.getOwnPropertyDescriptor(window, 'removeEventListener')!
  Reflect.deleteProperty(window, 'removeEventListener')
  try {
    expect(() => vi.advanceTimersByTime(500)).not.toThrow()
  } finally {
    Object.defineProperty(window, 'removeEventListener', remove)
  }
})

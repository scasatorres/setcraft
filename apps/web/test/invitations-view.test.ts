// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import { createAppI18n } from '../src/i18n'
import { createAppRouter } from '../src/router'
import InvitationsView from '../src/views/InvitationsView.vue'

const list = {
  seats: { people: 0, pending: 1, max: 5 },
  invitations: [
    {
      id: '00000000-0000-4000-8000-000000000001',
      label: 'Noa',
      status: 'pending',
      createdAt: '2026-12-24T10:00:00.000Z',
      expiresAt: '2026-12-31T10:00:00.000Z',
      revokedAt: null,
      usedAt: null,
    },
    {
      id: '00000000-0000-4000-8000-000000000002',
      label: 'Teo',
      status: 'revoked',
      createdAt: '2026-12-01T10:00:00.000Z',
      expiresAt: '2026-12-08T10:00:00.000Z',
      revokedAt: '2026-12-02T10:00:00.000Z',
      usedAt: null,
    },
  ],
}

describe('a failed action on the invitations screen', () => {
  // Only the network is replaced: reading the list works, every change fails.
  beforeEach(() => {
    localStorage.setItem('setcraft.locale', 'es')
    vi.stubGlobal('fetch', async (_path: string, init: RequestInit) =>
      (init.method ?? 'GET') === 'GET' ? Response.json(list) : new Response(null, { status: 500 }),
    )
  })
  afterEach(() => vi.unstubAllGlobals())

  async function open() {
    const view = mount(InvitationsView, {
      attachTo: document.body,
      global: { plugins: [createPinia(), createAppRouter(createMemoryHistory()), createAppI18n()] },
    })
    await flushPromises()
    const press = async (text: string) => {
      const button = view.findAll('button').find((b) => b.text() === text)!
      await button.trigger('click')
      await flushPromises()
    }
    return { view, press }
  }

  /** The notice has the focus, which also scrolls it into view. */
  function expectNoticeFocused() {
    expect(document.activeElement?.textContent).toContain('No se ha podido completar')
    expect(document.activeElement?.getAttribute('tabindex')).toBe('-1')
  }

  it('takes the user to the notice after revoking, with the dialog closed', async () => {
    const { view, press } = await open()
    await press('Anular')
    await press('Anular invitación')

    expect(view.find('dialog').element.open).toBe(false)
    expectNoticeFocused()
    view.unmount()
  })

  it('takes the user to the notice after removing', async () => {
    const { view, press } = await open()
    await press('Quitar de la lista')

    expectNoticeFocused()
    view.unmount()
  })

  it('takes the user to the notice after creating', async () => {
    const { view } = await open()
    await view.find('input#invitation-label').setValue('Lucía')
    await view.find('form').trigger('submit')
    await flushPromises()

    expectNoticeFocused()
    view.unmount()
  })
})

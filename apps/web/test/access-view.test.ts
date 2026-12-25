// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { afterEach, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import { createAppI18n } from '../src/i18n'
import { createAppRouter } from '../src/router'
import AccessView from '../src/views/AccessView.vue'

afterEach(() => vi.unstubAllGlobals())

it('keeps the button working when only the check of the link is limited', async () => {
  localStorage.setItem('setcraft.locale', 'es')
  const logins: unknown[] = []
  // Only the network is replaced.
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    if (path === '/api/me') return Response.json({ error: 'unauthenticated' }, { status: 401 })
    if (path === '/api/auth/invitation') {
      return Response.json({ error: 'too_many_attempts' }, { status: 429, headers: { 'retry-after': '600' } })
    }
    logins.push(JSON.parse(init.body as string))
    return new Response(null, { status: 503 })
  })
  const pinia = createPinia()
  const router = createAppRouter(createMemoryHistory())
  const view = mount({ template: '<div />' }, { global: { plugins: [pinia] } })
  await router.push('/invitacion#abc')
  view.unmount()

  const screen = mount(AccessView, { global: { plugins: [pinia, router, createAppI18n()] } })
  await flushPromises()
  expect(screen.text()).not.toContain('Demasiados intentos')
  const button = screen.find('button')
  expect(button.attributes('aria-disabled')).toBe('false')

  await button.trigger('click')
  await flushPromises()

  expect(logins).toEqual([{ invitation: 'abc' }])
})

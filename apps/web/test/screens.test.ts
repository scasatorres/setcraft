// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import App from '../src/App.vue'
import { createAppI18n } from '../src/i18n'
import { createAppRouter } from '../src/router'
import StatusView from '../src/views/StatusView.vue'

beforeEach(() => localStorage.setItem('setcraft.locale', 'es'))
afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
  document.body.innerHTML = ''
})

describe('status screen', () => {
  async function open(health: () => Promise<Response>) {
    // Only the network is replaced.
    vi.stubGlobal('fetch', health)
    const view = mount(StatusView, { global: { plugins: [createPinia(), createAppI18n()] } })
    await flushPromises()
    const state = (id: string) => {
      const row = view.get(`[data-testid="status-${id}"]`)
      return [row.get('[data-mark]').attributes('data-mark'), row.text()]
    }
    return { view, state }
  }

  it('says it is checking with a shape and a text', async () => {
    const { view, state } = await open(() => new Promise(() => {}))

    expect(state('api')).toEqual(['checking', 'API Comprobando…'])
    expect(view.find('[role="alert"]').exists()).toBe(false)
  })

  it('names the database when it is the one that does not answer', async () => {
    const { view, state } = await open(async () => Response.json({ api: 'up', database: 'down' }, { status: 503 }))

    expect(state('api')).toEqual(['up', 'API Operativa'])
    expect(state('database')).toEqual(['down', 'Base de datos Caída'])
    expect(view.get('[role="alert"] strong').text()).toBe('La base de datos no responde')
  })

  it('names the API when it does not answer, knowing nothing of the database', async () => {
    const { view, state } = await open(async () => {
      throw new TypeError('offline')
    })

    expect(state('database')).toEqual(['unknown', 'Base de datos Sin datos'])
    expect(view.get('[role="alert"] strong').text()).toBe('La API no responde')
  })
})

describe('account lists while loading', () => {
  it('shows skeletons and says what is loading', async () => {
    vi.stubGlobal('fetch', (path: string) =>
      path === '/api/me' ? Promise.resolve(Response.json({ role: 'member' })) : new Promise(() => {}),
    )
    const router = createAppRouter(createMemoryHistory())
    await router.push('/cuenta')
    const view = mount(App, { global: { plugins: [createPinia(), router, createAppI18n()] } })
    await flushPromises()

    const loading = view.findAll('[role="status"]').filter((node) => node.find('[data-skeleton]').exists())

    expect(loading.map((node) => node.text())).toEqual(['Cargando tus votos…', 'Cargando tus vetos…', 'Cargando tus correcciones'])
    view.unmount()
  })
})

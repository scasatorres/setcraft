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

beforeEach(() => localStorage.setItem('setcraft.locale', 'es'))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  document.body.innerHTML = ''
})

// Only the network and the clock are replaced.
function network(answer: (method: string, path: string) => Response | Promise<Response>) {
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => answer(init.method ?? 'GET', path))
}

async function open() {
  const router = createAppRouter(createMemoryHistory())
  const view = mount(InvitationsView, {
    attachTo: document.body,
    global: { plugins: [createPinia(), router, createAppI18n()] },
  })
  await flushPromises()
  const button = (text: string) => view.findAll('button').find((b) => b.text() === text)!
  const press = async (text: string) => {
    await button(text).trigger('click')
    await flushPromises()
  }
  const submit = async (label: string) => {
    await view.find('input#invitation-label').setValue(label)
    await view.find('form').trigger('submit')
    await flushPromises()
  }
  return { view, router, button, press, submit }
}

describe('a failed action on the invitations screen', () => {
  // Reading the list works, every change fails.
  beforeEach(() => network((method) => (method === 'GET' ? Response.json(list) : new Response(null, { status: 500 }))))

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
    const { view, submit } = await open()
    await submit('Lucía')

    expectNoticeFocused()
    view.unmount()
  })
})

describe('the invitations screen', () => {
  const entry = list.invitations[0]!

  it('offers to load again inside the error notice', async () => {
    let answers = 0
    network(() => (answers++ ? Response.json(list) : new Response(null, { status: 500 })))
    const { view, press } = await open()
    expect(view.find('[role="alert"] button').text()).toBe('Volver a cargar')

    await press('Volver a cargar')

    expect(view.text()).toContain('Noa')
  })

  it.each([
    ['es', '2026-12-30T12:00:00', 'Caduca en 5 días'],
    ['es', '2026-12-26T09:00:00', 'Caduca en 1 día'],
    ['es', '2026-12-25T23:00:00', 'Caduca hoy'],
    ['en', '2026-12-30T12:00:00', 'Expires in 5 days'],
    ['en', '2026-12-26T09:00:00', 'Expires in 1 day'],
    ['en', '2026-12-25T23:00:00', 'Expires today'],
  ])('says in %s how long a link expiring on %s has left', async (locale, expiresAt, text) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-25T22:00:00') })
    localStorage.setItem('setcraft.locale', locale)
    network(() =>
      Response.json({ ...list, invitations: [{ ...entry, expiresAt: new Date(expiresAt).toISOString() }] }),
    )

    const { view } = await open()

    expect(view.find('li').text()).toContain(text)
  })

  it('puts the panel of Spotify and the removal of who left in one row', async () => {
    network(() =>
      Response.json({ ...list, invitations: [{ ...entry, status: 'left', usedAt: entry.createdAt }] }),
    )

    const { view } = await open()

    const row = view.find('li a').element.parentElement!
    expect([...row.children].map((child) => child.textContent!.trim())).toEqual([
      'Abrir el panel de Spotify',
      'Quitar de la lista',
    ])
  })

  it('does not let the revocation be cancelled while it is being done', async () => {
    let answer: (response: Response) => void = () => {}
    network((method) =>
      method === 'GET' ? Response.json(list) : new Promise<Response>((resolve) => (answer = resolve)),
    )
    const { view, button, press } = await open()
    await press('Anular')
    await press('Anular invitación')
    expect(button('Cancelar').attributes('aria-disabled')).toBe('true')

    await press('Cancelar')

    expect(view.find('dialog').element.open).toBe(true)
    answer(new Response(null, { status: 204 }))
    await flushPromises()
    expect(view.find('dialog').element.open).toBe(false)
  })

  it('does not offer to revoke while another action is being done', async () => {
    network((method) => (method === 'GET' ? Response.json(list) : new Promise<Response>(() => {})))
    const { view, button, press, submit } = await open()
    await submit('Lucía')
    expect(button('Anular').attributes('aria-disabled')).toBe('true')

    await press('Anular')

    expect(view.find('dialog').element.open).toBe(false)
  })

  it.each(['Volver a cargar', null])('goes to the access screen when the access is over (%s)', async (retry) => {
    let over = false
    let reads = 0
    network((_method, path) => {
      // The access holds until the list is asked for; with a retry, that first read fails.
      if (path === '/api/me' && !over) return Response.json({ role: 'owner' })
      if (path === '/api/invitations' && retry && !reads++) return new Response(null, { status: 500 })
      over = true
      return Response.json({ error: 'session_expired' }, { status: 401 })
    })
    const { router, press } = await open()
    if (retry) await press(retry)

    expect(router.currentRoute.value.path).toBe('/entrar')
  })

  it.each([
    [1, 4, 'Anula una invitación pendiente o retira un acceso'],
    [0, 5, 'retira un acceso'],
  ])('explains full seats with %i pending invitations', async (pending, people, text) => {
    network(() => Response.json({ ...list, seats: { people, pending, max: 5 } }))

    const { view } = await open()

    expect(view.text()).toContain(text)
    expect(/anula una invitación/i.test(view.text())).toBe(pending > 0)
  })

  it('takes the user to the full notice when the seats ran out meanwhile', async () => {
    let taken = 1
    network((method) => {
      if (method === 'GET') return Response.json({ ...list, seats: { people: 0, pending: taken, max: 5 } })
      taken = 5
      return new Response(null, { status: 409 })
    })
    const { view, submit } = await open()

    await submit('Lucía')

    expect(view.find('form').exists()).toBe(false)
    expect(document.activeElement?.getAttribute('tabindex')).toBe('-1')
    expect(document.activeElement?.textContent).toContain('No quedan plazas')
  })

  it('tells with the copy button that the link is shown only once', async () => {
    network((method) =>
      method === 'GET'
        ? Response.json(list)
        : Response.json(
            { id: entry.id, link: 'https://setcraft.example/invitacion#abc', label: 'Lucía', expiresAt: entry.expiresAt },
            { status: 201 },
          ),
    )
    const { view, button, submit } = await open()

    await submit('Lucía')

    const described = button('Copiar enlace').attributes('aria-describedby')!
    expect(view.find(`#${described}`).text()).toContain('no se volverá a mostrar')
  })
})

describe('withdrawing an access', () => {
  const used = (id: string) => ({ ...list.invitations[0]!, id, status: 'used', usedAt: '2026-12-24T11:00:00.000Z' })
  // Two with the same label.
  const ids = ['00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000004']

  function server(status = 204) {
    let left = ids.map(used)
    const posted: string[] = []
    network((method, path) => {
      if (method === 'GET') {
        return Response.json({ seats: { people: left.length, pending: 0, max: 5 }, invitations: left })
      }
      posted.push(path)
      if (status !== 500) left = left.filter(({ id }) => !path.includes(id))
      return new Response(null, { status })
    })
    return posted
  }

  it.each([
    ['es', 'Retirar acceso', 'Retirar y borrar datos', 'Acceso de «Noa» retirado', 'Abrir el panel de Spotify'],
    ['en', 'Withdraw access', 'Withdraw and delete data', 'Access of “Noa” withdrawn', 'Open the Spotify dashboard'],
  ])('asks first, and then reminds of the Spotify dashboard (%s)', async (locale, open_, confirm, title, panel) => {
    localStorage.setItem('setcraft.locale', locale)
    const posted = server()
    const { view, press } = await open()

    await press(open_)
    expect(view.find('dialog').element.open).toBe(true)
    expect(posted).toEqual([])
    await press(confirm)

    expect(posted).toEqual([`/api/invitations/${ids[0]}/withdraw`])
    expect(view.find('dialog').element.open).toBe(false)
    expect(view.findAll('li')).toHaveLength(1)
    expect(document.activeElement?.textContent).toContain(title)
    const link = document.activeElement!.querySelector('a')!
    expect(link.textContent!.trim()).toBe(panel)
    expect(link.getAttribute('href')).toBe('https://developer.spotify.com/dashboard')
    view.unmount()
  })

  it('does nothing when cancelled', async () => {
    const posted = server()
    const { view, press } = await open()

    await press('Retirar acceso')
    await press('Cancelar')

    expect(view.find('dialog').element.open).toBe(false)
    expect(posted).toEqual([])
    view.unmount()
  })

  it.each([
    [409, 'Personas e invitaciones'],
    [500, 'No se ha podido completar'],
  ])('does not say it was withdrawn when the answer is %i', async (status, focused) => {
    server(status)
    const { view, press } = await open()

    await press('Retirar acceso')
    await press('Retirar y borrar datos')

    expect(view.text()).not.toContain('retirado')
    expect(document.activeElement?.textContent).toContain(focused)
    view.unmount()
  })
})

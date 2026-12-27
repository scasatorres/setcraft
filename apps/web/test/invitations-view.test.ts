// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import { createAppI18n } from '../src/i18n'
import { createAppRouter } from '../src/router'
import App from '../src/App.vue'
import AppToast from '../src/components/AppToast.vue'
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
      rejectedAt: null,
    },
    {
      id: '00000000-0000-4000-8000-000000000002',
      label: 'Teo',
      status: 'revoked',
      createdAt: '2026-12-01T10:00:00.000Z',
      expiresAt: '2026-12-08T10:00:00.000Z',
      revokedAt: '2026-12-02T10:00:00.000Z',
      usedAt: null,
      rejectedAt: null,
    },
  ],
}

beforeEach(() => localStorage.setItem('setcraft.locale', 'es'))
afterEach(() => {
  sessionStorage.clear()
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
  const global = { plugins: [createPinia(), router, createAppI18n()] }
  // The notifications are drawn by the app around the screen.
  mount(AppToast, { attachTo: document.body, global })
  const view = mount(InvitationsView, {
    attachTo: document.body,
    global,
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
    expect(document.activeElement?.getAttribute('role')).toBe('alert')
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

describe('an answer that arrives after leaving the invitations screen', () => {
  it('says nothing and leaves the focus where it is', async () => {
    let fail: () => void = () => {}
    network((method) =>
      method === 'GET' ? Response.json(list) : new Promise<Response>((resolve) => (fail = () => resolve(new Response(null, { status: 500 })))),
    )
    const { view, submit } = await open()
    await submit('Lucía')
    view.unmount()
    document.body.insertAdjacentHTML('beforeend', '<input id="elsewhere">')
    document.getElementById('elsewhere')!.focus()

    fail()
    await flushPromises()

    expect(document.querySelector('[data-toast]')).toBeNull()
    expect(document.activeElement?.id).toBe('elsewhere')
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
    // The button is gone with the notice.
    expect(document.activeElement?.tagName).toBe('H1')
    view.unmount()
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

  it('tells the seats apart by filled, striped and empty', async () => {
    network(() => Response.json({ ...list, seats: { people: 2, pending: 1, max: 5 } }))

    const { view } = await open()

    expect(view.findAll('[data-seat]').map((seat) => seat.attributes('data-seat'))).toEqual([
      'taken', 'taken', 'pending', 'free', 'free',
    ])
  })

  it.each([
    ['pending', 'Pendiente'],
    ['used', 'Usada'],
    ['expired', 'Caducada'],
    ['revoked', 'Anulada'],
    ['left', 'Se fue'],
  ])('shows the status %s with a mark and its name', async (status, name) => {
    const at = entry.createdAt
    network(() => Response.json({ ...list, invitations: [{ ...entry, status, usedAt: at, revokedAt: at }] }))

    const { view } = await open()

    const mark = view.get('li [data-mark]')
    expect(mark.attributes('data-mark')).toBe(status)
    expect(mark.element.parentElement!.textContent!.trim()).toBe(name)
  })

  it('puts the panel of Spotify of who left under their removal', async () => {
    network(() =>
      Response.json({ ...list, invitations: [{ ...entry, status: 'left', usedAt: entry.createdAt }] }),
    )

    const { view } = await open()

    const link = view.get('li a').element
    expect(link.textContent!.trim()).toBe('Abrir el panel de Spotify')
    expect(link.previousElementSibling!.textContent).toContain('Quitar de la lista')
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
      if (status === 204) left = left.filter(({ id }) => !path.includes(id))
      // Refused because they had deleted their own data.
      if (status === 409) left = left.map((i) => (path.includes(i.id) ? { ...i, status: 'left' } : i))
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

  it('keeps the line through other actions, until another access is withdrawn', async () => {
    const used3 = { ...used(ids[0]!), label: 'Marta' }
    const used4 = { ...used(ids[1]!), label: 'Sergio' }
    const revoked = list.invitations[1]!
    let left: { id: string }[] = [used3, used4, revoked]
    network((method, path) => {
      if (method === 'GET') return Response.json({ seats: { people: 2, pending: 0, max: 5 }, invitations: left })
      left = left.filter(({ id }) => !path.includes(id))
      return new Response(null, { status: 204 })
    })
    const { view, press } = await open()
    await press('Retirar acceso')
    await press('Retirar y borrar datos')

    await press('Quitar de la lista')

    expect(view.text()).toContain('Acceso de «Marta» retirado')

    await press('Retirar acceso')
    await press('Retirar y borrar datos')

    expect(view.text()).toContain('Acceso de «Sergio» retirado')
    expect(view.text()).not.toContain('«Marta»')
    expect(document.activeElement?.textContent).toContain('«Sergio»')
    view.unmount()
  })

  it('leaves the focus on the title when loading again with a line already shown', async () => {
    let left: { id: string }[] = [used(ids[0]!), list.invitations[1]!]
    let failRead = false
    network((method, path) => {
      if (method === 'GET') {
        if (failRead) {
          failRead = false
          return new Response(null, { status: 500 })
        }
        return Response.json({ seats: { people: 1, pending: 0, max: 5 }, invitations: left })
      }
      failRead = method === 'DELETE'
      left = left.filter(({ id }) => !path.includes(id))
      return new Response(null, { status: 204 })
    })
    const { view, press } = await open()
    await press('Retirar acceso')
    await press('Retirar y borrar datos')
    await press('Quitar de la lista')

    await press('Volver a cargar')

    expect(view.text()).toContain('Acceso de «Noa» retirado')
    expect(document.activeElement?.tagName).toBe('H1')
    view.unmount()
  })

  it('keeps the earlier line and says the failure when the next withdrawal fails', async () => {
    let left = ids.map(used)
    let sends = 0
    network((method, path) => {
      if (method === 'GET') return Response.json({ seats: { people: left.length, pending: 0, max: 5 }, invitations: left })
      if (sends++) return new Response(null, { status: 500 })
      left = left.filter(({ id }) => !path.includes(id))
      return new Response(null, { status: 204 })
    })
    const { view, press } = await open()
    await press('Retirar acceso')
    await press('Retirar y borrar datos')

    await press('Retirar acceso')
    await press('Retirar y borrar datos')

    expect(view.text()).toContain('Acceso de «Noa» retirado')
    expect(document.activeElement?.textContent).toContain('No se ha podido completar')
    view.unmount()
  })

  it('replaces the earlier line when a lost withdrawal is sent again and found done', async () => {
    let left = ids.map((id, i) => ({ ...used(id), label: ['Marta', 'Sergio'][i]! }))
    let sends = 0
    network((method, path) => {
      if (method === 'GET') return Response.json({ seats: { people: left.length, pending: 0, max: 5 }, invitations: left })
      left = left.filter(({ id }) => !path.includes(id))
      // Marta is withdrawn; Sergio too, but that answer is lost.
      if (++sends === 2) throw new TypeError('lost')
      return new Response(null, { status: sends === 1 ? 204 : 409 })
    })
    const { view, press } = await open()
    for (let i = 0; i < 2; i++) {
      await press('Retirar acceso')
      await press('Retirar y borrar datos')
    }
    expect(view.text()).toContain('«Marta» retirado')

    await press('Retirar acceso')
    await press('Retirar y borrar datos')

    expect(view.text()).toContain('«Sergio» retirado')
    expect(view.text()).not.toContain('«Marta»')
    view.unmount()
  })

  it('adds a line for a lost withdrawal that only reading the list brings to light', async () => {
    let left = ids.map((id, i) => ({ ...used(id), label: ['Marta', 'Sergio'][i]! }))
    let sends = 0
    network((method, path) => {
      if (method === 'GET') return Response.json({ seats: { people: left.length, pending: 0, max: 5 }, invitations: left })
      left = left.filter(({ id }) => !path.includes(id))
      if (!sends++) throw new TypeError('lost')
      return new Response(null, { status: 204 })
    })
    const { view, press } = await open()
    await press('Retirar acceso')
    await press('Retirar y borrar datos')
    // The list was not read again: Sergio is the second one on screen.
    await view.findAll('button').filter((b) => b.text() === 'Retirar acceso')[1]!.trigger('click')
    await press('Retirar y borrar datos')

    expect(view.text()).toContain('«Marta» retirado')
    expect(view.text()).toContain('«Sergio» retirado')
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

describe('a withdrawal whose answer is lost', () => {
  const id = '00000000-0000-4000-8000-000000000003'
  const used = { ...list.invitations[0]!, id, status: 'used', usedAt: '2026-12-24T11:00:00.000Z' }

  /** The first withdrawal gets no answer, and leaves the list as `after` says. */
  function server(after: object[]) {
    const state = { entries: [used] as object[], sends: 0, reads: true }
    network((method) => {
      if (method === 'GET') {
        if (!state.reads) throw new TypeError('offline')
        return Response.json({ seats: { people: 0, pending: 0, max: 5 }, invitations: state.entries })
      }
      if (!state.sends++) {
        state.entries = after
        throw new TypeError('lost')
      }
      return new Response(null, { status: 409 })
    })
    return state
  }

  async function lose(screen: Awaited<ReturnType<typeof open>>) {
    await screen.press('Retirar acceso')
    await screen.press('Retirar y borrar datos')
    expect(document.querySelector('[data-toast]')!.textContent).toContain('No se ha podido completar')
    expect(screen.view.text()).not.toContain('retirado')
  }

  function expectReminder() {
    expect(document.activeElement?.textContent).toContain('Acceso de «Noa» retirado')
    expect(document.activeElement?.querySelector('a')?.getAttribute('href')).toBe(
      'https://developer.spotify.com/dashboard',
    )
  }

  it('reminds of the Spotify account when it is sent again', async () => {
    server([])
    const screen = await open()
    await lose(screen)

    await screen.press('Retirar acceso')
    await screen.press('Retirar y borrar datos')

    expectReminder()
    screen.view.unmount()
  })

  it('reminds when the page is loaded again instead', async () => {
    server([])
    const first = await open()
    await lose(first)
    first.view.unmount()

    const second = await open()

    expectReminder()
    second.view.unmount()
    // Once seen and left behind, it does not come back.
    const third = await open()
    expect(third.view.text()).not.toContain('retirado')
    third.view.unmount()
  })

  it('reminds once the list can be read, when it could not after the answer', async () => {
    const state = server([])
    const screen = await open()
    await lose(screen)
    state.reads = false
    await screen.press('Retirar acceso')
    await screen.press('Retirar y borrar datos')
    expect(screen.view.text()).not.toContain('retirado')

    state.reads = true
    await screen.press('Volver a cargar')

    expectReminder()
    screen.view.unmount()
  })

  it.each([
    ['still has access', [used]],
    ['deleted their own data', [{ ...used, status: 'left' }]],
  ])('does not remind when the person %s', async (_case, after) => {
    server(after)
    const screen = await open()
    await lose(screen)

    await screen.press('Retirar acceso')
    await screen.press('Retirar y borrar datos')

    expect(screen.view.text()).not.toContain('retirado')
    screen.view.unmount()
  })
})

describe('an account that Spotify did not admit', () => {
  // Two with the same label.
  const ids = ['00000000-0000-4000-8000-000000000005', '00000000-0000-4000-8000-000000000006']
  const refused = (id: string) => ({ ...list.invitations[0]!, id, rejectedAt: '2026-12-25T10:00:00.000Z' })

  function server(waiting = ids, status = 204) {
    let left = [...waiting]
    const posted: string[] = []
    network((method, path) => {
      if (path === '/api/me') return Response.json({ role: 'owner', waiting: left.length })
      if (method === 'GET') {
        return Response.json({
          seats: { people: 0, pending: waiting.length, max: 5 },
          invitations: waiting.map((id) => (left.includes(id) ? refused(id) : { ...refused(id), rejectedAt: null })),
        })
      }
      posted.push(path)
      if (status !== 500) left = left.filter((id) => !path.includes(id))
      return new Response(null, { status })
    })
    return posted
  }

  async function openApp(path = '/invitaciones') {
    const router = createAppRouter(createMemoryHistory())
    const pinia = createPinia()
    // The guard of the router reads the store before the app is mounted.
    setActivePinia(pinia)
    await router.push(path)
    const view = mount(App, { attachTo: document.body, global: { plugins: [pinia, router, createAppI18n()] } })
    await flushPromises()
    const link = () => view.find('nav a[href="/invitaciones"]')
    const press = async () => {
      await view.findAll('button').find((b) => b.text() === done())!.trigger('click')
      await flushPromises()
    }
    const done = () => (localStorage.getItem('setcraft.locale') === 'en' ? 'I have added it' : 'Ya la he añadido')
    return { view, router, link, press }
  }

  it.each([
    ['es', 'Intentó entrar el 25 dic, pero Spotify no admite su cuenta.', '2 cuentas por añadir en Spotify', '1 cuenta por añadir en Spotify'],
    ['en', 'They tried to sign in on Dec 25, but Spotify does not admit their account.', '2 accounts to add in Spotify', '1 account to add in Spotify'],
  ])('is told in %s on its card and in the navigation until the owner adds it', async (locale, text, two, one) => {
    localStorage.setItem('setcraft.locale', locale)
    const posted = server()
    const { view, link, press } = await openApp()
    expect(view.find('li').text()).toContain(text)
    expect(view.find('li a').attributes('href')).toBe('https://developer.spotify.com/dashboard')
    expect(link().text()).toContain(two)

    await press()

    expect(posted).toEqual([`/api/invitations/${ids[0]}/registered`])
    expect(view.findAll('li')[0]!.text()).not.toContain(text)
    expect(link().text()).toContain(one)
    expect(document.activeElement?.tagName).toBe('H2')

    await press()

    expect(link().text()).not.toContain('Spotify')
    view.unmount()
  })

  it.each([
    [409, 'H2'],
    [500, 'DIV'],
  ])('moves the focus on when the answer is %i', async (status, focused) => {
    server([ids[0]!], status)
    const { view, press } = await openApp()

    await press()

    expect(document.activeElement?.tagName).toBe(focused)
    view.unmount()
  })

  it('is counted on any screen, and not at all when there is none', async () => {
    server()
    const busy = await openApp('/cuenta')
    expect(busy.link().text()).toContain('2 cuentas por añadir en Spotify')
    busy.view.unmount()

    server([])
    const idle = await openApp('/cuenta')
    expect(idle.link().text()).toBe('Invitaciones')
    idle.view.unmount()
  })
})

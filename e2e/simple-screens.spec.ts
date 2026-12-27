// Acceptance criteria of the visual refresh, slice 6: access, my sets, account and status.
import type { Page, Route } from '@playwright/test'
import { WEB_WITHOUT_SPOTIFY } from './env'
import { expect, signIn, spotifyMode, sql, test } from './helpers'
import { invite, ownerApi } from './invitations'
import { createSet } from './set-edit'

const SHOTS = process.env.SHOTS_DIR ?? 'e2e/.screens'
const SIZES = [
  { width: 375, height: 667 },
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
]
const SHOT_SIZES = [{ width: 375, height: 667 }, SIZES[1]!, SIZES[2]!, SIZES[3]!]

let problems: string[] = []
// WebKit reports the styles Playwright itself injects to take a screenshot as CSP violations.
let capturing = false
test.beforeEach(async ({ page }) => {
  test.skip(test.info().project.name === 'mobile', 'sizes are set by hand: once per engine is enough')
  await sql('delete from sets; delete from bans; delete from track_overrides')
  problems = []
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (m) => /Content.Security.Policy/i.test(m.text()) && !(capturing && test.info().project.name === 'webkit') && problems.push(m.text()))
})
test.afterEach(() => expect(problems).toEqual([]))

/** Sideways scroll of any box, content outside the screen and text cut with an ellipsis. */
const overflow = (page: Page) =>
  page.evaluate(() => {
    const root = document.documentElement
    const bad: string[] = []
    if (root.scrollWidth > root.clientWidth) bad.push(`page ${root.scrollWidth - root.clientWidth}px`)
    for (const e of document.querySelectorAll('main, main *, dialog[open], dialog[open] *')) {
      if (!e.checkVisibility() || e.closest('.sr-only') || e.matches('input, [data-thumb]')) continue
      const box = e.getBoundingClientRect()
      const name = `${e.tagName} "${e.textContent!.trim().slice(0, 30)}"`
      if (box.right > root.clientWidth + 0.5 || box.left < -0.5) bad.push(`${name} outside`)
      const style = getComputedStyle(e)
      if (e.scrollWidth > e.clientWidth + 1 && style.overflowX !== 'visible') bad.push(`${name} scrolls or clips`)
      if (style.textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth) bad.push(`${name} ellipsis`)
    }
    return bad
  })

const small = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('header a[href], header button, main a[href], main button, main input, dialog[open] button, dialog[open] input')].flatMap((e) => {
      if (!e.checkVisibility() || e.closest('.sr-only')) return []
      // A checkbox is pressed through its label.
      const target = e.matches('input[type=checkbox]') ? (e.closest('label') ?? e) : e
      const { width, height } = target.getBoundingClientRect()
      return width < 43.5 || height < 43.5 ? [`${e.tagName} "${e.textContent!.trim()}" ${width}x${height}`] : []
    }),
  )

const blurred = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('*')].flatMap((e) =>
      ['', '::before', '::after', '::backdrop']
        .filter((p) => {
          const style = getComputedStyle(e, p || null)
          const value = style.backdropFilter || (style as unknown as Record<string, string>).webkitBackdropFilter
          return !!value && value !== 'none'
        })
        .map((p) => `${e.tagName}${p}`),
    ),
  )

const moving = (page: Page) =>
  page.evaluate(() => [
    ...document.getAnimations().map((a) => `running ${(a as CSSAnimation).animationName ?? a.constructor.name}`),
    ...[...document.querySelectorAll('*')]
      .filter((e) => {
        const s = getComputedStyle(e)
        return s.animationName !== 'none' || s.transitionDuration.split(',').some((d) => parseFloat(d) > 0.001)
      })
      .map((e) => `${e.tagName}.${e.getAttribute('class')}`),
  ])

/** The screen as it is, at the four sizes: nothing sideways and every target reachable. */
async function fits(page: Page, name: string) {
  for (const size of SIZES) {
    await page.setViewportSize(size)
    const at = `${name} ${size.width}`
    await expect.poll(() => overflow(page), at).toEqual([])
    expect(await small(page), at).toEqual([])
  }
}

async function shots(page: Page, name: string) {
  if (test.info().project.name !== 'desktop') name = `${test.info().project.name}-${name}`
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(scheme)
    for (const size of SHOT_SIZES) {
      await page.setViewportSize(size)
      capturing = true
      await page.screenshot({ path: `${SHOTS}/${name}-${scheme}-${size.width}.png`, fullPage: true, caret: 'initial' })
      capturing = false
    }
  }
  await page.emulateMedia({ colorScheme: 'light' })
}

/** The box of a state: a 3px edge as shape, with its title and text. */
async function notice(page: Page, title: string, text: string | RegExp) {
  const box = page.locator('main').locator('div').filter({ has: page.locator('strong', { hasText: title }) }).last()
  await expect(box.locator('strong')).toHaveText(title)
  await expect(box.locator('p')).toHaveText(text)
  await expect(box).toBeVisible()
  expect(await box.evaluate((e) => getComputedStyle(e).borderLeftWidth), title).toBe('3px')
}

/** Every control of the page is reached with Tab, and shows the focus ring. */
async function tabbed(page: Page, expected: number) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.mouse.click(1, 1)
  const seen = new Set<string>()
  // WebKit leaves links out of Tab unless Alt is held, as Safari does.
  const key = test.info().project.name === 'webkit' ? 'Alt+Tab' : 'Tab'
  for (let i = 0; i < expected + 25; i++) {
    await page.keyboard.press(key)
    const focus = await page.evaluate(() => {
      const e = document.activeElement as HTMLElement | null
      if (!e || e === document.body || !e.closest('main')) return null
      const ringed = [e, e.closest('label')].some((x) => {
        if (!x) return false
        const s = getComputedStyle(x)
        return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2
      })
      const all = [...document.querySelectorAll('main *')]
      return { id: `${all.indexOf(e)} ${e.tagName} ${e.textContent!.trim().slice(0, 30)}`, ringed }
    })
    if (!focus) continue
    expect(focus.ringed, `focus ring on ${focus.id}`).toBe(true)
    seen.add(focus.id)
  }
  expect([...seen].length, [...seen].join('\n')).toBe(expected)
}

/** Holds the requests of a path until released. */
async function hold(page: Page, path: string) {
  const held: Route[] = []
  await page.route(path, (route) => {
    held.push(route)
  })
  return {
    count: () => held.length,
    release: async () => {
      for (const route of held) await route.continue()
      await page.unroute(path)
    },
  }
}

/** Fails the first request of a method to a path; the next ones go through. */
async function failOnce(page: Page, path: string, method: string) {
  const sent = { n: 0 }
  await page.route(path, (route) => {
    if (route.request().method() !== method) return route.fallback()
    return ++sent.n === 1 ? route.fulfill({ status: 500, json: {} }) : route.fallback()
  })
  return sent
}

const LONG = 'Supercalifragilisticoespialidososinunsoloespacioquepartirjamas'

async function seedAccount() {
  const user = (await sql("select id from users where role = 'owner'"))[0]!.id as string
  await sql(`
    insert into artists (spotify_id, name) select lpad('a' || i, 22, '0'), 'Artista' || i || '${LONG}${LONG}' from generate_series(1, 4) i;
    insert into tracks (spotify_id, title, title_key, popularity, source)
      select lpad('t' || i, 22, '0'), i || '${LONG}${LONG}', 'k' || i, 50, 'reccobeats' from generate_series(1, 30) i;
    insert into track_artists (track_id, artist_id, position)
      select lpad('t' || i, 22, '0'), lpad('a' || a, 22, '0'), a from generate_series(1, 30) i, generate_series(1, 4) a;
    insert into track_overrides (user_id, track_id, bpm, camelot)
      select '${user}', lpad('t' || i, 22, '0'), 150, '12B' from generate_series(1, 30) i;
    insert into bans (user_id, kind, spotify_id, name, artists)
      select '${user}', case when i % 2 = 0 then 'artist' else 'track' end, 'ban' || i, i || '${LONG}${LONG}',
        case when i % 2 = 0 then array[]::text[] else array['${LONG}${LONG}', '${LONG}'] end
      from generate_series(1, 30) i;
  `)
}

const card = (page: Page, heading: string) =>
  page.locator('main section').filter({ has: page.getByRole('heading', { name: heading, exact: true }) })
const enter = (page: Page) => page.getByRole('button', { name: 'Entrar con Spotify' })

// ---------- Access ----------

const LOGIN_STATES = {
  denegado: ['No diste permiso en Spotify', /^Sin él no podemos/, 'Intentar otra vez'],
  'sin-invitacion': ['Necesitas una invitación', /^Esa cuenta de Spotify/, 'Entrar con otra cuenta'],
  'sin-alta': ['Spotify todavía no admite tu cuenta', /^Pide al propietario/, null],
  intentos: ['Demasiados intentos', 'Espera unos minutos y vuelve a probar.', null],
  'no-disponible': ['No se puede entrar ahora', /^No hemos podido/, null],
} as const

test('access: normal and every state of a login, with shape and text', async ({ page }) => {
  test.setTimeout(150_000)
  await page.goto('/entrar')
  await expect(enter(page)).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Prepara tu sesión por fases')
  await fits(page, 'access')
  await shots(page, 'acceso-normal')

  for (const [state, [title, text, action]] of Object.entries(LOGIN_STATES)) {
    await sql('delete from invitations; delete from users; delete from usage_counters')
    await spotifyMode(
      state === 'sin-invitacion' ? { user: 'stranger-id' } : state === 'sin-alta' ? { profileStatus: 403 } : state === 'denegado' ? { deny: true } : {},
    )
    await page.context().clearCookies()
    await page.goto(state === 'no-disponible' ? `${WEB_WITHOUT_SPOTIFY}/entrar` : '/entrar')
    if (state === 'intentos') {
      for (let i = 0; i < 10; i++) await page.request.post('/api/auth/login', { headers: { origin: 'http://127.0.0.1:4173' } })
    }
    // Without Spotify settings the screen says so by itself.
    if (state !== 'no-disponible') await enter(page).click()
    await notice(page, title, text)
    const button = page.locator('main button')
    await expect(button).toHaveCount(1)
    if (action) await expect(button).toHaveText(action)
    await fits(page, state)
    await shots(page, `acceso-${state}`)
    await tabbed(page, 1)
  }
})

test('access: expired access and deleted data', async ({ page }) => {
  await signIn(page.request)
  await page.goto('/cuenta')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cuenta')
  await sql("update web_sessions set expires_at = now() - interval '1 second'")
  await page.reload()
  await notice(page, 'Tu acceso ha caducado', 'Vuelve a entrar con Spotify para continuar.')
  await fits(page, 'expired')
  await shots(page, 'acceso-expirado')

  await sql('delete from usage_counters')
  await signIn(page.request)
  await page.goto('/cuenta')
  await page.getByRole('button', { name: 'Desconectar y borrar mis datos' }).click()
  await page.getByRole('dialog').getByRole('checkbox').check()
  await page.getByRole('dialog').getByRole('button', { name: 'Borrar mis datos' }).click()
  await notice(page, 'Datos borrados', /^Las listas que exportaste/)
  await fits(page, 'deleted')
  await shots(page, 'acceso-borrado')
})

const spoil = {
  invitacion: null,
  usada: 'update invitations set used_at = now()',
  caducada: "update invitations set expires_at = now() - interval '1 second'",
  anulada: 'update invitations set revoked_at = now()',
  invalido: 'delete from invitations',
} as const
const INVITE_TITLES = {
  invitacion: 'Invitación válida',
  usada: 'Esta invitación ya se usó',
  caducada: 'Esta invitación ha caducado',
  anulada: 'Esta invitación se anuló',
  invalido: 'Este enlace no es válido',
}

for (const [state, change] of Object.entries(spoil)) {
  test(`access: invitation ${state}, with shape and text`, async ({ page }) => {
    const owner = await ownerApi()
    const { link } = await invite(owner, 'Marta')
    if (change) await sql(change)
    await page.goto(link)
    const title = INVITE_TITLES[state as keyof typeof spoil]
    await notice(page, title, /.{20,}/)
    await expect(page.locator('main button')).toHaveCount(state === 'invitacion' || state === 'usada' ? 1 : 0)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(state === 'invitacion' ? 'Te han invitado a setcraft' : 'Prepara tu sesión por fases')
    await fits(page, state)
    await shots(page, `acceso-${state}`)
  })
}

test('access in English: same states translated, language and keyboard', async ({ page }) => {
  await spotifyMode({ deny: true })
  await page.goto('/entrar')
  await enter(page).click()
  await notice(page, 'No diste permiso en Spotify', /^Sin él/)
  await page.getByRole('button', { name: 'English' }).press('Enter')
  await notice(page, 'You did not give permission in Spotify', /^Without it/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Build your set in phases')
  await fits(page, 'english access')
  await page.getByRole('button', { name: 'Español' }).press('Enter')
  await notice(page, 'No diste permiso en Spotify', /^Sin él/)
})

// ---------- My sets ----------

test('my sets: loading, error with retry, empty', async ({ page }) => {
  await signIn(page.request)
  let sent = 0
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route('**/api/sets', async (route) => {
    sent++
    if (sent === 1) {
      await held
      return route.fulfill({ status: 500, json: {} })
    }
    return route.continue()
  })
  await page.goto('/')
  await expect(page.locator('main').getByRole('status').filter({ hasText: 'Cargando tus sesiones' })).toHaveCount(1)
  expect(await page.locator('main [role=status] *, main [aria-hidden=true]').count()).toBeGreaterThan(0)
  await fits(page, 'sets loading')
  await shots(page, 'sesiones-cargando')
  release()
  await notice(page, 'No se han podido cargar tus sesiones', /^Siguen guardadas/)
  await fits(page, 'sets error')
  await shots(page, 'sesiones-error')
  await page.getByRole('button', { name: 'Volver a cargar' }).press('Enter')
  await expect(page.getByText('Todavía no tienes sesiones')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Crear tu primera sesión' })).toBeVisible()
  expect(sent).toBe(2)
  await fits(page, 'sets empty')
  await shots(page, 'sesiones-vacia')
  await tabbed(page, 1)
})

test('my sets: many, with names of 60 unbroken letters, open with the keyboard', async ({ page }) => {
  await signIn(page.request)
  const id = await createSet(page.request, { name: LONG.slice(0, 60) })
  await sql(`
    create temp table copy as select * from sets where id = '${id}';
    do $$ declare n uuid; begin for i in 1..23 loop
      n := gen_random_uuid();
      update copy set id = n, name = case when i % 2 = 0 then repeat('W', 60) else 'Viernes ' || i end;
      insert into sets select * from copy;
      insert into set_phases select n, position, key, minutes, bpm_from, bpm_to from set_phases where set_id = '${id}';
    end loop; end $$;
  `)
  await page.goto('/')
  await expect(page.locator('main li a')).toHaveCount(24)
  await expect(page.locator('main li h2').filter({ hasText: 'W'.repeat(60) })).toHaveCount(11)
  await fits(page, 'sets full')
  await shots(page, 'sesiones-lista')
  await tabbed(page, 25)
  const first = page.locator('main li a').first()
  const href = await first.getAttribute('href')
  await first.press('Enter')
  await expect(page).toHaveURL(new RegExp(`${href}$`))
})

// ---------- Account ----------

test('account: empty, maximum data with long names, lift and restore by keyboard', async ({ page }) => {
  test.setTimeout(90_000)
  await signIn(page.request)
  await page.goto('/cuenta')
  await expect(page.getByText('No tienes nada vetado.')).toBeVisible()
  await expect(page.getByText('No has corregido nada.')).toBeVisible()
  await fits(page, 'account empty')
  await shots(page, 'cuenta-vacia')
  // 2 languages (one stop), theme (one stop), switch, logout and delete.
  await tabbed(page, 5)

  await seedAccount()
  await page.reload()
  const bans = card(page, 'Vetos')
  const fixes = card(page, 'Tus correcciones')
  await expect(bans.locator('li')).toHaveCount(30)
  await expect(fixes.locator('li')).toHaveCount(30)
  await expect(fixes.getByText('150 BPM, 12B')).toHaveCount(30)
  await expect(bans.getByText('Artista', { exact: true })).toHaveCount(15)
  await expect(bans.getByText(/^Canción de /)).toHaveCount(15)
  await fits(page, 'account full')
  await shots(page, 'cuenta-datos')
  await tabbed(page, 65)

  await bans.getByRole('button').first().press('Enter')
  await expect(bans.locator('li')).toHaveCount(29)
  await expect.poll(() => page.evaluate(() => document.activeElement!.closest('section')?.querySelector('h2')?.textContent)).toBe('Vetos')
  await fixes.getByRole('button').first().press('Enter')
  await expect(fixes.locator('li')).toHaveCount(29)
  await expect.poll(() => page.evaluate(() => document.activeElement!.closest('section')?.querySelector('h2')?.textContent)).toBe('Tus correcciones')
})

for (const [name, path, heading, errorTitle, empty] of [
  ['bans', '**/api/bans', 'Vetos', 'No se han podido cargar tus vetos', 'No tienes nada vetado.'],
  ['corrections', '**/api/corrections', 'Tus correcciones', 'No se han podido cargar tus correcciones', 'No has corregido nada.'],
] as const) {
  test(`account: ${name} loading, load error and retry`, async ({ page }) => {
    await signIn(page.request)
    let sent = 0
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    await page.route(path, async (route) => {
      if (++sent > 1) return route.continue()
      await held
      return route.fulfill({ status: 500, json: {} })
    })
    await page.goto('/cuenta')
    await expect(card(page, heading).getByRole('status').filter({ hasText: /Cargando/ })).toHaveCount(1)
    await fits(page, `${name} loading`)
    await shots(page, `cuenta-${name}-cargando`)
    release()
    await notice(page, errorTitle, /^Siguen guardad/)
    await fits(page, `${name} error`)
    await shots(page, `cuenta-${name}-error`)
    await card(page, heading).getByRole('button', { name: 'Volver a cargar' }).press('Enter')
    await expect(card(page, heading).getByText(empty)).toBeVisible()
    expect(sent).toBe(2)
  })
}

test('account: a failed lift and a failed restore are told, and work when tried again', async ({ page }) => {
  await signIn(page.request)
  await seedAccount()
  for (const [heading, path, rest] of [['Vetos', '**/api/bans/*', 'bans'], ['Tus correcciones', '**/api/corrections/*', 'track_overrides']] as const) {
    const sent = await failOnce(page, path, 'DELETE')
    await page.goto('/cuenta')
    const section = card(page, heading)
    await expect(section.locator('li')).toHaveCount(30)
    await section.getByRole('button').first().click()
    const toast = page.locator('[data-toast]:not([inert])')
    await expect(toast).toContainText('No se ha confirmado el cambio')
    await expect(toast).toContainText('Comprueba tu conexión y vuelve a intentarlo.')
    await fits(page, `${rest} failed`)
    await expect(section.locator('li')).toHaveCount(30)
    await section.locator('li button').first().click()
    await expect(section.locator('li')).toHaveCount(29)
    await expect(toast.filter({ hasText: 'No se ha confirmado el cambio' })).toHaveCount(0)
    expect(sent.n).toBe(2)
    await expect.poll(async () => Number((await sql(`select count(*) as n from ${rest}`))[0]!.n)).toBe(29)
  }
})

test('account: language, delete dialog and logout are still there', async ({ page }) => {
  await signIn(page.request)
  await page.goto('/cuenta')
  await page.getByRole('radio', { name: 'English' }).check()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Account')
  for (const heading of ['Appearance', 'Bans', 'Your corrections', 'This device', 'Your data']) {
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible()
  }
  await fits(page, 'account english')
  await page.getByRole('radio', { name: 'Español' }).check()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cuenta')

  const open = page.getByRole('button', { name: 'Desconectar y borrar mis datos' })
  await open.press('Enter')
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('Se borran ahora tus sesiones')).toBeVisible()
  await expect(dialog.getByText('El propietario conserva el apodo')).toHaveCount(0)
  await fits(page, 'delete dialog')
  await shots(page, 'cuenta-borrar')
  await page.keyboard.press('Escape')
  await expect(open).toBeFocused()

  const sent = await failOnce(page, '**/api/auth/logout', 'POST')
  const logout = page.getByRole('button', { name: 'Salir en este dispositivo' })
  await logout.press('Enter')
  const toast = page.locator('[data-toast]:not([inert])')
  await expect(toast).toContainText('No has salido')
  await expect(toast).toContainText('Ha fallado la conexión')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cuenta')
  await logout.press('Enter')
  await expect(enter(page)).toBeVisible()
  expect(sent.n).toBe(2)
})

// ---------- Status ----------

test('status: checking, up, database down, API unreachable and back', async ({ page }) => {
  const held = await hold(page, '**/api/health')
  await page.goto('/estado')
  const api = page.getByTestId('status-api')
  const database = page.getByTestId('status-database')
  const mark = async (row: typeof api) =>
    row.locator('[data-mark]').evaluate((e) => {
      const s = getComputedStyle(e)
      return `${s.width} ${s.height} ${s.borderRadius} ${s.borderTopWidth} ${s.borderTopStyle} ${s.backgroundColor === 'rgba(0, 0, 0, 0)' ? 'hollow' : 'filled'} ${e.textContent}`
    })
  await expect(api).toContainText('Comprobando')
  await expect(database).toContainText('Comprobando')
  const checking = await mark(api)
  await fits(page, 'status checking')
  await shots(page, 'estado-comprobando')
  await held.release()
  await expect(api).toContainText('Operativa')
  await expect(database).toContainText('Operativa')
  const up = await mark(api)
  await fits(page, 'status up')
  await shots(page, 'estado-operativo')

  const retry = page.getByRole('button', { name: 'Comprobar de nuevo' })
  await page.route('**/api/health', (route) => route.fulfill({ status: 503, json: { api: 'up', database: 'down' } }))
  await retry.press('Enter')
  await expect(database).toContainText('Caída')
  await expect(api).toContainText('Operativa')
  await expect(page.getByRole('alert')).toContainText('Algo no responde')
  const down = await mark(database)
  await fits(page, 'status database down')
  await shots(page, 'estado-base-caida')

  await page.unroute('**/api/health')
  await page.route('**/api/health', (route) => route.abort())
  await retry.press('Enter')
  await expect(api).toContainText('Caída')
  await expect(database).toContainText('Sin datos')
  const unknown = await mark(database)
  await fits(page, 'status api down')
  await shots(page, 'estado-api-caida')
  // Each value has its own shape, not only its own color.
  expect(new Set([checking, up, down, unknown]).size, [checking, up, down, unknown].join(' | ')).toBe(4)
  await tabbed(page, 1)

  await page.unroute('**/api/health')
  await retry.press('Enter')
  await expect(database).toContainText('Operativa')
  await expect(page.getByRole('alert')).toHaveCount(0)
})

// ---------- Across the four screens ----------

async function everyScreen(page: Page, check: (name: string) => Promise<void>) {
  await page.goto('/entrar')
  await expect(enter(page)).toBeVisible()
  await check('access')
  await signIn(page.request)
  await createSet(page.request)
  await seedAccount()
  await page.goto('/')
  await expect(page.locator('main li a')).toHaveCount(1)
  await check('sets')
  await page.goto('/cuenta')
  await expect(card(page, 'Tus correcciones').locator('li')).toHaveCount(30)
  await expect(card(page, 'Vetos').locator('li')).toHaveCount(30)
  await check('account')
  await page.getByRole('button', { name: 'Desconectar y borrar mis datos' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await check('delete dialog')
  await page.goto('/estado')
  await expect(page.getByTestId('status-api')).toContainText('Operativa')
  await check('status')
}

test('without transparencies: no backdrop-filter, in light and dark', async ({ page }) => {
  test.skip(test.info().project.name !== 'desktop', 'only Chromium can emulate the system preference')
  const cdp = await page.context().newCDPSession(page)
  for (const scheme of ['light', 'dark']) {
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-color-scheme', value: scheme },
        { name: 'prefers-reduced-transparency', value: 'reduce' },
      ],
    })
    await page.context().clearCookies()
    await everyScreen(page, async (name) => {
      await expect.poll(() => page.evaluate(() => document.documentElement.dataset.glass), name).toBe('off')
      expect(await blurred(page), `${scheme} ${name}`).toEqual([])
    })
    await sql('delete from sets; delete from bans; delete from track_overrides; delete from tracks; delete from artists; delete from usage_counters')
  }
})

test('transparencies turned off in the account: no backdrop-filter', async ({ page }) => {
  await signIn(page.request)
  await createSet(page.request)
  await seedAccount()
  await page.goto('/cuenta')
  const glass = page.getByRole('switch', { name: 'Transparencias' })
  await glass.click()
  await expect(glass).toHaveAttribute('aria-checked', 'false')
  await expect.poll(() => sql('select glass from users')).toEqual([{ glass: false }])
  for (const path of ['/', '/cuenta', '/estado']) {
    await page.goto(path)
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.glass)).toBe('off')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(await blurred(page), path).toEqual([])
  }
})

test('reduced motion: no animations, transitions or view transitions', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    const w = window as unknown as { transitions: number }
    w.transitions = 0
    const original = document.startViewTransition?.bind(document)
    if (original) document.startViewTransition = ((...args: Parameters<typeof original>) => (w.transitions++, original(...args))) as typeof original
  })
  const still = async (name: string) => {
    await expect.poll(() => moving(page), name).toEqual([])
    expect(await page.evaluate(() => (window as unknown as { transitions: number }).transitions), name).toBe(0)
  }
  await everyScreen(page, still)
  // Skeletons, and a change of screen and of language inside the app.
  const held = await hold(page, '**/api/bans')
  await page.goto('/cuenta')
  await expect.poll(held.count).toBe(1)
  await still('skeleton')
  await held.release()
  await page.getByRole('radio', { name: 'English' }).check()
  await still('language')
  await page.getByRole('banner').getByRole('link', { name: 'Sets' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('My sets')
  await still('navigation')
})

test('account with a few ordinary bans and corrections', async ({ page }) => {
  await signIn(page.request)
  await seedAccount()
  await sql(`
    delete from bans where spotify_id not in ('ban1', 'ban2', 'ban3');
    delete from track_overrides where track_id not in (select lpad('t' || i, 22, '0') from generate_series(1, 3) i);
    update bans set name = 'Canción vetada ' || right(spotify_id, 1), artists = case when kind = 'track' then array['Dúo Norte'] else artists end;
    update tracks set title = 'Tema corregido ' || ltrim(spotify_id, '0t');
    update artists set name = 'Artista ' || ltrim(spotify_id, '0a');
  `)
  await page.goto('/cuenta')
  await expect(card(page, 'Vetos').locator('li')).toHaveCount(3)
  await expect(card(page, 'Tus correcciones').locator('li')).toHaveCount(3)
  await fits(page, 'account with data')
  await shots(page, 'cuenta-datos-normales')
})

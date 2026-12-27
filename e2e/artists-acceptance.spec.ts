// Acceptance criteria of the reference artists of a set, in the browser on mobile and desktop.
import { createHash } from 'node:crypto'
import type { Page } from '@playwright/test'
import { RECCOBEATS, WEB } from './env'
import { closeControl, count, expect, openControl, origin, signIn, spotifyMode, sql, test } from './helpers'
import { enter, invite } from './invitations'

const SHOTS = process.env.SHOTS_DIR ?? 'e2e/.screens'

/** The identifiers the fake Spotify gives for a search: two found and one without tracks. */
const found = (q: string, n: 1 | 2) => createHash('sha1').update(`${q}:${n}`).digest('hex').slice(0, 22)
/** How the fake ReccoBeats names an artist. */
const catalogName = (id: string) => `Artista ${id.slice(0, 4)}`

async function catalog(down: boolean) {
  expect((await fetch(`${RECCOBEATS}/_mode`, { method: 'POST', body: JSON.stringify({ down }) })).ok).toBe(true)
}
/** Time passes for the Spotify access. */
const expire = () => sql("update spotify_tokens set access_expires_at = now() - interval '1 second'")

test.beforeEach(async () => {
  await sql('delete from sets')
  await catalog(false)
})
test.afterAll(async () => {
  await catalog(false)
  await spotifyMode()
})

const panel = (page: Page) => page.getByRole('group', { name: 'Artistas de referencia' })
const field = (page: Page) => page.getByLabel(/Buscar en Spotify/)
const submit = (page: Page) => page.getByRole('button', { name: 'Crear sesión', exact: true })
const removers = (page: Page) => panel(page).getByRole('button', { name: /^Quitar a / })
const chosen = async (page: Page) =>
  (await removers(page).evaluateAll((all) => all.map((b) => b.getAttribute('aria-label')!))).map((l) =>
    l.replace(/^Quitar a /, ''),
  )
const heading = (page: Page, n: number) => panel(page).getByText(new RegExp(`^${n} elegidos?, entre 3 y 20$`))
const addButton = (page: Page, name: string) => panel(page).getByRole('button', { name: `Añadir a ${name}`, exact: true })
const restore = (page: Page) => panel(page).getByRole('button', { name: 'Restaurar los iniciales' })

async function openCreate(page: Page) {
  await page.goto('/crear')
  await openControl(page, 'artists')
  await expect(removers(page).first()).toBeVisible()
}

/** Changes profile and goes back to its artists. */
async function pick(page: Page, label: string | RegExp) {
  await openControl(page, 'profile')
  await page.getByLabel(label).check()
  await openControl(page, 'artists')
}

async function searchFor(page: Page, q: string) {
  await field(page).fill(q)
  await expect(panel(page).getByText('3 resultados', { exact: true })).toBeVisible()
}

async function add(page: Page, q: string, n: 1 | 2) {
  await searchFor(page, q)
  await addButton(page, `${q} ${n}`).click()
  await expect(panel(page).getByRole('button', { name: `Quitar a ${catalogName(found(q, n))}` })).toBeVisible()
}

async function removeAllBut(page: Page, keep: number) {
  while ((await removers(page).count()) > keep) await removers(page).last().click()
}

/** Creating is under the sheet of a narrow screen. */
async function create(page: Page, options?: { force: boolean }) {
  await closeControl(page)
  await submit(page).click(options)
}

async function makeSet(page: Page) {
  await create(page)
  await expect(page).toHaveURL(/\/sesiones\/[0-9a-f-]{36}$/)
  return page.url().split('/').at(-1)!
}

interface Entry { type: string; artists?: string[] }
async function artistsOfSet(page: Page, id: string) {
  const set = (await (await page.request.get(`${WEB}/api/sets/${id}`)).json()) as { phases: { entries: Entry[] }[] }
  const names = set.phases.flatMap((p) => p.entries).flatMap((e) => (e.type === 'track' ? e.artists! : []))
  expect(names.length, 'the set must have tracks').toBeGreaterThan(0)
  return [...new Set(names)]
}

async function noOverflow(page: Page) {
  const over = await page.evaluate(() => {
    const width = document.documentElement.clientWidth
    const outside = [...document.querySelectorAll('main *')]
      .filter((el) => !el.closest('.sr-only') && el.getBoundingClientRect().right > width + 1)
      .map((el) => `${el.tagName} ${el.textContent?.slice(0, 30)}`)
    return { page: document.documentElement.scrollWidth - width, outside: outside.slice(0, 5) }
  })
  expect(over).toEqual({ page: 0, outside: [] })
}

async function shot(page: Page, name: string) {
  if (test.info().project.name !== 'desktop') return
  const size = page.viewportSize()!
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await page.screenshot({ path: `${SHOTS}/artistas-${name}-${width}.png`, fullPage: true, animations: 'disabled' })
  }
  await page.setViewportSize(size)
}

test('1, 2: removing and adding changes where the tracks come from, and the list stays for that profile', async ({ page }) => {
  await signIn(page.request)
  await openCreate(page)
  const initial = await chosen(page)
  expect(initial.length).toBeGreaterThanOrEqual(3)
  await expect(restore(page)).toHaveAttribute('aria-disabled', 'true')
  await noOverflow(page)

  await removeAllBut(page, 1)
  const kept = (await chosen(page))[0]!
  await add(page, 'uno', 1)
  await add(page, 'dos', 2)
  const names = [kept, catalogName(found('uno', 1)), catalogName(found('dos', 2))]
  expect(await chosen(page)).toEqual(names)
  await expect(heading(page, 3)).toBeVisible()
  await shot(page, 'lista-elegida')
  await noOverflow(page)

  // Changing profile and back keeps both lists as they were on screen.
  await pick(page, 'Techno')
  await expect(panel(page).getByRole('button', { name: `Quitar a ${names[1]}` })).toHaveCount(0)
  await expect(removers(page).first()).toBeVisible()
  const techno = await chosen(page)
  await pick(page, /House/)
  await expect.poll(() => chosen(page)).toEqual(names)

  const id = await makeSet(page)
  const used = await artistsOfSet(page, id)
  // The kept initial artist is named by the catalog, after the first characters of its identifier.
  const list = (await (await page.request.get(`${WEB}/api/artists/reference/house`)).json()) as { artists: { id: string }[] }
  const allowed = list.artists.map((a) => catalogName(a.id))
  expect(allowed).toHaveLength(3)
  for (const name of used) expect(allowed).toContain(name)
  expect(used, 'an added artist gives tracks').toContain(names[1])

  await openCreate(page)
  await expect(heading(page, 3)).toBeVisible()
  expect((await chosen(page)).slice(1)).toEqual(names.slice(1))
  await pick(page, 'Techno')
  await expect.poll(() => chosen(page)).toEqual(techno)
})

test('2: another person does not see the changes, and restoring brings the initial list back', async ({ page }) => {
  await signIn(page.request)
  await openCreate(page)
  const initial = await chosen(page)
  await removeAllBut(page, 2)
  await add(page, 'uno', 1)
  await makeSet(page)
  await openCreate(page)
  await expect(heading(page, 3)).toBeVisible()
  const mine = await chosen(page)

  const { code } = await invite(page.request)
  await page.context().clearCookies()
  await spotifyMode({ user: 'friend-id' })
  expect(await enter(page.request, code)).not.toContain('estado=')
  await openCreate(page)
  await expect.poll(() => chosen(page)).toEqual(initial)

  await page.context().clearCookies()
  await spotifyMode()
  await sql('delete from usage_counters')
  await signIn(page.request)
  await openCreate(page)
  await expect.poll(() => chosen(page)).toEqual(mine)

  await restore(page).focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => chosen(page)).toEqual(initial)
  await expect(restore(page)).toHaveAttribute('aria-disabled', 'true')
  await expect(restore(page)).toBeFocused()
  // Once used, the initial list is the one of the next set too.
  await makeSet(page)
  await openCreate(page)
  await expect.poll(() => chosen(page)).toEqual(initial)
})

test('3: with 2 artists it cannot be created and it says why, with 3 it can', async ({ page }) => {
  await signIn(page.request)
  await openCreate(page)
  let posts = 0
  page.on('request', (r) => r.method() === 'POST' && r.url().endsWith('/api/sets') && posts++)
  await removeAllBut(page, 3)
  await expect(submit(page)).not.toHaveAttribute('aria-disabled', 'true')
  await expect(page.getByText('Faltan artistas')).toHaveCount(0)

  await removers(page).last().click()
  await expect(page.getByText('Elige al menos 3 para crear la sesión.')).toBeVisible()
  await expect(submit(page)).toHaveAttribute('aria-disabled', 'true')
  await expect(submit(page)).toHaveAccessibleDescription(/Elige al menos 3/)
  await create(page, { force: true })
  await openControl(page, 'duration')
  await page.getByLabel('Duración (min)').press('Enter')
  await expect(page).toHaveURL(/\/crear$/)
  await shot(page, 'faltan')
  await noOverflow(page)

  // The other profile has its own count.
  await pick(page, 'Techno')
  await expect(submit(page)).not.toHaveAttribute('aria-disabled', 'true')
  await expect(page.getByText('Faltan artistas')).toHaveCount(0)
  await pick(page, /House/)
  await expect(page.getByText('Faltan artistas')).toBeVisible()

  // Down to none, one by one, the focus does not get lost.
  await removers(page).last().focus()
  await page.keyboard.press('Enter')
  await expect(removers(page)).toHaveCount(1)
  await expect(removers(page).first()).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(heading(page, 0)).toBeVisible()
  await expect(field(page)).toBeFocused()
  await expect(page.getByText('Elige al menos 3 para crear la sesión.')).toBeVisible()
  expect(posts).toBe(0)

  for (const [q, n] of [['uno', 1], ['uno', 2], ['dos', 1]] as const) await add(page, q, n)
  await expect(page.getByText('Faltan artistas')).toHaveCount(0)
  await makeSet(page)
  expect(posts).toBe(1)
})

test('3: with 20 artists it can be created, with 21 it cannot and it says why', async ({ page }) => {
  await signIn(page.request)
  await openCreate(page)
  let posts = 0
  page.on('request', (r) => r.method() === 'POST' && r.url().endsWith('/api/sets') && posts++)
  let n = await removers(page).count()
  expect(n).toBeLessThan(20)
  for (let i = 0; n < 21; i++) {
    for (const which of [1, 2] as const) {
      if (n === 21) break
      if (n === 20) {
        await expect(submit(page)).not.toHaveAttribute('aria-disabled', 'true')
        await expect(page.getByText('Sobran artistas')).toHaveCount(0)
      }
      await add(page, `mas${i}`, which)
      n++
    }
  }
  await expect(heading(page, 21)).toBeVisible()
  await expect(page.getByText('Deja 20 como máximo para crear la sesión.')).toBeVisible()
  await expect(submit(page)).toHaveAttribute('aria-disabled', 'true')
  await create(page, { force: true })
  await openControl(page, 'duration')
  await page.getByLabel('Duración (min)').press('Enter')
  expect(posts).toBe(0)
  await shot(page, 'sobran')
  await noOverflow(page)

  await removers(page).last().click()
  await expect(page.getByText('Sobran artistas')).toHaveCount(0)
  await makeSet(page)
  expect(posts).toBe(1)
})

test('4: an artist without tracks is rejected with an explanation, also in English', async ({ page }) => {
  await signIn(page.request)
  await openCreate(page)
  const before = await chosen(page)
  await searchFor(page, 'vacio')
  await addButton(page, 'vacio sin canciones').click()
  const alert = page.getByRole('alert').filter({ hasText: 'No se puede añadir a vacio sin canciones' })
  await expect(alert).toContainText('El catálogo no tiene canciones suyas que usar. Elige otro artista.')
  expect(await chosen(page)).toEqual(before)
  await noOverflow(page)
  await shot(page, 'sin-canciones')

  await page.evaluate(() => localStorage.setItem('setcraft.locale', 'en'))
  await page.reload()
  await openControl(page, 'artists')
  await page.getByLabel(/Search Spotify/).fill('vacio')
  await page.getByRole('button', { name: 'Add vacio sin canciones' }).click()
  await expect(page.getByRole('alert')).toContainText('The catalog has no tracks of theirs to use. Choose another artist.')
  await expect(page.locator('main')).not.toContainText(/Artistas|Añadir|Quitar|canciones suyas/)
})

test('1: the search works with the keyboard, adds once and says when there is nothing', async ({ page }) => {
  await signIn(page.request)
  await openCreate(page)
  let sets = 0
  let adds = 0
  page.on('request', (r) => {
    if (r.method() !== 'POST') return
    if (r.url().endsWith('/api/sets')) sets++
    if (r.url().endsWith('/api/artists')) adds++
  })
  const before = await removers(page).count()
  await field(page).fill('nadie')
  await field(page).press('Enter')
  await expect(panel(page).getByText('No hay artistas con ese nombre. Prueba a escribirlo de otra forma.')).toBeVisible()
  await shot(page, 'sin-resultados')
  await noOverflow(page)

  await searchFor(page, 'tres')
  await expect(panel(page).getByRole('link', { name: /tres 1/ })).toHaveAttribute('href', `https://open.spotify.com/artist/${found('tres', 1)}`)
  await shot(page, 'resultados')
  await addButton(page, 'tres 1').focus()
  await page.keyboard.press('Enter')
  await expect(removers(page)).toHaveCount(before + 1)
  // The pressed button stays in place, now saying it is added: the focus stays there.
  const done = panel(page).getByRole('button', { name: `Añadido: tres 1` })
  await expect(done).toBeFocused()
  await page.keyboard.press('Enter')
  await addButton(page, 'tres 2').dblclick()
  await expect(removers(page)).toHaveCount(before + 2)
  expect(adds).toBe(2)
  expect(sets).toBe(0)

  // Removed, it can be added again from the same results.
  await panel(page).getByRole('button', { name: `Quitar a ${catalogName(found('tres', 1))}` }).click()
  // On a phone the results leave with the focus, as they float over the chips: search again.
  if (page.viewportSize()!.width < 1024) await searchFor(page, 'tres')
  await expect(addButton(page, 'tres 1')).not.toHaveAttribute('aria-disabled', 'true')

  await field(page).fill('')
  await expect(panel(page).getByRole('button', { name: /^Añadir a / })).toHaveCount(0)
})

test('4, 6: with the catalog down the artist is not added, and adding works afterwards', async ({ page }) => {
  await signIn(page.request)
  await openCreate(page)
  const before = await removers(page).count()
  await searchFor(page, 'caido')
  await catalog(true)
  await addButton(page, 'caido 1').click()
  await expect(page.getByRole('alert')).toContainText('No se ha podido comprobar a caido 1')
  await expect(removers(page)).toHaveCount(before)
  await noOverflow(page)

  await catalog(false)
  await addButton(page, 'caido 1').click()
  await expect(removers(page)).toHaveCount(before + 1)
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('1: an artist added just before changing profile is not lost', async ({ page }) => {
  await signIn(page.request)
  await openCreate(page)
  const before = await removers(page).count()
  await searchFor(page, 'lento')
  let release!: () => void
  const held = new Promise<void>((done) => (release = done))
  await page.route('**/api/artists', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    await held
    await route.continue()
  })
  await addButton(page, 'lento 1').click()
  await expect(panel(page).getByRole('button', { name: 'Comprobando a lento 1' })).toBeVisible()
  await pick(page, 'Techno')
  await expect(removers(page).first()).toBeVisible()
  const techno = await removers(page).count()
  const answered = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/api/artists'))
  release()
  expect((await answered).status()).toBe(200)
  await expect(removers(page)).toHaveCount(techno)
  await pick(page, /House/)
  await expect(removers(page)).toHaveCount(before + 1)
})

test('5: an expired Spotify token does not show: the search works', async ({ page }) => {
  await signIn(page.request)
  await expire()
  const [token] = await sql('select access_expires_at <= now() as expired from spotify_tokens')
  expect(token!.expired).toBe(true)
  await openCreate(page)
  await searchFor(page, 'cuatro')
  await expect(addButton(page, 'cuatro 1')).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('5: with the permission ended it asks to sign in again, and no set is lost', async ({ page }) => {
  await signIn(page.request)
  await expire()
  await openCreate(page)
  await makeSet(page)
  await openCreate(page)
  await spotifyMode({ revoked: true })
  await field(page).fill('cinco')
  await expect(panel(page).getByText('Spotify ha retirado el permiso')).toBeVisible()
  const again = panel(page).getByRole('button', { name: 'Entrar con Spotify' })
  await expect(again).toBeVisible()
  await shot(page, 'permiso-terminado')
  await noOverflow(page)
  expect(await count('sets')).toBe(1)
  // A set can still be made with the current list.
  await makeSet(page)
  expect(await count('sets')).toBe(2)

  await openCreate(page)
  await field(page).fill('cinco')
  await expect(again).toBeVisible()
  await spotifyMode()
  await sql('delete from usage_counters')
  await again.click()
  await expect(again).toHaveCount(0)
  await openCreate(page)
  await searchFor(page, 'cinco')
  expect(await count('sets')).toBe(2)
})

test('6: with Spotify failing, the set is made with the current list, and searching again works', async ({ page }) => {
  await signIn(page.request)
  await openCreate(page)
  await removeAllBut(page, 3)
  await spotifyMode({ searchStatus: 500 })
  await field(page).fill('seis')
  await expect(panel(page).getByRole('alert')).toContainText('La búsqueda no responde')
  await shot(page, 'error-busqueda')
  await noOverflow(page)

  await spotifyMode()
  await panel(page).getByRole('button', { name: 'Buscar otra vez' }).focus()
  await page.keyboard.press('Enter')
  await expect(addButton(page, 'seis 1')).toBeVisible()
  await expect(panel(page).getByRole('alert')).toHaveCount(0)
  await expect(field(page)).toBeFocused()

  await spotifyMode({ searchStatus: 500 })
  await field(page).fill('siete')
  await expect(panel(page).getByRole('alert')).toBeVisible()
  const id = await makeSet(page)
  const list = (await (await page.request.get(`${WEB}/api/artists/reference/house`)).json()) as { artists: { id: string }[] }
  expect(list.artists).toHaveLength(3)
  for (const name of await artistsOfSet(page, id)) expect(list.artists.map((a) => catalogName(a.id))).toContain(name)
})

test('6: no Spotify token reaches the browser', async ({ page }) => {
  const seen: string[] = []
  const reading: Promise<void>[] = []
  page.on('response', (response) => {
    reading.push(
      (async () => {
        seen.push(response.url(), JSON.stringify(await response.allHeaders()))
        // Redirects and navigations away have no body to read.
        seen.push(await response.text().catch(() => ''))
      })(),
    )
  })
  await signIn(page.request)
  await expire()
  await openCreate(page)
  await add(page, 'ocho', 1)
  await makeSet(page)
  await openCreate(page)
  await Promise.all(reading)
  expect(seen.join(' '), 'the search was seen').toContain(found('ocho', 1))
  const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]))
  const cookies = JSON.stringify(await page.context().cookies())
  expect([seen.join(' '), stored, cookies].join(' ')).not.toMatch(/fake-access-token|fake-refresh-token/)
})

test('429: the limits of searching and of adding are explained', async ({ page }) => {
  await signIn(page.request)
  await openCreate(page)
  await searchFor(page, 'nueve')
  const before = await removers(page).count()
  for (let i = 0; i < 40; i++) {
    const response = await page.request.post(`${WEB}/api/artists`, { headers: origin, data: { id: found('nueve', 2) } })
    expect(response.status()).toBe(200)
  }
  const [refused] = await Promise.all([
    page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/api/artists')),
    addButton(page, 'nueve 1').click(),
  ])
  expect(refused.status()).toBe(429)
  await expect(panel(page).getByText('No se ha añadido a nueve 1')).toBeVisible()
  await expect(panel(page).getByText('Has añadido muchos artistas seguidos. Espera unos minutos.')).toBeVisible()
  await expect(removers(page)).toHaveCount(before)
  await noOverflow(page)

  let status = 200
  for (let i = 0; i < 61 && status === 200; i++) status = (await page.request.get(`${WEB}/api/artists?q=x`)).status()
  expect(status).toBe(429)
  await field(page).fill('diez')
  await expect(panel(page).getByText('Demasiadas búsquedas')).toBeVisible()
  await expect(panel(page).getByText('Espera un minuto y vuelve a buscar.')).toBeVisible()
  await noOverflow(page)
  // The set can still be made.
  await makeSet(page)
})

test('a list that cannot be read, or arrives late, does not stop the set', async ({ page }) => {
  await signIn(page.request)
  let fail = true
  let release!: () => void
  const held = new Promise<void>((done) => (release = done))
  await page.route('**/api/artists/reference/*', async (route) => {
    if (route.request().url().endsWith('/techno')) {
      await held
      return route.continue()
    }
    return fail ? route.fulfill({ status: 500, json: {} }) : route.continue()
  })
  await page.goto('/crear')
  await openControl(page, 'artists')
  await expect(page.getByRole('alert')).toContainText('No se han podido cargar tus artistas')
  await expect(submit(page)).not.toHaveAttribute('aria-disabled', 'true')
  fail = false
  await panel(page).getByRole('button', { name: 'Volver a cargar' }).focus()
  await page.keyboard.press('Enter')
  await expect(removers(page).first()).toBeVisible()
  await expect(panel(page)).toBeFocused()
  const house = await chosen(page)

  await pick(page, 'Techno')
  await expect(panel(page).getByRole('status').filter({ hasText: 'Cargando tus artistas' })).toHaveCount(1)
  await expect(removers(page)).toHaveCount(0)
  await pick(page, /House/)
  await expect.poll(() => chosen(page)).toEqual(house)
  const late = page.waitForResponse((r) => r.url().endsWith('/reference/techno'))
  release()
  await late
  expect(await chosen(page), 'a late list of the other profile changes nothing').toEqual(house)
  await makeSet(page)
})

test('long names without spaces do not overflow', async ({ page }) => {
  await signIn(page.request)
  await openCreate(page)
  const long = 'W'.repeat(90)
  await searchFor(page, long)
  await noOverflow(page)
  await addButton(page, `${long} sin canciones`).click()
  await expect(page.getByRole('alert')).toContainText(long)
  await noOverflow(page)
})

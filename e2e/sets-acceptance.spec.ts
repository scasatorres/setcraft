// Acceptance criteria of "create a set", in the browser on mobile and desktop.
import type { Page } from '@playwright/test'
import { RECCOBEATS, WEB } from './env'
import { closeControl, count, expect, openControl, signIn, spotifyMode, sql, test } from './helpers'
import { enter, invite } from './invitations'
import { countByPhase, createSet, openDetail, toPage, } from './set-edit'

const SHOTS = process.env.SHOTS_DIR ?? 'e2e/.screens'

async function catalog(down: boolean) {
  expect((await fetch(`${RECCOBEATS}/_mode`, { method: 'POST', body: JSON.stringify({ down }) })).ok).toBe(true)
}
test.beforeEach(async () => {
  // The catalog is cached for 30 days: each test starts without it.
  await sql('delete from sets; delete from tracks; delete from artists')
  await catalog(false)
})
test.afterAll(() => catalog(false))

const title = (page: Page) => page.getByRole('heading', { level: 1 })
const submit = (page: Page) => page.getByRole('button', { name: 'Crear sesión', exact: true })
const duration = (page: Page) => page.getByLabel('Duración (min)')
const bpm = (page: Page) => page.getByLabel('BPM central', { exact: true }).and(page.locator('input'))

async function openCreate(page: Page) {
  await signIn(page.request)
  await page.goto('/crear')
  await expect(title(page)).toHaveText('Crear sesión')
}

const createByApi = (page: Page, over: object = {}) => createSet(page.request, { name: 'House de prueba', ...over })

interface Entry { type: string; title?: string; reason?: string; bpm?: number | null; transition?: { warnings: string[] } | null }
const read = async (page: Page, id: string) => {
  const set = await (await page.request.get(`${WEB}/api/sets/${id}`)).json()
  const entries = (set as { phases: { entries: Entry[] }[] }).phases.flatMap((p) => p.entries)
  return {
    entries,
    tracks: entries.filter((e) => e.type === 'track'),
    gaps: entries.filter((e) => e.type === 'gap'),
    warned: entries.filter((e) => e.transition?.warnings.length),
  }
}

/** Signed in, the language is chosen in the account screen and kept on the device. */
async function language(page: Page, locale: 'es' | 'en') {
  await page.evaluate((value) => localStorage.setItem('setcraft.locale', value), locale)
  await page.reload()
}

async function noOverflow(page: Page) {
  const over = await page.evaluate(() => {
    const width = document.documentElement.clientWidth
    const outside = [...document.querySelectorAll('main *')]
      .filter((el) => !el.closest('.sr-only') && el.getBoundingClientRect().right > width + 1)
      .map((el) => `${el.tagName} ${el.textContent?.slice(0, 30)}`)
    const clipped = [...document.querySelectorAll('main *')]
      // The name and the summary of a set are cut with an ellipsis in its row (DESIGN.md).
      .filter((el) => !el.matches('[data-name-row] h1, [data-name-row] p'))
      .filter((el) => getComputedStyle(el).textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth)
      .map((el) => el.textContent?.slice(0, 30))
    return { page: document.documentElement.scrollWidth - width, outside: outside.slice(0, 5), clipped }
  })
  expect(over).toEqual({ page: 0, outside: [], clipped: [] })
}

async function shot(page: Page, name: string) {
  if (test.info().project.name !== 'desktop') return
  const size = page.viewportSize()!
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await page.screenshot({ path: `${SHOTS}/${name}-${width}.png`, fullPage: true, animations: 'disabled' })
  }
  await page.setViewportSize(size)
}

test('1, 5, 8: from an empty list to a set that stays after reloading, then in English', async ({ page }) => {
  // A whole journey: on a phone it takes over the default 30 s.
  test.slow()
  const problems: string[] = []
  page.on('pageerror', (error) => problems.push(error.message))
  await signIn(page.request)
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Todavía no tienes sesiones' })).toBeVisible()
  await noOverflow(page)
  await shot(page, 'sesiones-vacia')
  await page.getByRole('link', { name: 'Crear tu primera sesión' }).click()
  await expect(duration(page)).toHaveValue('60')
  await expect(bpm(page)).toHaveValue('126')
  await openControl(page, 'duration')
  await expect(page.getByText('Unas 15 canciones.')).toBeVisible()
  await noOverflow(page)
  await shot(page, 'crear-normal')
  await closeControl(page)
  await submit(page).focus()
  await page.keyboard.press('Enter')

  await expect(page).toHaveURL(/\/sesiones\/[0-9a-f-]{36}$/)
  const name = (await title(page).textContent())!.trim()
  const id = page.url().split('/').at(-1)!
  const set = await read(page, id)
  expect(set.entries).toHaveLength(15)
  // A row per song; its link to Spotify is in its detail.
  const spotifyPerRow = async (locale: 'es' | 'en') => {
    const openers = locale === 'es' ? /^Ver la ficha de / : /^Show details of /
    await expect(page.getByRole('button', { name: openers, includeHidden: true })).toHaveCount(set.tracks.length)
    for (const track of set.tracks) {
      const detail = await openDetail(page, track.title!, locale)
      const links = detail.getByRole('link', { name: locale === 'es' ? /^Abrir en Spotify/ : /^Open in Spotify/ })
      await expect(links).toHaveCount(1)
      await expect(links).toHaveAttribute('href', /^https:\/\/open\.spotify\.com\/track\/\w+/)
    }
  }
  await spotifyPerRow('es')
  await noOverflow(page)

  await page.reload()
  await expect(title(page)).toHaveText(name)
  await spotifyPerRow('es')
  for (const phase of ['Calentamiento', 'Subida', 'Reconocibles', 'Pico', 'Cierre']) {
    await expect(page.getByRole('heading', { name: new RegExp(`^${phase}`) })).toBeVisible()
  }

  await language(page, 'en')
  await spotifyPerRow('en')
  await expect(page.getByRole('heading', { name: 'Warm-up' }).or(page.getByRole('heading', { name: /warm/i }))).toBeVisible()
  const english = await page.locator('main').innerText()
  expect(english).not.toMatch(/Calentamiento|Subida|Reconocibles|canciones|Abrir|Hueco|Tonalidad|aviso/)
  await noOverflow(page)
  await page.goto('/')
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
  await page.goto('/crear')
  expect(await page.locator('main').innerText()).not.toMatch(/Duración|Crear|Perfil|Unas/)
  await noOverflow(page)
  expect(problems).toEqual([])
})

test('3, 4: warnings and gaps on screen are exactly those of the set', async ({ page }) => {
  await signIn(page.request)
  await createByApi(page)
  await sql('delete from sets; update tracks set key = (popularity * 5) % 12, mode = popularity % 2')
  const id = await createByApi(page, { bpm: 140, duration: 120, name: 'Con avisos' })
  const set = await read(page, id)
  expect(set.warned.length, 'the seed must give warnings').toBeGreaterThan(0)
  expect(set.gaps.length, 'the seed must give a gap').toBeGreaterThan(0)

  await page.goto(`/sesiones/${id}`)
  await expect(title(page)).toHaveText('Con avisos')
  const main = page.locator('main')
  expect(await countByPhase(page, main.getByText('Hueco de unos 4 minutos'))).toBe(set.gaps.length)
  expect(await countByPhase(page, main.getByText(/(Salto forzado|Chocan las tonalidades)/))).toBe(set.warned.length)
  await toPage(page, 'analisis')
  // What does not fit in the panel is listed in a dialog: how much fits depends on the fonts.
  const more = page.getByRole('tabpanel').locator('[data-more]')
  const capped = await more.isVisible()
  if (capped) await more.click()
  const listed = capped ? page.getByRole('dialog') : page.getByRole('tabpanel')
  await expect(listed.getByRole('button', { name: /^Antes de/ })).toHaveCount(set.warned.length)
  if (capped) await page.keyboard.press('Escape')
  await toPage(page, 'fases')
  expect(await countByPhase(page, main.getByText(/entre \d+ y \d+ BPM/))).toBeGreaterThan(0)
  await noOverflow(page)
  await shot(page, 'sesion-avisos-hueco')
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Con avisos' })).toBeVisible()
  await noOverflow(page)
  await shot(page, 'sesiones-con-elementos')
})

test('4: tracks without BPM are marked', async ({ page }) => {
  await signIn(page.request)
  await createByApi(page)
  // Few tracks with tempo: the rest of the set can only be filled without it.
  await sql('delete from sets; update tracks set bpm = null where spotify_id not in (select spotify_id from tracks where bpm between 122 and 130 order by spotify_id limit 8)')
  const id = await createByApi(page)
  const set = await read(page, id)
  const unknown = set.tracks.filter((t) => t.bpm === null).length
  expect(unknown).toBeGreaterThan(0)
  expect(unknown).toBeLessThanOrEqual(3)
  await page.goto(`/sesiones/${id}`)
  expect(await countByPhase(page, page.locator('main').getByText(/^!?\s*Sin datos de BPM( ni tonalidad)?$/))).toBe(unknown)
})

test('7: with the catalog down it says so, keeps the settings, counts nothing and works on retry', async ({ page }) => {
  await openCreate(page)
  await openControl(page, 'profile')
  await page.getByLabel('Techno').check()
  await openControl(page, 'duration')
  await duration(page).fill('90')
  await openControl(page, 'bpm')
  await bpm(page).fill('130')
  await catalog(true)
  await closeControl(page)
  await submit(page).click()

  await expect(page.getByText('El catálogo de canciones no responde. Tus ajustes siguen aquí.')).toBeVisible()
  await expect(page.getByLabel('Techno')).toBeChecked()
  await expect(duration(page)).toHaveValue('90')
  await expect(bpm(page)).toHaveValue('130')
  expect(await count('sets')).toBe(0)
  expect(await count("usage_counters where key like 'generation:%'")).toBe(0)
  await noOverflow(page)
  await shot(page, 'crear-error-catalogo')
  await language(page, 'en')
  await page.getByRole('button', { name: 'Create set', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText(/catalog/i)
  await expect(page.locator('body')).not.toContainText('El catálogo')
  await language(page, 'es')
  await openControl(page, 'profile')
  await page.getByLabel('Techno').check()
  await openControl(page, 'duration')
  await duration(page).fill('90')
  await openControl(page, 'bpm')
  await bpm(page).fill('130')

  await catalog(false)
  await closeControl(page)
  await submit(page).click()
  await expect(page).toHaveURL(/\/sesiones\//)
  await expect(page.locator('main')).toContainText('Techno, 90 min, 130 BPM')
})

test('7: the 21st generation is refused and explained, with the settings kept', async ({ page }) => {
  await openCreate(page)
  for (let i = 0; i < 20; i++) await createByApi(page, { duration: 20 })
  await openControl(page, 'duration')
  await duration(page).fill('45')
  await closeControl(page)
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/sets') && r.request().method() === 'POST'),
    submit(page).click(),
  ])
  expect(response.status()).toBe(429)
  await expect(page.getByText('Has llegado al límite de hoy')).toBeVisible()
  await expect(page.getByText(/Puedes crear 20 sesiones/)).toBeVisible()
  await expect(duration(page)).toHaveValue('45')
  await noOverflow(page)
  await shot(page, 'crear-limite')
  await language(page, 'en')
  await page.getByRole('button', { name: 'Create set', exact: true }).click()
  await expect(page.locator('[data-toasts]')).toContainText('20 sets')
  await expect(page.locator('body')).not.toContainText('límite')
})

test('a second submit while creating sends nothing, and the wait is announced', async ({ page }) => {
  await openCreate(page)
  let posts = 0
  let release!: () => void
  const held = new Promise<void>((done) => (release = done))
  await page.route('**/api/sets', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    posts++
    await held
    await route.continue()
  })
  await closeControl(page)
  await submit(page).dblclick()
  await expect(page.getByRole('status').filter({ hasText: 'Creando tu sesión…' })).toBeVisible()
  await closeControl(page)
  await submit(page).click({ force: true })
  await openControl(page, 'bpm')
  await bpm(page).press('Enter')
  await shot(page, 'crear-cargando')
  release()
  await expect(page).toHaveURL(/\/sesiones\//)
  expect(posts).toBe(1)
  expect(await count('sets')).toBe(1)
})

for (const [field, value] of [['duration', '19'], ['duration', '241'], ['duration', ''], ['bpm', '79'], ['bpm', '181']] as const) {
  test(`an invalid ${field} "${value}" is explained and not sent`, async ({ page }) => {
    await openCreate(page)
    let posts = 0
    page.on('request', (r) => r.method() === 'POST' && r.url().endsWith('/api/sets') && posts++)
    const input = field === 'duration' ? duration(page) : bpm(page)
    await openControl(page, field)
    await input.fill(value)
    await expect(input).toHaveAttribute('aria-invalid', 'true')
    await closeControl(page)
    await submit(page).click({ force: true })
    await expect(page.getByText(field === 'duration' ? 'Entre 20 y 240 minutos.' : 'Entre 80 y 180 BPM.')).toBeVisible()
    await expect(page).toHaveURL(/\/crear$/)
    expect(posts).toBe(0)
  })
}

test('7: artists that fail are named, also after reloading and in English', async ({ page }) => {
  await signIn(page.request)
  await createByApi(page)
  const gone = await sql('select spotify_id from artists where loaded_at is not null order by spotify_id limit 2')
  await sql(`delete from sets; delete from artists where spotify_id in (${gone.map((a) => `'${a.spotify_id}'`).join(',')})`)
  await catalog(true)
  await page.goto('/crear')
  await closeControl(page)
  await submit(page).click()
  await expect(page).toHaveURL(/\/sesiones\//)
  const notice = page.getByText('Esta sesión se hizo sin canciones de:')
  await expect(notice).toBeVisible()
  const text = (await notice.textContent())!
  const names = text.split(':')[1]!.replace(/\.\s*$/, '').split(/,| y /).map((n) => n.trim()).filter(Boolean)
  expect(names, text).toHaveLength(2)
  for (const name of names) expect(name, 'a name, not a Spotify identifier').not.toMatch(/^[0-9A-Za-z]{22}$/)
  await page.reload()
  await expect(notice).toHaveText(text)
  await language(page, 'en')
  for (const name of names) await expect(page.locator('main')).toContainText(name)
  await expect(page.locator('main')).not.toContainText('sin canciones de')
})

test('8: titles, artists and set names without spaces do not overflow', async ({ page }) => {
  await signIn(page.request)
  await createByApi(page)
  await sql("delete from sets; update tracks set title = repeat('Wm', 90); update artists set name = repeat('Mw', 60)")
  const id = await createByApi(page, { name: 'W'.repeat(60) })
  await page.goto(`/sesiones/${id}`)
  await expect(title(page)).toHaveText('W'.repeat(60))
  await noOverflow(page)
  // Cut on screen, the whole name and summary are still there for assistive technology.
  await expect(page.getByRole('heading', { level: 1, name: 'W'.repeat(60), exact: true })).toBeVisible()
  await expect(page.locator('[data-name-row] p')).toMatchAriaSnapshot(
    `- paragraph: /^House, \\d+ min, \\d+ BPM\\. \\d+ canciones( y \\d+ huecos?)?\\.$/`,
  )
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'W'.repeat(60) })).toBeVisible()
  await noOverflow(page)
})

test('access that expires while creating sends to sign in again, with no set made', async ({ page }) => {
  await openCreate(page)
  await sql("update web_sessions set expires_at = now() - interval '1 second'")
  await closeControl(page)
  await submit(page).click()
  await expect(page.getByText('Tu acceso ha caducado')).toBeVisible()
  await expect(page).toHaveURL(/\/entrar/)
  expect(await count('sets')).toBe(0)
})

test("5: another person's set is not found", async ({ page }) => {
  await signIn(page.request)
  const id = await createByApi(page)
  const { code } = await invite(page.request)
  await page.context().clearCookies()
  await spotifyMode({ user: 'friend-id' })
  expect(await enter(page.request, code)).not.toContain('estado=')

  expect((await page.request.get(`${WEB}/api/sets/${id}`)).status()).toBe(404)
  await page.goto(`/sesiones/${id}`)
  await expect(page.getByRole('alert')).toContainText('No encontramos esta sesión')
  await expect(page.locator('main')).not.toContainText('House de prueba')
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Todavía no tienes sesiones' })).toBeVisible()
})

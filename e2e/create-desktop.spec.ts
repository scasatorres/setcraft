// Acceptance criteria of the visual refresh, slice 8: «Crear» on a desktop.
import type { Locator, Page } from '@playwright/test'
import { RECCOBEATS, WEB } from './env'
import { count, expect, openControl, signIn, spotifyMode, sql, test } from './helpers'
import { createSet } from './set-edit'

const SHOTS = process.env.SHOTS_DIR ?? 'e2e/.screens'
const PHASE_KEYS = ['warm', 'rise', 'known', 'peak', 'close']
const CONTROLS = ['duration', 'profile', 'bpm', 'artists', 'popularity']

async function catalog(down: boolean) {
  expect((await fetch(`${RECCOBEATS}/_mode`, { method: 'POST', body: JSON.stringify({ down }) })).ok).toBe(true)
}

let problems: string[] = []
test.beforeEach(async ({ page }) => {
  await sql('delete from sets')
  await catalog(false)
  problems = []
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (m) => /Content Security Policy/i.test(m.text()) && problems.push(m.text()))
  await page.exposeFunction('reportViolation', (what: string) => problems.push(what))
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      ;(window as unknown as { reportViolation(s: string): void }).reportViolation(`CSP ${e.violatedDirective} ${e.blockedURI}`)
    })
  })
})
test.afterEach(() => expect(problems).toEqual([]))
test.afterAll(async () => {
  await catalog(false)
  await spotifyMode()
})

const submit = (page: Page) => page.getByRole('button', { name: /^(Crear sesión|Create set)$/ })
const panel = (page: Page) => page.getByRole('group', { name: 'Artistas de referencia' })
const search = (page: Page) => page.getByLabel(/Buscar en Spotify/)
const removers = (page: Page) => panel(page).getByRole('button', { name: /^Quitar a / })
const sentence = (page: Page) => page.locator('[data-sentence]')
const popularityToken = (page: Page) => page.locator('[data-token="popularity"]')
const card = (page: Page, id: string) => page.locator(`[data-editor="${id}"]`)

async function openCreate(page: Page, query = '') {
  await signIn(page.request)
  await page.goto(`/crear${query}`)
  await expect(page.getByRole('button', { name: /^(Quitar a|Remove) /, includeHidden: true }).first()).toBeAttached()
}

async function language(page: Page, locale: 'es' | 'en') {
  await page.evaluate((l) => localStorage.setItem('setcraft.locale', l), locale)
  await page.reload()
}

/** As a person reads it: one space between words. */
const read = async (locator: Locator) => (await locator.innerText()).replace(/\s+/g, ' ').trim()
const expectSentence = (page: Page, text: string) => expect.poll(() => read(sentence(page))).toBe(text)

async function noOverflow(page: Page, label = '') {
  const over = await page.evaluate(() => {
    const width = document.documentElement.clientWidth
    const all = [...document.querySelectorAll<HTMLElement>('main *')].filter((el) => el.checkVisibility())
    const outside = all
      .filter((el) => !el.closest('.sr-only') && el.getBoundingClientRect().right > width + 1)
      .map((el) => `${el.tagName} ${el.textContent?.slice(0, 30)}`)
    // Also inside the columns that scroll on their own.
    const sideways = all
      .filter((el) => /(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.scrollWidth > el.clientWidth + 1)
      .map((el) => `${el.tagName} ${el.textContent?.slice(0, 30)}`)
    const clipped = all
      .filter((el) => getComputedStyle(el).textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth)
      .map((el) => el.textContent?.slice(0, 30))
    return { page: document.documentElement.scrollWidth - width, outside: outside.slice(0, 5), sideways, clipped }
  })
  expect(over, label).toEqual({ page: 0, outside: [], sideways: [], clipped: [] })
}

// ---------- Popularity ----------

const WORDS = {
  es: [[0, 'baja'], [33, 'baja'], [34, 'media'], [66, 'media'], [67, 'alta'], [100, 'alta']],
  en: [[0, 'low'], [33, 'low'], [34, 'medium'], [66, 'medium'], [67, 'high'], [100, 'high']],
} as const

for (const locale of ['es', 'en'] as const) {
  test(`popularity is told in three words at its limits, never as a number (${locale})`, async ({ page }) => {
    await openCreate(page)
    await language(page, locale)
    const es = locale === 'es'
    const general = page.getByRole('slider', { name: es ? 'Popularidad' : 'Popularity', exact: true })
    const warm = page.locator('li[data-phase="warm"]')
    const own = warm.getByRole('slider', { name: es ? 'Popularidad de la fase' : 'Phase popularity' })
    const desktop = page.viewportSize()!.width >= 1024

    await openControl(page, 'popularity')
    for (const [value, word] of WORDS[locale]) {
      await general.fill(String(value))
      await expect(general, String(value)).toHaveAttribute('aria-valuetext', word)
      if (desktop) {
        await expect(popularityToken(page), String(value)).toHaveText(`${es ? 'Popularidad' : 'Popularity'}: ${word}`)
        expect(await card(page, 'popularity').innerText(), String(value)).not.toMatch(/\d/)
      }
    }
    await openControl(page, 'warm')
    if (!desktop) await warm.locator('summary').click()
    const told = (word: string) => (es ? `popularidad ${word}.` : `${word} popularity.`)
    for (const [value, word] of WORDS[locale]) {
      await own.fill(String(value))
      await expect(own, String(value)).toHaveAttribute('aria-valuetext', word)
      await expect(warm.locator('summary'), String(value)).toContainText(told(word))
      if (desktop) {
        await expect(page.locator('[data-tape="warm"]')).toHaveAccessibleName(new RegExp(`${told(word).replace('.', '\\.')}$`))
      }
    }
    expect(await page.locator('form').innerText()).not.toMatch(/(popularidad|popularity):? \d/i)
  })
}

// ---------- The sentence ----------

test('the sentence reads correctly in es and en, also after changing everything', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 1024, 'the sentence is of the desktop')
  await openCreate(page)
  await expectSentence(page, 'Una sesión de 60 min de house a 126 BPM con 12 artistas')
  await expect(popularityToken(page)).toHaveText('Popularidad: media')
  await language(page, 'en')
  await expectSentence(page, 'A set of 60 min of house at 126 BPM with 12 artists')
  await expect(popularityToken(page)).toHaveText('Popularity: medium')
  await language(page, 'es')

  await openControl(page, 'duration')
  await page.getByLabel('Duración (min)').fill('240')
  await openControl(page, 'profile')
  await page.getByLabel('Techno').check()
  await openControl(page, 'bpm')
  await page.getByLabel('BPM central', { exact: true }).fill('80')
  await openControl(page, 'artists')
  await expect(removers(page).first()).toBeVisible()
  while ((await removers(page).count()) > 1) {
    const left = await removers(page).count()
    await removers(page).first().click()
    await expect(removers(page)).toHaveCount(left - 1)
  }
  // One artist is too few: its word is marked, and says so.
  await expectSentence(page, 'Una sesión de 240 min de techno a 80 BPM con 1 artista ! Revisa los valores')
  await language(page, 'en')
  // The list was not used, so it is read again as it was.
  await expectSentence(page, 'A set of 60 min of house at 126 BPM with 12 artists')
})

test('with the list of artists unread the sentence still reads, in es and en', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 1024, 'the sentence is of the desktop')
  await signIn(page.request)
  await page.route('**/api/artists/reference/**', (route) => route.fulfill({ status: 500, json: {} }))
  await page.goto('/crear')
  const words = async () => (await read(sentence(page))).replace(/ ! (Revisa los valores|Check the values)/, '')
  await expect.poll(words).toBe('Una sesión de 60 min de house a 126 BPM con tus artistas')
  await language(page, 'en')
  await expect.poll(words).toBe('A set of 60 min of house at 126 BPM with your artists')
})

// ---------- The request ----------

const today = () => new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short' }).format(new Date())

function posts(page: Page) {
  const bodies: Record<string, unknown>[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/sets') bodies.push(r.postDataJSON())
  })
  return bodies
}

async function reference(page: Page) {
  const response = await page.request.get(`${WEB}/api/artists/reference/house`)
  expect(response.status()).toBe(200)
  return ((await response.json()) as { artists: { id: string }[] }).artists.map((a) => a.id)
}

test('the request is exactly the one sent before, with everything left or put back to its default', async ({ page }) => {
  await openCreate(page)
  const artistIds = await reference(page)
  const bodies = posts(page)
  // Changed and put back: nothing of it is sent.
  await openControl(page, 'popularity')
  const popularity = page.getByRole('slider', { name: 'Popularidad', exact: true })
  await popularity.fill('80')
  await popularity.fill('50')
  const repeated = page.getByRole('switch', { name: /Permitir canciones repetidas/ })
  await repeated.check()
  await repeated.uncheck()
  await openControl(page, 'duration')
  await page.getByRole('button', { name: 'Alargar cada canción' }).click()
  await page.getByRole('button', { name: 'Acortar cada canción' }).click()
  await submit(page).click()
  await expect(page).toHaveURL(/\/sesiones\//)
  expect(bodies).toEqual([{ profile: 'house', duration: 60, bpm: 126, name: `House, ${today()}`, artistIds }])
})

test('the new steppers and shortcuts send what they show, in the same shape', async ({ page }) => {
  await openCreate(page)
  const artistIds = await reference(page)
  const bodies = posts(page)
  await openControl(page, 'duration')
  await page.getByRole('button', { name: '90 min', exact: true }).click()
  await page.getByRole('button', { name: 'Alargar la sesión' }).click()
  const duration = Number(await page.getByLabel('Duración (min)').inputValue())
  expect(duration).toBeGreaterThan(90)
  await page.getByRole('button', { name: 'Alargar cada canción' }).click()
  const trackMinutes = Number((await page.getByLabel('Minutos por canción').inputValue()).replace(',', '.'))
  expect(trackMinutes).toBeGreaterThan(4)
  await openControl(page, 'bpm')
  await page.getByRole('button', { name: 'Subir BPM' }).click()
  await openControl(page, 'warm')
  const warm = page.locator('li[data-phase="warm"]')
  if (page.viewportSize()!.width < 1024) await warm.locator('summary').click()
  await warm.getByRole('button', { name: 'Subir la parte de Calentamiento' }).click()
  const share = Number(await warm.getByLabel('Parte de la sesión (%)').inputValue())
  expect(share).toBeGreaterThan(20)
  await openControl(page, 'rise')
  const rise = page.locator('li[data-phase="rise"]')
  if (page.viewportSize()!.width < 1024) await rise.locator('summary').click()
  await rise.getByRole('button', { name: 'Bajar la parte de Subida' }).click()
  const other = Number(await rise.getByLabel('Parte de la sesión (%)').inputValue())
  expect(share + other).toBe(40)
  await submit(page).click()
  await expect(page).toHaveURL(/\/sesiones\//)
  expect(bodies).toEqual([{
    profile: 'house', duration, bpm: 127, trackMinutes, name: `House, ${today()}`, artistIds,
    phases: [
      { key: 'warm', share }, { key: 'rise', share: other }, { key: 'known', share: 20 },
      { key: 'peak', share: 30 }, { key: 'close', share: 10 },
    ],
  }])
})

// ---------- The reference line ----------

/** The middle line of the card on show, once it has stopped moving. */
async function middle(page: Page, id: string) {
  await expect(card(page, id)).toBeVisible()
  return page.evaluate(async (id) => {
    const box = document.querySelector(`[data-editor="${id}"]`)!
    let last = ''
    for (let still = 0; still < 8; ) {
      await new Promise((done) => requestAnimationFrame(done))
      const { top, bottom } = box.getBoundingClientRect()
      still = `${top},${bottom}` === last && !box.getAnimations().length ? still + 1 : 0
      last = `${top},${bottom}`
    }
    const r = box.getBoundingClientRect()
    const column = document.querySelector('[data-editors]')!.getBoundingClientRect()
    const words = document.querySelectorAll('[data-sentence] [data-token]')
    const axis = (words[0]!.getBoundingClientRect().top + words[words.length - 1]!.getBoundingClientRect().bottom) / 2
    return {
      middle: (r.top + r.bottom) / 2, top: r.top, bottom: r.bottom, height: r.height, axis,
      columnTop: column.top, columnBottom: column.bottom,
    }
  }, id)
}
type Box = Awaited<ReturnType<typeof middle>>

/** Centred on the line, unless one end has reached the column. */
function expectOnLine(box: Box, label: string) {
  const free = box.top > box.columnTop + 1 && box.bottom < box.columnBottom - 1
  const touching = !free && (Math.abs(box.top - box.columnTop) <= 1 || Math.abs(box.bottom - box.columnBottom) <= 1)
  expect(free ? Math.abs(box.middle - box.axis) <= 1.5 : touching, `${label} ${JSON.stringify(box)}`).toBe(true)
  expect(box.bottom, label).toBeLessThanOrEqual(box.columnBottom + 1)
  expect(box.top, label).toBeGreaterThanOrEqual(box.columnTop - 1)
}

function expectSame(now: Box, before: Box, label: string) {
  expect({ top: Math.round(now.top), height: Math.round(now.height) }, label).toEqual({
    top: Math.round(before.top), height: Math.round(before.height),
  })
}

for (const [width, height] of [[1280, 800], [1440, 900]] as const) {
  test(`every card shares the line of the sentence at ${width}x${height}`, async ({ page }) => {
    test.skip(page.viewportSize()!.width < 1024, 'cards are of the desktop')
    await page.setViewportSize({ width, height })
    await openCreate(page)
    const axes: number[] = []
    for (const id of [...CONTROLS, ...PHASE_KEYS]) {
      await openControl(page, id)
      const box = await middle(page, id)
      expectOnLine(box, id)
      axes.push(Math.round(box.axis))
    }
    expect(new Set(axes).size, String(axes)).toBe(1)
  })

  test(`artists: the card grows both ways and returns to its place at ${width}x${height}`, async ({ page }) => {
    test.skip(page.viewportSize()!.width < 1024, 'cards are of the desktop')
    await page.setViewportSize({ width, height })
    await openCreate(page)
    await openControl(page, 'artists')
    // A short list, far from the limits, to see it grow both ways.
    while ((await removers(page).count()) > 3) {
      const left = await removers(page).count()
      await removers(page).first().click()
      await expect(removers(page)).toHaveCount(left - 1)
    }
    const short = await middle(page, 'artists')
    expectOnLine(short, 'three artists')

    await search(page).fill('uno')
    await expect(panel(page).getByText('3 resultados', { exact: true })).toBeVisible()
    const results = await middle(page, 'artists')
    expect(results.height).toBeGreaterThan(short.height)
    expectOnLine(results, 'results')
    await search(page).fill('')
    await expect(panel(page).getByText('3 resultados', { exact: true })).toHaveCount(0)
    expectSame(await middle(page, 'artists'), short, 'search cleared')

    for (let n = 4; n <= 20; n++) {
      await search(page).fill(`mas${n}`)
      await panel(page).getByRole('button', { name: `Añadir a mas${n} 1`, exact: true }).click()
      await expect(removers(page)).toHaveCount(n)
    }
    await search(page).fill('')
    const full = await middle(page, 'artists')
    expectOnLine(full, 'twenty artists')
    expect(full.height).toBeGreaterThan(short.height)
    for (let n = 19; n >= 3; n--) {
      await removers(page).last().click()
      await expect(removers(page)).toHaveCount(n)
    }
    expectSame(await middle(page, 'artists'), short, 'back to three')
  })
}

test('emptying a box returns it to its place: errors, removed artists and removed phases', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 1024, 'cards are of the desktop')
  await openCreate(page)

  await openControl(page, 'duration')
  const duration = await middle(page, 'duration')
  await page.getByLabel('Duración (min)').fill('1')
  expectOnLine(await middle(page, 'duration'), 'duration with an error')
  await page.getByLabel('Duración (min)').fill('60')
  expectSame(await middle(page, 'duration'), duration, 'duration after the error')

  await openControl(page, 'artists')
  await expect(removers(page).first()).toBeVisible()
  const artists = await middle(page, 'artists')
  while (await removers(page).count()) {
    const left = await removers(page).count()
    await removers(page).first().click()
    await expect(removers(page)).toHaveCount(left - 1)
  }
  // With too few, it also says so under the button.
  expectOnLine(await middle(page, 'artists'), 'no artists')
  await panel(page).getByRole('button', { name: 'Restaurar los iniciales' }).click()
  await expect(removers(page)).toHaveCount(12)
  expectSame(await middle(page, 'artists'), artists, 'artists restored')

  await openControl(page, 'peak')
  const peak = await middle(page, 'peak')
  for (const key of ['warm', 'rise', 'known', 'close']) {
    await openControl(page, key)
    await page.locator(`li[data-phase="${key}"]`).getByRole('button', { name: /^Quitar la fase/ }).click()
    await expect(page.locator(`li[data-phase="${key}"]`)).toHaveCount(0)
  }
  await openControl(page, 'peak')
  expectOnLine(await middle(page, 'peak'), 'only the peak')
  for (const name of ['Calentamiento', 'Subida', 'Reconocibles', 'Cierre']) {
    await page.getByRole('button', { name: `Recuperar ${name}` }).click()
  }
  await expect(page.locator('li[data-phase]')).toHaveCount(5)
  await openControl(page, 'peak')
  expectSame(await middle(page, 'peak'), peak, 'peak with all the phases back')
  await expect(page.locator('[data-tape="peak"]')).toHaveAccessibleName(/30 % de la sesión, 126 a 129 BPM/)
})

test('narrowed from a desktop, as a tablet turned upright, the stacked cards keep their own size', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 1024, 'starts on a desktop')
  await openCreate(page)
  for (const id of [...CONTROLS, ...PHASE_KEYS]) {
    await openControl(page, id)
    await middle(page, id)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  for (const id of [...CONTROLS, ...PHASE_KEYS]) await expect(card(page, id)).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/crear-narrowed-390.png`, fullPage: true })
  // Nothing of the desktop placement may stay on a card: it cuts or stretches it.
  await expect
    .poll(() =>
      page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('[data-editor]')]
          .filter((el) => el.style.marginTop || el.style.minHeight || el.style.maxHeight || el.scrollHeight > el.clientHeight + 1)
          .map((el) => `${el.dataset.editor}: ${el.getAttribute('style')} ${el.scrollHeight}/${el.clientHeight}`)))
    .toEqual([])
})

// ---------- Artists: long, many, failing ----------

test('100 characters of search and 20 artists: nothing overflows and the search stays reachable', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 1024, 'cards are of the desktop')
  await openCreate(page)
  await openControl(page, 'artists')
  await search(page).fill('a'.repeat(100))
  await expect(search(page)).toHaveValue('a'.repeat(100))
  await search(page).press('End')
  await search(page).pressSequentially('bbb')
  await expect(search(page)).toHaveValue('a'.repeat(100))
  await expect(panel(page).getByText('3 resultados', { exact: true })).toBeVisible()
  await noOverflow(page, 'long results')
  for (let n = 13; n <= 20; n++) {
    await search(page).fill(`${'x'.repeat(90)}${n}`)
    await panel(page).getByRole('button', { name: `Añadir a ${'x'.repeat(90)}${n} 1`, exact: true }).click()
    await expect(removers(page)).toHaveCount(n)
  }
  await search(page).fill('')
  await noOverflow(page, 'twenty artists')
  // At the bottom of the card, the field is still one scroll or Shift+Tab away.
  const restore = panel(page).getByRole('button', { name: 'Restaurar los iniciales' })
  await restore.focus()
  await expect(restore).toBeInViewport()
  await removers(page).last().focus()
  await expect(removers(page).last()).toBeInViewport()
  await search(page).focus()
  await expect(search(page)).toBeInViewport({ ratio: 1 })
  await expect(submit(page)).toBeInViewport({ ratio: 1 })
})

for (const [name, mode, title] of [
  ['failed', { searchStatus: 500 }, 'La búsqueda no responde'],
  ['permission', { revoked: true }, 'Spotify ha retirado el permiso'],
  ['limit', null, 'Demasiadas búsquedas'],
] as const) {
  test(`search ${name}: told inside the card, which returns to its place when cleared`, async ({ page }) => {
    test.skip(page.viewportSize()!.width < 1024, 'cards are of the desktop')
    await openCreate(page)
    await openControl(page, 'artists')
    await expect(removers(page).first()).toBeVisible()
    const before = await middle(page, 'artists')
    if (mode) await spotifyMode(mode)
    if (name === 'permission') await sql("update spotify_tokens set access_expires_at = now() - interval '1 second'")
    if (name === 'limit') {
      await page.route('**/api/artists?*', (route) => route.fulfill({ status: 429, json: { error: 'rate_limited' } }))
    }
    await search(page).fill('uno')
    await expect(panel(page).getByText(title)).toBeInViewport()
    expectOnLine(await middle(page, 'artists'), name)
    await expectSentence(page, 'Una sesión de 60 min de house a 126 BPM con 12 artistas')
    await expect(submit(page)).not.toHaveAttribute('aria-disabled', 'true')
    await noOverflow(page)
    await page.screenshot({ path: `${SHOTS}/crear-buscador-${name}-1280x800.png` })
    await search(page).fill('')
    await expect(panel(page).getByText(title)).toHaveCount(0)
    expectSame(await middle(page, 'artists'), before, 'cleared')
  })
}

// ---------- Creating that fails ----------

for (const [name, reaches] of [['the answer is lost', true], ['the request never arrives', false]] as const) {
  test(`${name}: it says it does not know, keeps everything and does not repeat on its own`, async ({ page }) => {
    await openCreate(page)
    const bodies = posts(page)
    await openControl(page, 'duration')
    await page.getByLabel('Duración (min)').fill('90')
    await page.route('**/api/sets', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      if (reaches) expect((await route.fetch()).status()).toBe(201)
      return route.abort()
    })
    await submit(page).click()
    await expect(page.getByText('No sabemos si se ha creado')).toBeInViewport()
    await expect(page.getByText('Se ha cortado la conexión. Mira en tus sesiones antes de repetir.')).toBeInViewport()
    expect(bodies).toHaveLength(1)
    expect(await count('sets')).toBe(reaches ? 1 : 0)
    expect(await page.evaluate(() => document.activeElement?.textContent)).toContain('No sabemos si se ha creado')
    await expect(page.getByLabel('Duración (min)')).toHaveValue('90')
    await noOverflow(page)
    if (page.viewportSize()!.width >= 1024) {
      await expect(submit(page)).toBeInViewport({ ratio: 1 })
      await expectSentence(page, 'Una sesión de 90 min de house a 126 BPM con 12 artistas')
      expectOnLine(await middle(page, 'duration'), name)
      await page.screenshot({ path: `${SHOTS}/crear-sin-confirmar-1280x800.png` })
    }
  })
}

test('the limit of the day: told, the button stays blocked and pressing again sends nothing', async ({ page }) => {
  await openCreate(page)
  for (let i = 0; i < 20; i++) await createSet(page.request, { name: `Previa ${i}`, duration: 20 })
  const bodies = posts(page)
  await submit(page).click()
  await expect(page.getByText('Has llegado al límite de hoy')).toBeVisible()
  await expect(submit(page)).toHaveAttribute('aria-disabled', 'true')
  await submit(page).click({ force: true })
  await expect(page.getByText(/Puedes crear 20 sesiones al día/).first()).toBeVisible()
  expect(bodies).toHaveLength(1)
  expect(await count('sets')).toBe(20)
  await noOverflow(page)
  if (page.viewportSize()!.width >= 1024) {
    await expectSentence(page, 'Una sesión de 60 min de house a 126 BPM con 12 artistas')
    expectOnLine(await middle(page, 'duration'), 'limit')
    await page.screenshot({ path: `${SHOTS}/crear-limite-1280x800.png` })
  }
})

// ---------- Keyboard, sizes, look ----------

const focusShows = (page: Page) =>
  page.evaluate(() => {
    let el = document.activeElement as HTMLElement | null
    if (!el || el === document.body) return false
    // Some fields draw the ring on the box around them.
    for (let i = 0; el && i < 3; i++, el = el.parentElement) {
      const style = getComputedStyle(el)
      if (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2) return true
    }
    return false
  })

test('keyboard: every word of the sentence and every phase opens its card and reaches its controls', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 1024, 'the sentence is of the desktop')
  await openCreate(page)
  const tokens = ['duration', 'profile', 'bpm', 'artists', 'popularity']
  await page.locator('[data-token="duration"]').focus()
  for (const [i, id] of tokens.entries()) {
    const token = page.locator(`[data-token="${id}"]`)
    await expect(token, id).toBeFocused()
    await page.keyboard.press(i % 2 ? 'Space' : 'Enter')
    await expect(token, id).toHaveAttribute('aria-expanded', 'true')
    await expect(card(page, id), id).toBeVisible()
    await expect(page.locator('[data-editor]:visible'), id).toHaveCount(1)
    await expect(token, id).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Tab')
    expect(await focusShows(page), `focus on ${id}`).toBe(true)
    if (id !== 'popularity') await page.keyboard.press('Tab')
  }
  // From the last word, Tab goes into its card.
  await page.keyboard.press('Tab')
  await expect(page.getByRole('slider', { name: 'Popularidad', exact: true })).toBeFocused()
  expect(await focusShows(page)).toBe(true)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('End')
  await expect(popularityToken(page)).toHaveText('Popularidad: alta')
  await page.keyboard.press('Tab')
  const repeated = page.getByRole('switch', { name: /Permitir canciones repetidas/ })
  await expect(repeated).toBeFocused()
  await page.keyboard.press('Space')
  await expect(repeated).toBeChecked()

  for (const key of PHASE_KEYS) {
    const part = page.locator(`[data-tape="${key}"]`)
    await part.focus()
    await page.keyboard.press('Enter')
    await expect(part, key).toHaveAttribute('aria-expanded', 'true')
    await expect(card(page, key), key).toBeVisible()
    await expect(part, key).toBeFocused()
    expect(await focusShows(page), key).toBe(true)
  }
})

/** What can be pressed and is smaller than 44px. A field or radio counts by the box that takes the press. */
const small = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('button, a[href], input, summary, [role="switch"]')]
      .filter((el) => el.checkVisibility() && !el.closest('.sr-only, [inert]'))
      .map((el) => {
        const target = el.matches('input[type=radio]') ? el.closest('label')!
          : el.matches('input[type=search]') ? el.parentElement! : el
        const r = target.getBoundingClientRect()
        return { name: el.getAttribute('aria-label') ?? el.textContent?.trim() ?? el.id, w: Math.round(r.width), h: Math.round(r.height) }
      })
      .filter((t) => t.w > 1 && (t.w < 44 || t.h < 44)),
  )

const SIZES = [[375, 667], [390, 844], [1280, 800], [1440, 900]] as const

test('44px targets and no horizontal scroll with each control open, at four sizes', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 1024, 'sets its own sizes')
  await openCreate(page)
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height })
    await page.reload()
    await expect(page.getByRole('button', { name: /^Quitar a /, includeHidden: true }).first()).toBeAttached()
    for (const id of [...CONTROLS, ...PHASE_KEYS]) {
      await openControl(page, id)
      await noOverflow(page, `${id} ${width}`)
      expect(await small(page), `${id} ${width}`).toEqual([])
    }
  }
})

test('body text is 15px/1.35 and no screen scrolls sideways', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 1024, 'sets its own sizes')
  await signIn(page.request)
  const madeId = await createSet(page.request, { name: 'Texto' })
  for (const path of ['/', '/crear', `/sesiones/${madeId}`, '/cuenta', '/invitaciones', '/estado', '/entrar']) {
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height })
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1 }), path).toBeAttached()
      await expect(page.locator('[aria-busy="true"]'), path).toHaveCount(0)
      const body = await page.evaluate(() => {
        const s = getComputedStyle(document.body)
        return [s.fontSize, Math.round(parseFloat(s.lineHeight) * 100) / 100]
      })
      expect(body, path).toEqual(['15px', 20.25])
      await noOverflow(page, `${path} ${width}`)
    }
  }
})

test('reduced motion: opening, adding and removing animate nothing', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openCreate(page)
  const moving = () =>
    page.evaluate(() =>
      document.getAnimations().filter((a) => Number(a.effect?.getComputedTiming().duration) > 10).length)
  for (const id of [...CONTROLS, ...PHASE_KEYS]) {
    await openControl(page, id)
    expect(await moving(), id).toBe(0)
  }
  await openControl(page, 'artists')
  await removers(page).first().click()
  expect(await moving(), 'removed').toBe(0)
})

test('without transparencies there is no backdrop-filter, in light and dark, with cards open', async ({ page }) => {
  const cdp = await page.context().newCDPSession(page)
  await openCreate(page)
  for (const scheme of ['light', 'dark']) {
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-color-scheme', value: scheme },
        { name: 'prefers-reduced-transparency', value: 'reduce' },
      ],
    })
    await page.reload()
    await expect(page.getByRole('button', { name: /^Quitar a /, includeHidden: true }).first()).toBeAttached()
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.glass), scheme).toBe('off')
    for (const id of [...CONTROLS, ...PHASE_KEYS]) {
      await openControl(page, id)
      const filtered = await page.evaluate(() =>
        [...document.querySelectorAll('*')].flatMap((e) =>
          ['', '::before', '::after'].filter((p) => getComputedStyle(e, p || null).backdropFilter !== 'none')
            .map((p) => `${e.tagName}.${e.className}${p}`)))
      expect(filtered, `${scheme} ${id}`).toEqual([])
    }
  }
})

// ---------- Screenshots for design review ----------

for (const scheme of ['light', 'dark'] as const) {
  test(`screenshots of each open control, ${scheme}`, async ({ page }) => {
    test.skip(page.viewportSize()!.width < 1024, 'sets its own sizes')
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
    await openCreate(page)
    const take = (name: string) => page.screenshot({ path: `${SHOTS}/crear-${name}-${scheme}.png`, fullPage: true })
    for (const [width, height] of [[1280, 800], [1440, 900]] as const) {
      await page.setViewportSize({ width, height })
      for (const id of [...CONTROLS, 'peak']) {
        await openControl(page, id)
        await middle(page, id)
        await take(`${id}-${width}x${height}`)
      }
    }
    await openControl(page, 'artists')
    for (let n = 13; n <= 20; n++) {
      await search(page).fill(`artista${n}`)
      await panel(page).getByRole('button', { name: `Añadir a artista${n} 1`, exact: true }).click()
      await expect(removers(page)).toHaveCount(n)
    }
    await search(page).fill('muchos')
    await expect(panel(page).getByText('3 resultados', { exact: true })).toBeVisible()
    await take('artists-full-1440x900')
    await page.setViewportSize({ width: 1280, height: 800 })
    await middle(page, 'artists')
    await take('artists-full-1280x800')
    await openControl(page, 'duration')
    await page.getByLabel('Duración (min)').fill('1')
    await take('error-1280x800')
    await page.getByLabel('Duración (min)').fill('60')
    for (const width of [390, 375]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 800 })
      // As a phone loads it, without what a resized window carries over.
      await page.reload()
      await expect(page.getByRole('button', { name: /^Quitar a /, includeHidden: true }).first()).toBeAttached()
      await noOverflow(page)
      await take(`stacked-${width}`)
    }
  })
}

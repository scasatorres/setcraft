// Loose ends: renaming a failed export, «Restablecer» in «Crear» and undoing a must-have already back.
import { createHash } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { WEB } from './env'
import { closeControl, expect, openControl, origin, setAction, signIn, spotifyMode, sql, test } from './helpers'
import { createSet, flatten, openDetail, read, removeSong, titles, toPage } from './set-edit'
import { tracker, uris } from './set-export'

let problems: string[] = []
test.beforeEach(async ({ page }, info) => {
  await sql('delete from sets')
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 375, height: 760 })
  else await page.setViewportSize({ width: 1280, height: 800 })
  problems = []
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (m) => /Content Security Policy/i.test(m.text()) && problems.push(m.text()))
  await page.route('https://open.spotify.com/**', (route) => route.fulfill({ status: 204 }))
})
test.afterEach(() => expect(problems).toEqual([]))

type Locale = 'es' | 'en'

async function language(page: Page, locale: Locale) {
  await page.evaluate((l) => localStorage.setItem('setcraft.locale', l), locale)
  await page.reload()
}

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `e2e/.screens/loose-${name}-${page.viewportSize()!.width}.png` })

/** Nothing sticks out sideways nor is cut with an ellipsis inside what is given. */
async function whole(locator: Locator) {
  const bad = await locator.evaluate((root) => {
    const width = document.documentElement.clientWidth
    return [root, ...root.querySelectorAll<HTMLElement>('*')]
      .filter((el): el is HTMLElement => el instanceof HTMLElement && el.checkVisibility() && !el.closest('.sr-only'))
      .filter((el) => el.getBoundingClientRect().right > width + 1 ||
        (getComputedStyle(el).textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth))
      .map((el) => `${el.tagName} ${el.textContent?.slice(0, 40)}`)
  })
  expect(bad).toEqual([])
}

// ---------- 1. Renaming after a failed export ----------

const L = {
  es: { export: 'Exportar a Spotify', create: 'Crear lista', change: 'Cambiar el nombre de la lista', field: 'Nombre de la lista', done: 'Lista creada en Spotify', cancel: 'Cancelar' },
  en: { export: 'Export to Spotify', create: 'Create playlist', change: 'Change the playlist name', field: 'Playlist name', done: 'Playlist created in Spotify', cancel: 'Cancel' },
} as const

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const dialog = (page: Page) => page.getByRole('dialog')
const inDialog = (page: Page, name: string) => dialog(page).getByRole('button', { name, exact: true })

async function openSetPage(page: Page, locale: Locale = 'es') {
  await signIn(page.request)
  const id = await createSet(page.request)
  await page.goto(`/sesiones/${id}`)
  if (locale === 'en') await language(page, 'en')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  return id
}

async function startExport(page: Page, locale: Locale = 'es') {
  await setAction(page, L[locale].export)
  await inDialog(page, L[locale].create).click()
}

const failures = [
  ['Spotify refuses to create it', { createStatus: 400 }],
  ['Spotify limits the requests', { limited: { times: 20, retryAfter: 1 } }],
] as const

for (const [what, mode] of failures) {
  test(`1: ${what}: the name can be changed before trying again`, async ({ page }) => {
    const playlists = await tracker()
    const id = await openSetPage(page)
    await spotifyMode(mode)
    await startExport(page)

    const change = button(page, L.es.change)
    await expect(change).toBeVisible()
    expect(await playlists()).toHaveLength(0)
    await shot(page, `export-failed-${what.replace(/\W+/g, '-')}-es`)
    await whole(page.locator('main'))

    await spotifyMode()
    await change.click()
    const field = dialog(page).getByLabel(L.es.field)
    await expect(field).toBeVisible()
    await expect(field).toBeEditable()
    await field.fill('Otro nombre')
    await shot(page, 'export-rename-dialog-es')
    await inDialog(page, L.es.create).click()

    await expect(page.getByText(L.es.done, { exact: true })).toBeVisible()
    await expect(change).toHaveCount(0)
    const made = await playlists()
    expect(made).toHaveLength(1)
    expect(made[0]).toMatchObject({ name: 'Otro nombre', uris: await uris(id) })
  })
}

test('1: after a missing permission, signing in again leads back to a name that can be changed', async ({ page }) => {
  const playlists = await tracker()
  const id = await openSetPage(page)
  await spotifyMode({ createStatus: 403 })
  await startExport(page)
  await expect(button(page, 'Entrar con Spotify')).toBeVisible()
  expect(await playlists()).toHaveLength(0)

  await spotifyMode()
  const back = page.waitForResponse((r) => r.url().includes('/api/auth/callback'))
  await button(page, 'Entrar con Spotify').click()
  expect((await back).status()).toBe(303)
  await expect(page.getByRole('link', { name: /Viernes en casa/ })).toBeVisible()
  await page.goto(`/sesiones/${id}`)
  await setAction(page, L.es.export)
  await dialog(page).getByLabel(L.es.field).fill('Otro nombre')
  await inDialog(page, L.es.create).click()
  await expect(page.getByText(L.es.done, { exact: true })).toBeVisible()
  expect((await playlists()).map((p) => p.name)).toEqual(['Otro nombre'])
})

test('1: by keyboard, in English; cancelling keeps the way back, and a second failure offers it again', async ({ page }) => {
  const playlists = await tracker()
  await openSetPage(page, 'en')
  await spotifyMode({ createStatus: 400 })
  await startExport(page, 'en')

  const change = button(page, L.en.change)
  await expect(change).toBeVisible()
  await shot(page, 'export-failed-en')
  await whole(page.locator('main'))

  await change.focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page).getByLabel(L.en.field)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(change).toBeVisible()
  await expect(change).toBeFocused()
  expect(await playlists()).toHaveLength(0)

  await page.keyboard.press('Enter')
  await dialog(page).getByLabel(L.en.field).fill('Second try')
  await shot(page, 'export-rename-dialog-en')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(change).toBeVisible()
  expect(await playlists()).toHaveLength(0)

  await spotifyMode()
  await change.click()
  await dialog(page).getByLabel(L.en.field).fill('Third try')
  await inDialog(page, L.en.create).click()
  await expect(page.getByText(L.en.done, { exact: true })).toBeVisible()
  expect((await playlists()).map((p) => p.name)).toEqual(['Third try'])
})

test('1: with a half-made playlist there is no renaming, and retrying completes it', async ({ page }) => {
  const playlists = await tracker()
  await openSetPage(page)
  await spotifyMode({ itemsStatus: 500 })
  await startExport(page)
  await expect(page.getByText('La exportación se quedó a medias', { exact: true })).toBeVisible()
  await expect(button(page, L.es.change)).toHaveCount(0)
  await page.reload()
  await expect(page.getByText('La exportación se quedó a medias', { exact: true })).toBeVisible()
  await expect(button(page, L.es.change)).toHaveCount(0)
  await spotifyMode()
  await setAction(page, 'Reintentar exportación')
  await expect(page.getByText('Lista actualizada en Spotify', { exact: true })).toBeVisible()
  expect((await playlists()).map((p) => p.name)).toEqual(['Viernes en casa'])
})

test('1: when the playlist may have been created, no other name is offered', async ({ page }) => {
  await openSetPage(page)
  await spotifyMode({ createStatus: 500 })
  await startExport(page)
  await expect(page.getByText(/podrías acabar con dos/).first()).toBeVisible()
  await expect(button(page, L.es.change)).toHaveCount(0)
})

test('1: a failed update of an existing playlist offers no renaming', async ({ page }) => {
  const playlists = await tracker()
  await openSetPage(page)
  await startExport(page)
  await expect(page.getByText(L.es.done, { exact: true })).toBeVisible()
  await spotifyMode({ itemsStatus: 500 })
  await setAction(page, 'Actualizar en Spotify')
  await inDialog(page, 'Actualizar la lista').click()
  await expect(page.getByText(/La exportación se quedó a medias|No se ha podido/).first()).toBeVisible()
  await expect(button(page, L.es.change)).toHaveCount(0)
  await shot(page, 'export-update-failed-es')
  expect(await playlists()).toHaveLength(1)
})

// ---------- 2. «Restablecer» in «Crear» ----------

const C = {
  es: { bpm: 'BPM de la fase', pop: 'Popularidad de la fase', resetBpm: 'Restablecer el BPM de Calentamiento', resetPop: 'Restablecer la popularidad de Calentamiento', word: 'Restablecer', general: 'Popularidad', create: 'Crear sesión' },
  en: { bpm: 'Phase BPM', pop: 'Phase popularity', resetBpm: 'Reset Warm-up BPM', resetPop: 'Reset Warm-up popularity', word: 'Reset', general: 'Popularity', create: 'Create set' },
} as const

async function openCreate(page: Page, locale: Locale = 'es') {
  await signIn(page.request)
  await page.goto('/crear')
  if (locale === 'en') await language(page, 'en')
  await expect(page.getByRole('button', { name: /^(Quitar a|Remove) /, includeHidden: true }).first()).toBeAttached()
}

const warm = (page: Page) => page.locator('li[data-phase="warm"]')
const anyReset = (scope: Page | Locator) => scope.getByRole('button', { name: /^(Restablecer|Reset)\b/, includeHidden: true })

function fields(page: Page, locale: Locale) {
  const t = C[locale]
  return {
    bpm: warm(page).getByLabel(t.bpm),
    pop: warm(page).getByRole('slider', { name: t.pop }),
    resetBpm: warm(page).getByRole('button', { name: new RegExp(`^${t.resetBpm.replace(/Warm-up/, '.+')}$`) }),
    resetPop: warm(page).getByRole('button', { name: new RegExp(`^${t.resetPop.replace(/Warm-up/, '.+')}$`) }),
  }
}

for (const locale of ['es', 'en'] as const) {
  test(`2: each override of a phase is reverted on its own, without reloading (${locale})`, async ({ page }) => {
    await openCreate(page, locale)
    await page.evaluate(() => Object.assign(window, { sameDocument: true }))
    const f = fields(page, locale)
    // Untouched, no phase offers it.
    for (const key of ['warm', 'rise', 'known', 'peak', 'close']) {
      await openControl(page, key)
      await expect(page.locator(`li[data-phase="${key}"]`).getByLabel(C[locale].bpm)).toBeVisible()
      await expect(anyReset(page), key).toHaveCount(0)
    }
    await openControl(page, 'warm')
    const bpm = await f.bpm.inputValue()
    const pop = await f.pop.inputValue()
    await shot(page, `create-untouched-${locale}`)

    await f.bpm.fill(locale === 'es' ? '110 a 112' : '110 to 112')
    await expect(f.resetBpm).toBeVisible()
    await expect(f.resetBpm).toHaveText(C[locale].word)
    await expect(anyReset(page)).toHaveCount(1)

    await f.pop.fill('90')
    await expect(f.resetPop).toBeVisible()
    await expect(anyReset(page)).toHaveCount(2)
    await shot(page, `create-overridden-${locale}`)
    await whole(warm(page))

    await f.resetBpm.click()
    await expect(f.bpm).toHaveValue(bpm)
    await expect(f.resetBpm).toHaveCount(0)
    await expect(f.pop).toHaveValue('90')
    await expect(f.resetPop).toBeVisible()

    await f.resetPop.click()
    await expect(f.pop).toHaveValue(pop)
    await expect(anyReset(page)).toHaveCount(0)
    await shot(page, `create-reset-${locale}`)
    expect(await page.evaluate(() => 'sameDocument' in window)).toBe(true)
  })
}

test('2: by keyboard the focus stays with the phase, and what is sent carries no override', async ({ page }) => {
  await openCreate(page)
  const bodies: Record<string, unknown>[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/sets') bodies.push(r.postDataJSON())
  })
  const f = fields(page, 'es')
  await openControl(page, 'warm')
  await f.bpm.fill('110 a 112')
  await f.pop.fill('90')
  for (const reset of [f.resetBpm, f.resetPop]) {
    await reset.focus()
    await shot(page, 'create-reset-focused-es')
    await page.keyboard.press('Enter')
    await expect(reset).toHaveCount(0)
    await expect
      .poll(() => page.evaluate(() => !!document.activeElement?.closest('li[data-phase="warm"]')), { message: 'focus lost' })
      .toBe(true)
  }
  await closeControl(page)
  await button(page, C.es.create).click()
  await expect(page).toHaveURL(/\/sesiones\//)
  expect(bodies).toHaveLength(1)
  expect(bodies[0]).not.toHaveProperty('phases')
})

test('2: an unreadable BPM can be reverted too, and the screen is valid again', async ({ page }) => {
  await openCreate(page)
  const f = fields(page, 'es')
  await openControl(page, 'warm')
  const bpm = await f.bpm.inputValue()
  await f.bpm.fill('abc')
  await f.bpm.blur()
  await expect(f.bpm).toHaveAttribute('aria-invalid', 'true')
  await expect(f.resetBpm).toBeVisible()
  await shot(page, 'create-invalid-es')
  await whole(warm(page))
  await f.resetBpm.click()
  await expect(f.bpm).toHaveValue(bpm)
  await expect(f.bpm).not.toHaveAttribute('aria-invalid', 'true')
  await expect(anyReset(page)).toHaveCount(0)
})

test('2: a reverted field follows the general values again; the others never offer it', async ({ page }) => {
  await openCreate(page)
  const f = fields(page, 'es')
  const general = page.getByRole('slider', { name: C.es.general, exact: true })
  const setGeneral = async (value: string) => {
    await openControl(page, 'popularity')
    await general.fill(value)
    await openControl(page, 'warm')
  }
  // What the phase shows on its own for two general values.
  await setGeneral('70')
  const atHigh = await f.pop.inputValue()
  await setGeneral('40')
  const atLow = await f.pop.inputValue()
  expect(atHigh).not.toBe(atLow)
  await expect(anyReset(page)).toHaveCount(0)

  await f.pop.fill('90')
  await setGeneral('70')
  await expect(f.pop).toHaveValue('90')
  await f.resetPop.click()
  await expect(f.pop).toHaveValue(atHigh)
  await setGeneral('40')
  await expect(f.pop).toHaveValue(atLow)
  await expect(anyReset(page)).toHaveCount(0)

  // The same with the central BPM.
  const before = await f.bpm.inputValue()
  await openControl(page, 'bpm')
  await page.getByRole('button', { name: 'Subir BPM' }).click()
  await openControl(page, 'warm')
  await expect(f.bpm).not.toHaveValue(before)
  const derived = await f.bpm.inputValue()
  await expect(anyReset(page)).toHaveCount(0)
  await f.bpm.fill('110 a 112')
  await f.resetBpm.click()
  await expect(f.bpm).toHaveValue(derived)
})

// ---------- 3. Undoing a must-have that is already back ----------

// The id the fake search gives to «faro 1».
const FARO = createHash('sha1').update('faro:track:1').digest('hex').slice(0, 22)

const addMustHave = async (page: Page, id: string) => {
  // As the search does: the catalog learns of the song before it is added.
  const known = await page.request.post(`${WEB}/api/tracks`, { headers: origin, data: { id: FARO } })
  expect(known.status(), await known.text()).toBe(200)
  const { revision } = await read(page.request, id)
  const response = await page.request.post(`${WEB}/api/sets/${id}/must-haves`, { headers: origin, data: { revision, trackId: FARO } })
  expect(response.status(), await response.text()).toBe(200)
}
const copies = async (id: string) =>
  Number((await sql(`select count(*) as n from set_tracks where set_id = '${id}' and track_id = '${FARO}' and not removed`))[0]!.n)

async function removedMustHave(page: Page) {
  await signIn(page.request)
  const id = await createSet(page.request)
  await flatten(id)
  await addMustHave(page, id)
  await page.goto(`/sesiones/${id}`)
  const title = `Pedida ${FARO.slice(0, 4)}`
  await toPage(page, 'fases')
  await removeSong(page, title)
  await expect.poll(() => copies(id)).toBe(0)
  return { id, title }
}

const undoButton = (page: Page) => page.getByRole('button', { name: /^(Deshacer|Undo)$/ })

test('3: added again elsewhere, «Deshacer» says the set changed, shows it once and goes away', async ({ page }) => {
  const { id, title } = await removedMustHave(page)
  await undoButton(page).hover()
  await addMustHave(page, id)
  await undoButton(page).click()

  await expect(page.getByText(/La sesión (había|ha) cambiado|Ya era imprescindible/).first()).toBeVisible()
  await expect(page.getByText('otra edición')).toHaveCount(0)
  await shot(page, 'undo-elsewhere-es')
  await expect(undoButton(page)).toHaveCount(0)
  expect(await copies(id)).toBe(1)
  await expect.poll(async () => (await titles(page)).filter((t) => t === title).length).toBe(1)
})

for (const locale of ['es', 'en'] as const) {
  test(`3: refused as already there, the message is true and «Deshacer» is gone (${locale})`, async ({ page }) => {
    await signIn(page.request)
    const id = await createSet(page.request)
    await flatten(id)
    await addMustHave(page, id)
    await page.goto(`/sesiones/${id}`)
    if (locale === 'en') await language(page, 'en')
    const title = `Pedida ${FARO.slice(0, 4)}`
    await toPage(page, 'fases')
    if (locale === 'es') await removeSong(page, title)
    else {
      await openDetail(page, title, 'en')
      await button(page, `More actions for ${title}`).click()
      await button(page, 'Remove from this set').click()
    }
    await expect.poll(() => copies(id)).toBe(0)
    await undoButton(page).hover()
    await addMustHave(page, id)
    // The screen's undo arriving over the latest revision: the server refuses it as already back.
    const answers: unknown[] = []
    await page.route(`**/api/sets/${id}/entries/*`, async (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback()
      const { revision } = await read(page.request, id)
      const response = await route.fetch({ postData: { ...route.request().postDataJSON(), revision } })
      answers.push(await response.json())
      await route.fulfill({ response })
    })
    await undoButton(page).click()

    const said = locale === 'es'
      ? ['Ya era imprescindible', 'Esa canción ya está en la sesión como imprescindible.']
      : ['It was already a must-have', 'That song is already in the set as a must-have.']
    for (const line of said) await expect(page.getByText(line, { exact: true }).filter({ visible: true })).toBeVisible()
    expect(answers).toEqual([{ error: 'already_must_have' }])
    await shot(page, `undo-already-${locale}`)
    await expect(undoButton(page)).toHaveCount(0)
    expect(await copies(id)).toBe(1)
  })
}

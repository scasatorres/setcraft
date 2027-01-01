// Acceptance criteria of duplicating a set, on screen.
import type { Page, Route } from '@playwright/test'
import { count, expect, openSetMenu, setAction, setDots, signIn, sql, test } from './helpers'
import { createSet, openDetail, openSet, read, removeSong, titles, titlesOf, toPage } from './set-edit'
import { askExport } from './set-export'

const SHOTS = process.env.SHOTS_DIR ?? 'e2e/.screens'
const NAME = 'Viernes en casa'
const DONE = 'Copia creada. Estás en ella.'

let problems: string[] = []
test.beforeEach(async ({ page }) => {
  await sql('delete from sets')
  problems = []
  page.on('pageerror', (error) => problems.push(error.message))
  // A request broken on purpose is logged by the browser itself.
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) problems.push(m.text())
  })
  await page.route('https://open.spotify.com/**', (route) => route.fulfill({ status: 204 }))
})
test.afterEach(() => expect(problems).toEqual([]))

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true })
const dialog = (page: Page) => page.getByRole('dialog')
const toast = (page: Page) => page.locator('[data-toast]:not([inert])')
const isDuplicate = (url: URL) => url.pathname.endsWith('/duplicate')
const idIn = (page: Page) => /sesiones\/([^/]+)/.exec(page.url())?.[1]
const restoration = (page: Page) => page.evaluate(() => history.scrollRestoration)
const scrollY = (page: Page) => page.evaluate(() => window.scrollY)

async function duplicate(page: Page) {
  await setAction(page, 'Duplicar')
}

/** The screen is the copy: another address, its name, and the toast. */
async function inTheCopy(page: Page, original: string, name = `${NAME} (2)`) {
  await expect(heading(page, name)).toBeVisible()
  await expect(toast(page)).toContainText(DONE)
  const id = idIn(page)!
  expect(id).not.toBe(original)
  await expect(page).toHaveURL(new RegExp(`/sesiones/${id}$`))
  return id
}

/** Nothing scrolls sideways and no text of the notification or the menu is cut. */
const cut = (page: Page) =>
  page.evaluate(() => {
    const width = document.documentElement.clientWidth
    const parts = [...document.querySelectorAll<HTMLElement>('[data-toast]:not([inert]) *, dialog[open] *')]
    return [
      ...(document.documentElement.scrollWidth > width ? ['page scrolls sideways'] : []),
      ...parts
        .filter((el) => !el.closest('.sr-only') && el.textContent?.trim())
        .filter((el) => el.getBoundingClientRect().right > width + 1 || (getComputedStyle(el).display !== 'inline' && el.scrollWidth > el.clientWidth + 1))
        .map((el) => `${el.tagName} ${el.textContent!.trim().slice(0, 40)}`),
    ]
  })

async function shots(page: Page, state: string) {
  if (test.info().project.name !== 'desktop') return
  const size = page.viewportSize()!
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await page.evaluate(() => Promise.allSettled(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished)))
    expect(await cut(page), `${state} at ${width}`).toEqual([])
    await page.screenshot({ path: `${SHOTS}/duplicate-${state}-${width}.png` })
  }
  await page.setViewportSize(size)
}

test('1: «Duplicar» opens the copy, with the same songs, phases and duration, and says so', async ({ page }) => {
  const { id } = await openSet(page)
  await expect(heading(page, NAME)).toBeVisible()
  await removeSong(page, titlesOf(await read(page.request, id))[1]!)
  await expect.poll(async () => (await read(page.request, id)).duration).toBe(56)
  await page.reload()
  await expect(heading(page, NAME)).toBeVisible()
  const songs = await titles(page)
  expect(songs).toHaveLength(14)
  const cards = page.locator('[data-phase-card] [data-phase-head]')
  await expect(cards).toHaveCount(5)
  const phases = await cards.allInnerTexts()
  const main = () => page.locator('main, #app').first()
  await expect(main()).toContainText('56')

  await openSetMenu(page)
  const item = dialog(page).getByRole('button', { name: 'Duplicar', exact: true })
  await expect(item).toBeVisible()
  await expect(dialog(page).getByText('Crea una copia para editar aparte', { exact: true })).toBeVisible()
  await shots(page, 'menu')
  await item.click()

  const made = await inTheCopy(page, id)
  await expect(dialog(page)).toHaveCount(0)
  expect(await titles(page)).toEqual(songs)
  await expect(cards).toHaveCount(5)
  expect(await cards.allInnerTexts()).toEqual(phases)
  await expect(main()).toContainText('56')
  expect((await read(page.request, made)).duration).toBe(56)
  await shots(page, 'done')
  expect(await cut(page)).toEqual([])
})

test('2: removing a song from the copy leaves the original whole, and back and forward show each', async ({ page }) => {
  const { id, set } = await openSet(page)
  const songs = titlesOf(set)
  await expect(heading(page, NAME)).toBeVisible()
  await duplicate(page)
  const made = await inTheCopy(page, id)
  await removeSong(page, songs[0]!)
  await expect.poll(() => titles(page)).toEqual(songs.slice(1))

  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`/sesiones/${id}$`))
  await expect(heading(page, NAME)).toBeVisible()
  await expect.poll(() => titles(page)).toEqual(songs)
  await page.goForward()
  await expect(page).toHaveURL(new RegExp(`/sesiones/${made}$`))
  await expect(heading(page, `${NAME} (2)`)).toBeVisible()
  await expect.poll(() => titles(page)).toEqual(songs.slice(1))

  // Deleting the copy leaves the original.
  await setAction(page, 'Borrar sesión')
  await dialog(page).getByRole('button', { name: 'Borrar sesión', exact: true }).click()
  await expect(page).toHaveURL(/127\.0\.0\.1:4173\/$/)
  await expect(page.getByRole('link', { name: /Viernes en casa/ })).toHaveCount(1)
  await page.getByRole('link', { name: /Viernes en casa/ }).click()
  await expect.poll(() => titles(page)).toEqual(songs)
})

test('2: the copy of an exported set offers to export it, not to open or update a playlist', async ({ page }) => {
  await signIn(page.request)
  const id = await createSet(page.request)
  expect((await askExport(page.request, id)).status()).toBe(200)
  await page.goto(`/sesiones/${id}`)
  await expect(heading(page, NAME)).toBeVisible()
  await openSetMenu(page)
  await expect(dialog(page).getByRole('button', { name: 'Actualizar en Spotify' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)

  await duplicate(page)
  await inTheCopy(page, id)
  await expect(page.getByText(/Lista exportada|Esta sesión se exportó/)).toHaveCount(0)
  await expect(page.locator('a[data-set-action="open"]')).toHaveCount(0)
  await openSetMenu(page)
  await expect(dialog(page).getByRole('button', { name: 'Borrar sesión' })).toBeVisible()
  await expect(dialog(page).getByText(/Actualizar en Spotify|Abrir en Spotify/)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await setAction(page, 'Exportar a Spotify')
  await expect(dialog(page).getByRole('button', { name: 'Crear lista', exact: true })).toBeVisible()
  await expect(dialog(page).getByLabel('Nombre de la lista')).toHaveValue(`${NAME} (2)`)
})

test('1: in English, from the keyboard', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'languages', { get: () => ['en-GB'] }))
  await page.addInitScript(() => Object.defineProperty(navigator, 'language', { get: () => 'en-GB' }))
  const { id } = await openSet(page)
  await expect(heading(page, NAME)).toBeVisible()
  await setDots(page).press('Enter')
  const item = dialog(page).getByRole('button', { name: 'Duplicate', exact: true })
  await expect(dialog(page).getByText('Makes a copy to edit on its own', { exact: true })).toBeVisible()
  expect(await cut(page)).toEqual([])
  await item.focus()
  await page.keyboard.press('Enter')
  await expect(heading(page, `${NAME} (2)`)).toBeVisible()
  await expect(toast(page)).toContainText('Copy created. You are in it.')
  expect(idIn(page)).not.toBe(id)
  expect(await cut(page)).toEqual([])
  // The keyboard goes on from the new screen.
  await page.keyboard.press('Tab')
  expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true)
  test.info().annotations.push({ type: 'focus after Tab', description: await page.evaluate(() => document.activeElement!.outerHTML.slice(0, 160)) })
})

test('1: from an open song and from the analysis, the copy starts afresh and back returns', async ({ page }) => {
  const { id, set } = await openSet(page)
  const songs = titlesOf(set)
  await page.goto('/')
  await page.getByRole('link', { name: /Viernes en casa/ }).click()
  await expect(heading(page, NAME)).toBeVisible()
  await openDetail(page, songs[4]!)
  await toPage(page, 'analisis')
  const from = new URL(page.url()).pathname

  await duplicate(page)
  const made = await inTheCopy(page, id)
  await expect(page.getByRole('article', { name: /^Ficha de / })).toHaveCount(0)
  await expect.poll(() => titles(page)).toEqual(songs)
  if (test.info().project.name === 'mobile') {
    await expect(page.locator('[data-bar] [data-go="fases"]')).toHaveAttribute('aria-current', 'page')
  }

  await page.goBack()
  await expect.poll(() => new URL(page.url()).pathname).toBe(from)
  await expect.poll(() => idIn(page)).toBe(id)
  await expect(heading(page, NAME)).toBeVisible()
  await page.goForward()
  await expect.poll(() => idIn(page)).toBe(made)
  await expect(heading(page, `${NAME} (2)`)).toBeVisible()
})

test('navigation: the copy opens at the top, and the scroll handling passes from set to set and back', async ({ page }) => {
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 500 })
  const { id } = await openSet(page)
  // Enough sets for the list to scroll.
  for (let i = 0; i < 6; i++) await createSet(page.request, { name: `Otra ${i}` })
  await page.goto('/')
  await expect(page.getByRole('link', { name: /Viernes en casa/ })).toBeVisible()
  expect(await restoration(page)).toBe('auto')
  await page.getByRole('link', { name: /Viernes en casa/ }).click()
  await expect(heading(page, NAME)).toBeVisible()
  await expect.poll(() => restoration(page)).toBe('manual')
  await page.evaluate(() => window.scrollTo(0, 250))

  await duplicate(page)
  await inTheCopy(page, id)
  await expect.poll(() => scrollY(page)).toBe(0)
  expect(await restoration(page)).toBe('manual')
  await page.goBack()
  await expect(heading(page, NAME)).toBeVisible()
  expect(await restoration(page)).toBe('manual')
  await page.goBack()
  await expect(page.getByRole('link', { name: /Viernes en casa \(2\)/ })).toBeVisible()
  await expect.poll(() => restoration(page)).toBe('auto')
})

/** Holds the copy until released, counting what is sent. */
async function hold(page: Page) {
  const held: Route[] = []
  await page.route(isDuplicate, (route) => void held.push(route))
  return { held, release: () => held[0]!.continue() }
}

test('while it is being made it cannot be asked again', async ({ page }) => {
  const { id } = await openSet(page)
  await expect(heading(page, NAME)).toBeVisible()
  const { held, release } = await hold(page)
  await openSetMenu(page)
  await dialog(page).getByRole('button', { name: 'Duplicar', exact: true }).dblclick()
  await expect.poll(() => held.length).toBe(1)
  await openSetMenu(page)
  const item = dialog(page).getByRole('button', { name: /^Duplicar/ })
  await expect(item).toHaveAttribute('aria-disabled', 'true')
  await item.click({ force: true })
  await page.keyboard.press('Escape')
  await release()
  await inTheCopy(page, id)
  expect(held).toHaveLength(1)
  expect(await count('sets')).toBe(2)
})

for (const where of ['the list', 'another set'] as const) {
  test(`whoever went to ${where} meanwhile is not moved, and «Ver copia» leads to it`, async ({ page }) => {
    const { id } = await openSet(page)
    const other = await createSet(page.request, { name: 'La otra' })
    await page.goto('/')
    await page.getByRole('link', { name: /Viernes en casa/ }).click()
    await expect(heading(page, NAME)).toBeVisible()
    const { held, release } = await hold(page)
    await duplicate(page)
    await expect.poll(() => held.length).toBe(1)
    await page.goBack()
    await expect(page).toHaveURL(/127\.0\.0\.1:4173\/$/)
    if (where === 'another set') {
      await page.getByRole('link', { name: /La otra/ }).click()
      await expect(heading(page, 'La otra')).toBeVisible()
    }
    const at = page.url()
    await release()
    await expect(toast(page)).toContainText(`Copia de «${NAME}» creada`)
    expect(page.url()).toBe(at)
    if (where === 'another set') await expect.poll(() => idIn(page)).toBe(other)
    await toast(page).getByRole('link', { name: 'Ver copia' }).or(toast(page).getByRole('button', { name: 'Ver copia' })).click()
    await expect(heading(page, `${NAME} (2)`)).toBeVisible()
    expect([id, other]).not.toContain(idIn(page))
    await expect.poll(() => restoration(page)).toBe('manual')
    await page.goBack()
    await expect.poll(() => page.url()).toBe(at)
    await expect.poll(() => restoration(page)).toBe(where === 'another set' ? 'manual' : 'auto')
  })
}

const failures = [
  { what: 'the server fails', answer: (r: Route) => r.fulfill({ status: 500, json: { error: 'x' } }), title: 'No se ha podido duplicar', text: 'Comprueba tu conexión.' },
  { what: 'no answer arrives', answer: (r: Route) => r.abort(), title: 'No se ha confirmado la copia', text: 'Mira en «Mis sesiones» antes de repetirlo.' },
  { what: 'too many were made', answer: (r: Route) => r.fulfill({ status: 429, json: { error: 'too_many_copies' } }), title: 'Demasiadas copias seguidas', text: 'Puedes hacer 30 cada 10 minutos.' },
]
for (const failure of failures) {
  test(`when ${failure.what}, it says so and stays on the original`, async ({ page }) => {
    const { id } = await openSet(page)
    await expect(heading(page, NAME)).toBeVisible()
    await page.route(isDuplicate, failure.answer)
    await duplicate(page)
    await expect(toast(page)).toContainText(failure.title)
    await expect(toast(page)).toContainText(failure.text)
    await expect(page.getByRole('alert').filter({ hasText: failure.title })).toBeVisible()
    await expect(heading(page, NAME)).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`/sesiones/${id}$`))
    await expect(setDots(page)).toBeFocused()
    expect(await count('sets')).toBe(1)
    expect(await cut(page)).toEqual([])
    if (failure.what === 'the server fails') await shots(page, 'failed')
  })
}

test('when the set was deleted elsewhere, it says it is not there', async ({ page }) => {
  await openSet(page)
  await expect(heading(page, NAME)).toBeVisible()
  await sql('delete from sets')
  await duplicate(page)
  await expect(page.getByText('No encontramos esta sesión')).toBeVisible()
  await expect(page.getByText(DONE)).toHaveCount(0)
  expect(await count('sets')).toBe(0)
})

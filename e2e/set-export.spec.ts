// Acceptance criteria of slice 5 (export to Spotify), on screen.
import type { Page } from '@playwright/test'
import { expect, goTo, setAction, setDots, signIn, spotifyMode, sql, test } from './helpers'
import { createSet, entries, fromMenu, openButton, read } from './set-edit'
import { deleteInSpotify, tracker, uris } from './set-export'

let problems: string[] = []
test.beforeEach(async ({ page }) => {
  await sql('delete from sets')
  problems = []
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (m) => /Content Security Policy/i.test(m.text()) && problems.push(m.text()))
  // The links to Spotify are real addresses: nothing is ever asked of them.
  await page.route('https://open.spotify.com/**', (route) => route.fulfill({ status: 204 }))
})
test.afterEach(() => {
  expect(problems).toEqual([])
})

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const text = (page: Page, value: string) => page.getByText(value, { exact: true })
const dialog = (page: Page) => page.getByRole('dialog')
const inDialog = (page: Page, name: string) => dialog(page).getByRole('button', { name, exact: true })
const link = (page: Page) => page.locator('a[data-set-action="open"]')
const focused = (page: Page) => page.locator(':focus')

async function open(page: Page, id: string) {
  await page.goto(`/sesiones/${id}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
}

const overflow = (page: Page) =>
  page.evaluate(() => {
    const width = document.documentElement.clientWidth
    return {
      page: document.documentElement.scrollWidth - width,
      outside: [...document.querySelectorAll<HTMLElement>('main *, dialog[open], dialog[open] *')]
        .filter((el) => !el.closest('.sr-only') && el.getBoundingClientRect().right > width + 1)
        .map((el) => `${el.tagName} ${el.textContent?.slice(0, 30)}`),
    }
  })
const fits = async (page: Page) => expect(await overflow(page)).toEqual({ page: 0, outside: [] })

test('1, 2, 3, 6: create with a double click, confirm an update, and replace a deleted playlist', async ({ page }) => {
  const playlists = await tracker()
  await signIn(page.request)
  const id = await createSet(page.request)
  const expected = await uris(id)
  // Everything the browser receives, to look for tokens in it.
  const received: Promise<string>[] = []
  let posts = 0
  page.on('request', (r) => r.method() === 'POST' && r.url().endsWith('/export') && posts++)
  page.on('response', (r) => {
    if (r.url().includes('/api/')) {
      received.push(Promise.all([r.headersArray(), r.text().catch(() => '')]).then((all) => JSON.stringify(all)))
    }
  })
  await open(page, id)

  await setAction(page, 'Exportar a Spotify')
  await expect(dialog(page)).toContainText(`Se crea una lista privada con ${expected.length} canciones en este orden.`)
  await expect(dialog(page).getByLabel('Nombre de la lista')).toHaveValue('Viernes en casa')
  await fits(page)
  await inDialog(page, 'Crear lista').dblclick()

  await expect(text(page, 'Lista creada en Spotify')).toBeVisible()
  await expect(dialog(page)).toHaveCount(0)
  // The success is a notification; the focus returns to what opened the export.
  await expect(page.locator('[data-primary]:focus, [data-set-menu]:focus')).toHaveCount(1)
  let made = await playlists()
  expect(made).toHaveLength(1)
  expect(posts).toBe(1)
  expect(made[0]).toMatchObject({ name: 'Viernes en casa', public: false, uris: expected })
  const url = `https://open.spotify.com/playlist/${made[0]!.id}`
  await expect(link(page)).toHaveCount(1)
  await expect(link(page)).toHaveAttribute('href', url)
  await fits(page)

  // Updating asks first: cancelling, with the button or the keyboard, sends nothing.
  await setAction(page, 'Actualizar en Spotify')
  await expect(dialog(page).getByRole('heading', { name: '¿Actualizar la lista?' })).toBeVisible()
  await fits(page)
  await inDialog(page, 'Cancelar').click()
  await expect(dialog(page)).toHaveCount(0)
  await setDots(page).press('Enter')
  await dialog(page).getByRole('button', { name: 'Actualizar en Spotify' }).press('Enter')
  await expect(dialog(page).getByRole('heading', { name: '¿Actualizar la lista?' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(setDots(page)).toBeFocused()
  expect(posts).toBe(1)

  // A song removed with the screen open: the update says so and sends what is left.
  const gone = entries(await read(page.request, id))[0]!.title!
  await fromMenu(page, gone, button(page, 'Quitar de esta sesión'))
  await expect(openButton(page, gone)).toHaveCount(0)
  const left = await uris(id)
  expect(left).toHaveLength(expected.length - 1)

  await setAction(page, 'Actualizar en Spotify')
  await expect(dialog(page)).toContainText(`con ${left.length} canciones`)
  await inDialog(page, 'Actualizar la lista').click()
  await expect(text(page, 'Lista actualizada en Spotify')).toBeVisible()
  await expect(link(page)).toHaveAttribute('href', url)
  made = await playlists()
  expect(made).toHaveLength(1)
  expect(made[0]!.uris).toEqual(left)

  // Deleted in Spotify while the screen is open.
  await deleteInSpotify(made[0]!.id)
  await setAction(page, 'Actualizar en Spotify')
  await inDialog(page, 'Actualizar la lista').click()
  await expect(text(page, 'La lista ya no está en Spotify')).toBeVisible()
  await expect(link(page)).toHaveCount(0)
  await expect(focused(page)).toContainText('La lista ya no está en Spotify')
  expect(await playlists()).toHaveLength(1)
  await fits(page)

  await setAction(page, 'Exportar a Spotify')
  await inDialog(page, 'Crear lista').click()
  await expect(text(page, 'Lista creada en Spotify')).toBeVisible()
  made = await playlists()
  expect(made).toHaveLength(2)
  expect(made[1]!.uris).toEqual(left)
  await expect(link(page)).toHaveAttribute('href', `https://open.spotify.com/playlist/${made[1]!.id}`)

  const seen = (await Promise.all(received)).join()
  expect(seen).toContain('open.spotify.com/playlist/')
  const kept = JSON.stringify([
    await page.context().cookies(),
    await page.evaluate(() => [{ ...localStorage }, { ...sessionStorage }, document.documentElement.outerHTML]),
  ])
  expect(seen + kept).not.toMatch(/fake-(access|refresh)-token/)
})

// What follows does not depend on the width: one project is enough.
test.describe('failures and late answers', () => {
  test.skip(({ isMobile }) => isMobile, 'The viewport does not change these flows')

  test('4: a half export is explained, survives a reload and is completed without a duplicate', async ({ page }) => {
    const playlists = await tracker()
    await signIn(page.request)
    const id = await createSet(page.request)
    await open(page, id)
    await spotifyMode({ itemsStatus: 500 })

    await setAction(page, 'Exportar a Spotify')
    await inDialog(page, 'Crear lista').click()

    await expect(text(page, 'La exportación se quedó a medias')).toBeVisible()
    await expect(focused(page)).toContainText('La exportación se quedó a medias')
    await page.reload()
    await expect(text(page, 'La exportación se quedó a medias')).toBeVisible()
    await expect(text(page, 'Lista creada en Spotify')).toHaveCount(0)

    // A second failure says the same and still adds no playlist.
    await setAction(page, 'Reintentar exportación')
    await expect(focused(page)).toContainText('La exportación se quedó a medias')
    expect(await playlists()).toHaveLength(1)

    await spotifyMode()
    await setAction(page, 'Reintentar exportación')

    await expect(text(page, 'Lista actualizada en Spotify')).toBeVisible()
    await expect(text(page, 'La exportación se quedó a medias')).toHaveCount(0)
    const made = await playlists()
    expect(made).toHaveLength(1)
    expect(made[0]!.uris).toEqual(await uris(id))
    await expect(link(page)).toHaveAttribute('href', `https://open.spotify.com/playlist/${made[0]!.id}`)
  })

  test('5: an expired permission asks to sign in again and keeps the set', async ({ page }) => {
    const playlists = await tracker()
    await signIn(page.request)
    const id = await createSet(page.request)
    const before = await read(page.request, id)
    await open(page, id)
    await sql("update spotify_tokens set access_expires_at = now() - interval '1 hour'")
    await spotifyMode({ revoked: true })

    await setAction(page, 'Exportar a Spotify')
    await inDialog(page, 'Crear lista').click()

    await expect(page.getByText('Tu sesión sigue guardada', { exact: false })).toBeVisible()
    await expect(page.getByRole('heading', { level: 1, name: 'Viernes en casa' })).toBeVisible()
    expect(await playlists()).toHaveLength(0)

    await spotifyMode()
    const back = page.waitForResponse((r) => r.url().includes('/api/auth/callback'))
    await button(page, 'Entrar con Spotify').click()
    expect((await back).status()).toBe(303)
    // Back in the app, at the list of sets, which still has this one.
    await page.getByRole('link', { name: /Viernes en casa/ }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Viernes en casa' })).toBeVisible()
    expect(await read(page.request, id)).toEqual(before)
    await setAction(page, 'Exportar a Spotify')
    await inDialog(page, 'Crear lista').click()
    await expect(link(page)).toHaveCount(1)
    expect(await playlists()).toHaveLength(1)
  })

  test('the answer of one set does not show on another opened meanwhile', async ({ page }) => {
    await signIn(page.request)
    const first = await createSet(page.request, { name: 'Primera' })
    await createSet(page.request, { name: 'Segunda' })
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    await page.route(`**/api/sets/${first}/export`, async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      await held
      await route.continue()
    })
    await open(page, first)
    await setAction(page, 'Exportar a Spotify')
    await inDialog(page, 'Crear lista').click()
    const songs = entries(await read(page.request, first)).filter((e) => e.type === 'track').length
    await expect(page.getByText(`Exportando ${songs} canciones…`)).toBeVisible()
    await expect(page.locator('[data-set-action="export"]')).toHaveAttribute('aria-disabled', 'true')

    // Leaves through the links of the app, without reloading it.
    await goTo(page, 'Sesiones')
    await page.getByRole('link', { name: /Segunda/ }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Segunda' })).toBeVisible()
    const answered = page.waitForResponse((r) => r.url().endsWith(`${first}/export`))
    release()
    await answered

    await expect(page.locator('[data-set-action="export"]')).toHaveCount(1)
    await expect(text(page, 'Lista creada en Spotify')).toHaveCount(0)
    await expect(link(page)).toHaveCount(0)

    await goTo(page, 'Sesiones')
    await page.getByRole('link', { name: /Primera/ }).click()
    await expect(page.locator('[data-set-action="update"]')).toHaveCount(1)
    await expect(link(page)).toHaveCount(1)
  })
})

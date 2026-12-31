// Acceptance criteria of the name row of a set: one home for each action, in every export state.
import type { Page } from '@playwright/test'
import { expect, openSetMenu, setAction, setDots, signIn, spotifyMode, sql, test } from './helpers'
import { createSet, openDetail, openSet, titlesOf } from './set-edit'
import { askExport, deleteInSpotify, tracker } from './set-export'

const SHOTS = 'e2e/.screens'
const SIZES = [
  { width: 375, height: 667 },
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
]

let problems: string[] = []
test.beforeEach(async ({ page }) => {
  await sql('delete from sets')
  problems = []
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (m) => /Content Security Policy/i.test(m.text()) && problems.push(m.text()))
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => console.log(`Content Security Policy ${e.violatedDirective}`))
  })
  await page.route('https://open.spotify.com/**', (route) => route.fulfill({ status: 204 }))
})
test.afterEach(() => expect(problems).toEqual([]))

/** The tests that do not depend on the project's width run once. */
const once = () => test.skip(test.info().project.name !== 'desktop', 'sets its own sizes: once is enough')

const dialog = (page: Page) => page.getByRole('dialog')
const inDialog = (page: Page, name: string) => dialog(page).getByRole('button', { name, exact: true })
const primary = (page: Page) => page.locator('[data-primary]').filter({ visible: true })

async function open(page: Page, id: string) {
  await page.goto(`/sesiones/${id}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(setDots(page)).toBeVisible()
}

async function ready(page: Page) {
  await signIn(page.request)
  return createSet(page.request)
}

/** Waits for what ends: the spinner of an export on its way never does. */
const settled = (page: Page) =>
  page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished),
    ),
  )

/** How many visible controls offer each action, in the whole page with the menu open. */
async function inventory(page: Page) {
  await openSetMenu(page)
  await expect(inDialog(page, 'Borrar sesión')).toBeVisible()
  // The sheet and its items fade in: count them once they are there.
  await settled(page)
  const found = await page.evaluate(() => {
    const kinds: [string, RegExp][] = [
      ['export', /^(Exportar a Spotify|Crear otra lista)/],
      ['update', /^Actualizar (en Spotify|la lista)/],
      ['open', /^Abrir (lista )?en Spotify/],
      ['retry', /^Reintentar/],
      ['signIn', /^Entrar con Spotify/],
      ['check', /^Comprobar/],
      ['regenerate', /^Regenerar lo no fijado/],
      ['rename', /^Cambiar nombre/],
      ['delete', /^Borrar sesión/],
    ]
    const count = Object.fromEntries(kinds.map(([k]) => [k, 0])) as Record<string, number>
    for (const el of document.querySelectorAll<HTMLElement>('button, a')) {
      if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue
      const text = el.innerText.trim()
      const kind = kinds.find(([, re]) => re.test(text))
      if (kind) count[kind[0]!]!++
    }
    return count
  })
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  return found
}
const none = { export: 0, update: 0, open: 0, retry: 0, signIn: 0, check: 0, regenerate: 1, rename: 1, delete: 1 }

async function exportFromScreen(page: Page, name?: string) {
  await setAction(page, 'Exportar a Spotify')
  if (name) await dialog(page).getByLabel('Nombre de la lista').fill(name)
  await inDialog(page, 'Crear lista').click()
}

/** The row has at most one primary action, and always the three dots. */
async function row(page: Page, wide: string | null) {
  await expect(setDots(page)).toHaveCount(1)
  const isWide = page.viewportSize()!.width >= 1024
  // On a narrow screen the mockup leaves only the three dots: the main action leads the menu.
  await expect(primary(page)).toHaveCount(isWide && wide ? 1 : 0)
  if (isWide && wide) await expect(primary(page)).toContainText(wide)
}

test('one home for each action: never exported, exported, changed, half exported and deleted', async ({ page }) => {
  const playlists = await tracker()
  const id = await ready(page)
  await open(page, id)
  await row(page, 'Exportar a Spotify')
  expect(await inventory(page)).toEqual({ ...none, export: 1 })

  expect((await askExport(page.request, id)).status()).toBe(200)
  await open(page, id)
  await row(page, 'Abrir')
  expect(await inventory(page)).toEqual({ ...none, open: 1, update: 1 })

  await spotifyMode({ itemsStatus: 500 })
  expect((await askExport(page.request, id, { confirmUpdate: true })).status()).toBe(502)
  await spotifyMode()
  await open(page, id)
  await row(page, 'Reintentar exportación')
  expect(await inventory(page)).toEqual({ ...none, open: 1, retry: 1 })

  await deleteInSpotify((await playlists())[0]!.id)
  await setAction(page, 'Reintentar exportación')
  await expect(page.getByText('La lista ya no está en Spotify', { exact: true })).toBeVisible()
  await row(page, 'Exportar a Spotify')
  expect(await inventory(page)).toEqual({ ...none, export: 1 })
})

for (const [label, mode, title] of [
  ['the playlist may have been created', { createStatus: 500 }, 'No sabemos si la lista se ha creado'],
  ['Spotify rejects it', { createStatus: 400 }, 'No se ha podido exportar'],
  ['Spotify asks to wait', { limited: { times: 20, retryAfter: 120 } }, 'Spotify pide esperar'],
  ['the quota is spent', { limited: { times: 20, retryAfter: 7200, quota: true } }, 'Cupo de Spotify agotado'],
] as const) {
  test(`one home when ${label}, and trying again keeps the name chosen`, async ({ page }) => {
    const playlists = await tracker()
    const id = await ready(page)
    await open(page, id)
    await spotifyMode(mode)
    await exportFromScreen(page, 'Nombre elegido')
    await expect(page.getByText(title, { exact: true })).toBeVisible()
    expect(await playlists()).toHaveLength(0)

    const found = await inventory(page)
    expect({ ...found, export: 0, retry: 0 }).toEqual(none)
    expect(found.export! + found.retry!, JSON.stringify(found)).toBe(1)

    await spotifyMode()
    if (found.retry) await setAction(page, 'Reintentar exportación')
    else await exportFromScreen(page, 'Nombre elegido')
    await expect(page.getByText('Lista creada en Spotify', { exact: true })).toBeVisible()
    const made = await playlists()
    expect(made.map((p) => p.name)).toEqual(['Nombre elegido'])
  })
}

test('a failed update can be tried again, from one place', async ({ page }) => {
  const playlists = await tracker()
  const id = await ready(page)
  expect((await askExport(page.request, id)).status()).toBe(200)
  await open(page, id)
  await spotifyMode({ limited: { times: 20, retryAfter: 60 } })
  await setAction(page, 'Actualizar en Spotify')
  await inDialog(page, 'Actualizar la lista').click()
  await expect(page.getByText('Spotify pide esperar', { exact: true })).toBeVisible()
  const found = await inventory(page)
  expect({ ...found, update: 0, retry: 0 }).toEqual({ ...none, open: 1 })
  expect(found.update! + found.retry!, JSON.stringify(found)).toBe(1)

  await spotifyMode()
  if (found.retry) await setAction(page, 'Reintentar exportación')
  else {
    await setAction(page, 'Actualizar en Spotify')
    await inDialog(page, 'Actualizar la lista').click()
  }
  await expect(page.getByText('Lista actualizada en Spotify', { exact: true })).toBeVisible()
  expect(await playlists()).toHaveLength(1)
})

test('one home when the permission is missing: sign in again', async ({ page }) => {
  await spotifyMode({ scope: 'playlist-modify-private' })
  const id = await ready(page)
  await open(page, id)
  await exportFromScreen(page)
  await expect(page.getByText('Entra otra vez en Spotify', { exact: true })).toBeVisible()
  const found = await inventory(page)
  expect({ ...found, export: 0 }).toEqual({ ...none, signIn: 1 })
  expect(found.export).toBeLessThanOrEqual(1)
  await spotifyMode()
  const back = page.waitForResponse((r) => r.url().includes('/api/auth/callback'))
  await page.getByRole('button', { name: 'Entrar con Spotify', exact: true }).click()
  expect((await back).status()).toBe(303)
})

test('one home while another export runs, and it can be checked', async ({ page }) => {
  const id = await ready(page)
  await sql(`insert into exports (set_id, claimed_at) values ('${id}', now())`)
  await open(page, id)
  await expect(page.getByText('Hay una exportación en marcha', { exact: true })).toBeVisible()
  const found = await inventory(page)
  expect({ ...found, export: 0 }).toEqual({ ...none, check: 1 })
  expect(found.export).toBeLessThanOrEqual(1)

  await sql('delete from exports')
  await page.getByRole('button', { name: 'Comprobar', exact: true }).click()
  await expect(page.getByText('Hay una exportación en marcha', { exact: true })).toHaveCount(0)
  expect(await inventory(page)).toEqual({ ...none, export: 1 })
})

test('with nothing to export or regenerate, the reason is said and nothing opens', async ({ page }) => {
  const id = await ready(page)
  await sql(`update set_tracks set pinned = true where set_id = '${id}'`)
  await open(page, id)
  await openSetMenu(page)
  const regenerate = dialog(page).getByRole('button', { name: /^Regenerar lo no fijado/ })
  await expect(regenerate).toHaveAttribute('aria-disabled', 'true')
  await expect(dialog(page)).toContainText('Todo está fijado')
  await regenerate.press('Enter')
  await expect(page.getByRole('heading', { name: '¿Regenerar lo no fijado?' })).toHaveCount(0)

  await sql(`update set_tracks set removed = true where set_id = '${id}'`)
  await open(page, id)
  await openSetMenu(page)
  await expect(page.getByText(/No queda ninguna canción que exportar/).filter({ visible: true }).first()).toBeVisible()
  if (page.viewportSize()!.width >= 1024) await page.keyboard.press('Escape')
  const exporting = page.getByRole('button', { name: /^Exportar a Spotify/ }).filter({ visible: true })
  await expect(exporting).toHaveAttribute('aria-disabled', 'true')
  await exporting.press('Enter')
  await expect(page.getByLabel('Nombre de la lista').filter({ visible: true })).toHaveCount(0)
})

test('keyboard: the menu and every dialog give the focus back to what opened them', async ({ page }) => {
  const id = await ready(page)
  await open(page, id)
  const ring = () =>
    page.evaluate(() => {
      const s = getComputedStyle(document.activeElement!)
      return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2 ? 'ring' : `${s.outlineStyle} ${s.boxShadow}`
    })
  // Reach the dots with the keyboard, from the top of the page.
  for (let i = 0; i < 15 && !(await setDots(page).evaluate((e) => e === document.activeElement)); i++) {
    await page.keyboard.press('Tab')
  }
  await expect(setDots(page)).toBeFocused()
  expect(await ring()).toBe('ring')

  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(setDots(page)).toBeFocused()
  await page.keyboard.press('Space')
  await inDialog(page, 'Cerrar').press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(setDots(page)).toBeFocused()

  const items = ['Cambiar nombre', 'Regenerar lo no fijado', 'Borrar sesión']
  if (page.viewportSize()!.width < 1024) items.unshift('Exportar a Spotify')
  for (const item of items) {
    for (const way of ['Escape', 'Cancelar']) {
      await setDots(page).press('Enter')
      const choice = dialog(page).getByRole('button', { name: item, exact: true })
      for (let i = 0; i < 10 && !(await choice.evaluate((e) => e === document.activeElement)); i++) {
        await page.keyboard.press('Tab')
      }
      await expect(choice).toBeFocused()
      expect(await ring(), item).toBe('ring')
      await page.keyboard.press('Enter')
      await expect(inDialog(page, 'Cancelar')).toBeVisible()
      await expect(dialog(page)).toHaveCount(1)
      if (way === 'Escape') await page.keyboard.press('Escape')
      else await inDialog(page, 'Cancelar').press('Enter')
      await expect(dialog(page)).toHaveCount(0)
      await expect(setDots(page), `${item} ${way}`).toBeFocused()
    }
  }
  if (page.viewportSize()!.width >= 1024) {
    await primary(page).press('Enter')
    await expect(dialog(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toHaveCount(0)
    await expect(primary(page)).toBeFocused()
  }

  // Confirmed actions that stay on the screen give it back too.
  await setAction(page, 'Cambiar nombre')
  await dialog(page).getByRole('textbox').fill('Otro nombre')
  await dialog(page).getByRole('textbox').press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'Otro nombre' })).toBeVisible()
  await expect(setDots(page)).toBeFocused()
  await setAction(page, 'Regenerar lo no fijado')
  await inDialog(page, 'Regenerar').press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(setDots(page)).toBeFocused()
  await setAction(page, 'Borrar sesión')
  await inDialog(page, 'Borrar sesión').press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'Sesiones' })).toBeVisible()
})

/** What spills sideways, and what is smaller than a finger, in the name row and in what is open. */
const layout = (page: Page) =>
  page.evaluate(() => {
    const width = document.documentElement.clientWidth
    const seen = (el: Element) => el.checkVisibility({ visibilityProperty: true })
    const heading = document.querySelector('h1')!
    const dots = document.querySelector('[aria-label="Más acciones de la sesión"]')!
    const open = document.querySelector('dialog[open]')
    const row = [dots, ...document.querySelectorAll('[data-primary]')].filter(seen)
    const controls = open ? [...open.querySelectorAll('button, a')].filter(seen) : row
    const a = heading.getBoundingClientRect()
    return {
      overflow: document.documentElement.scrollWidth - width,
      outside: [...document.querySelectorAll('main *, dialog[open], dialog[open] *')]
        .filter((el) => seen(el) && !el.closest('.sr-only') && el.getBoundingClientRect().right > width + 1)
        .map((el) => `${el.tagName} ${el.textContent?.slice(0, 30)}`),
      small: controls
        .map((el) => ({ el, b: el.getBoundingClientRect() }))
        .filter(({ b }) => b.width < 43.5 || b.height < 43.5)
        .map(({ el, b }) => `${el.textContent?.trim().slice(0, 30)} ${b.width}x${b.height}`),
      overName: row.filter((el) => {
        const b = el.getBoundingClientRect()
        return b.left < a.right - 1 && b.right > a.left + 1 && b.top < a.bottom - 1 && b.bottom > a.top + 1
      }).length,
    }
  })
const clean = { overflow: 0, outside: [], small: [], overName: 0 }

for (const scheme of ['light', 'dark'] as const) {
  test(`${scheme}: the row and the menu fit at every size, with 44px targets`, async ({ page }) => {
    once()
    const id = await ready(page)
    await page.emulateMedia({ colorScheme: scheme })
    const long = await createSet(page.request, { name: 'Unnombresinespaciosquenocabeenningunapantalla1234567890'.slice(0, 60) })
    expect((await askExport(page.request, long)).status()).toBe(200)
    for (const [state, set] of [['never', id], ['exported', long]] as const) {
      for (const size of SIZES) {
        await page.setViewportSize(size)
        await open(page, set)
        await expect(page.locator('html')).toHaveCSS('color-scheme', new RegExp(scheme))
        expect(await layout(page), `${state} ${size.width}`).toEqual(clean)
        const shot = size.width === 375 || size.width === 1280
        const name = `${SHOTS}/actions-${state}-${scheme}-${size.width}`
        if (shot) await page.screenshot({ path: `${name}.png`, animations: 'disabled' })
        await openSetMenu(page)
        await expect(inDialog(page, 'Borrar sesión')).toBeVisible()
        await settled(page)
        expect(await layout(page), `${state} menu ${size.width}`).toEqual(clean)
        if (shot) await page.screenshot({ path: `${name}-menu.png`, animations: 'disabled' })
        await page.keyboard.press('Escape')
      }
    }
  })
}

test('with reduced motion nothing of the menu moves', async ({ page }) => {
  const id = await ready(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await open(page, id)
  await openSetMenu(page)
  await expect(inDialog(page, 'Borrar sesión')).toBeVisible()
  const moving = await page.evaluate(() =>
    document
      .getAnimations()
      .map((a) => Number(a.effect?.getComputedTiming().duration))
      .filter((ms) => ms > 1),
  )
  expect(moving).toEqual([])
})

test.describe('in English', () => {
  test.use({ locale: 'en-GB' })
  test('the row and the menu are translated and fit a small phone', async ({ page }) => {
    once()
    const id = await ready(page)
    expect((await askExport(page.request, id)).status()).toBe(200)
    await page.setViewportSize(SIZES[0]!)
    await open(page, id)
    await openSetMenu(page)
    await expect(dialog(page).getByRole('link', { name: 'Open playlist in Spotify' })).toBeVisible()
    for (const name of [/^Update in Spotify/, /^Rename/, /^Regenerate/, /^Delete/]) {
      await expect(dialog(page).getByRole('button', { name })).toBeVisible()
    }
    await expect(dialog(page)).not.toContainText(/set\.|Actualizar|Borrar/)
    expect(await dialog(page).evaluate((d) => d.scrollWidth - d.clientWidth)).toBe(0)
  })
})

/** The focus is on the trigger of what was confirmed: the main action or the three dots. */
const onTrigger = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement
    if (el.matches('[data-primary], [data-set-menu]')) return 'trigger'
    const box = el.getBoundingClientRect()
    return `${el.tagName} ${[...el.attributes].map((a) => a.name).join(' ')} ${box.width}x${box.height} "${el.textContent?.trim()}"`
  })

for (const action of ['export', 'update'] as const) {
  test(`keyboard: after a confirmed ${action} succeeds, the focus returns to the trigger`, async ({ page }) => {
    const id = await ready(page)
    if (action === 'update') expect((await askExport(page.request, id)).status()).toBe(200)
    await open(page, id)
    const isWide = page.viewportSize()!.width >= 1024
    if (action === 'export' && isWide) await primary(page).press('Enter')
    else {
      await setDots(page).press('Enter')
      await dialog(page)
        .getByRole('button', { name: action === 'export' ? 'Exportar a Spotify' : 'Actualizar en Spotify' })
        .press('Enter')
    }
    await inDialog(page, action === 'export' ? 'Crear lista' : 'Actualizar la lista').press('Enter')
    const done = action === 'export' ? 'Lista creada en Spotify' : 'Lista actualizada en Spotify'
    await expect(page.getByText(done, { exact: true })).toBeVisible()
    await expect(dialog(page)).toHaveCount(0)
    await expect.poll(() => onTrigger(page)).toBe('trigger')
  })
}

test('while an export is on its way there is one home for it, and nothing is sent twice', async ({ page }) => {
  const playlists = await tracker()
  const id = await ready(page)
  let posts = 0
  let release = () => {}
  const held = new Promise<void>((done) => (release = done))
  await page.route('**/api/sets/*/export', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    posts++
    await held
    await route.continue()
  })
  await open(page, id)
  await exportFromScreen(page)
  await expect(page.getByText(/^Exportando \d+ canciones…$/)).toBeVisible()

  const found = await inventory(page)
  expect(found).toEqual({ ...none, export: 1 })
  const isWide = page.viewportSize()!.width >= 1024
  if (!isWide) await openSetMenu(page)
  const exporting = page.locator('[data-set-action="export"]')
  await expect(exporting).toHaveAttribute('aria-disabled', 'true')
  await exporting.press('Enter')
  await expect(page.getByLabel('Nombre de la lista').filter({ visible: true })).toHaveCount(0)
  if (!isWide) await page.keyboard.press('Escape')

  release()
  await expect(page.getByText('Lista creada en Spotify', { exact: true })).toBeVisible()
  expect(posts).toBe(1)
  expect(await playlists()).toHaveLength(1)
})

test('«Abrir lista en Spotify» leads to the playlist, from the row or the menu', async ({ page }) => {
  const playlists = await tracker()
  const id = await ready(page)
  expect((await askExport(page.request, id)).status()).toBe(200)
  const url = `https://open.spotify.com/playlist/${(await playlists())[0]!.id}`
  await open(page, id)
  if (page.viewportSize()!.width < 1024) await openSetMenu(page)
  const link = page.getByRole('link', { name: 'Abrir lista en Spotify' })
  await expect(link).toHaveAttribute('href', url)
  const asked = page.waitForRequest(url)
  await link.press('Enter')
  await asked
  await expect(dialog(page)).toHaveCount(0)
})

test('crossing the breakpoint keeps one home for each action and does not lose the focus', async ({ page }) => {
  once()
  const id = await ready(page)
  await page.setViewportSize(SIZES[2]!)
  await open(page, id)
  await primary(page).focus()
  await page.setViewportSize(SIZES[0]!)
  await expect(primary(page)).toHaveCount(0)
  await expect(setDots(page)).toBeFocused()
  expect(await inventory(page)).toEqual({ ...none, export: 1 })

  // With the sheet open, widened: the main action goes back to the row, and only there.
  await openSetMenu(page)
  await page.setViewportSize(SIZES[2]!)
  await expect(primary(page)).toHaveCount(1)
  await expect(dialog(page).locator('[data-set-action="export"]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(setDots(page)).toBeFocused()
})

test('a half export with a long name fits, in the row and in the menu', async ({ page }) => {
  once()
  await signIn(page.request)
  const id = await createSet(page.request, { name: 'N'.repeat(60) })
  await spotifyMode({ itemsStatus: 500 })
  expect((await askExport(page.request, id)).status()).toBe(502)
  await spotifyMode()
  for (const size of SIZES) {
    await page.setViewportSize(size)
    await open(page, id)
    expect(await layout(page), `${size.width}`).toEqual(clean)
    await openSetMenu(page)
    await expect(inDialog(page, 'Borrar sesión')).toBeVisible()
    await settled(page)
    expect(await layout(page), `menu ${size.width}`).toEqual(clean)
    await page.keyboard.press('Escape')
  }
})

// Instead of the old check that an open detail did not cover «Borrar sesión» at the foot.
test('with a detail open, the actions of the name row and the attribution stay uncovered', async ({ page }) => {
  once()
  for (const size of SIZES) {
    await page.setViewportSize(size)
    await sql('delete from sets')
    const { set } = await openSet(page)
    await openDetail(page, titlesOf(set)[1]!)
    const onTop = (el: Element) => {
      const at = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2))
    }
    // Narrow screens put the detail under its row, and the name row scrolls with the page.
    await page.evaluate(() => window.scrollTo(0, 0))
    expect(await setDots(page).evaluate(onTop), `dots ${size.width}`).toBe(true)
    if (size.width >= 1024) expect(await primary(page).evaluate(onTop), `primary ${size.width}`).toBe(true)
    // The attribution: at the foot of the column, which narrow screens put above the phases.
    const credit = page.getByText('Títulos y artistas de Spotify, a través de ReccoBeats.').filter({ visible: true }).first()
    await credit.scrollIntoViewIfNeeded()
    expect(await credit.evaluate(onTop), `credit ${size.width}`).toBe(true)
  }
})

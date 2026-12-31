// Acceptance criteria of slice 4b, in the browser on mobile and desktop.
import type { Page } from '@playwright/test'
import { expect, live, sql, test, openSetMenu, setAction, setDots } from './helpers'
import { alternatives, catalogDown, generations, loseCatalog, pool, regenerate } from './set-alternatives'
import {
  createSet, edit, entries, makeGap, marks, detailOf, inRows, openDetail, moveHandle, openCard, openSet, pinButton, read, removeSong,
  titles, titlesOf, warned, type SetDetail,
} from './set-edit'

/** Each test collects CSP violations and page errors, and ends with none. */
let problems: string[] = []
test.beforeEach(async ({ page }) => {
  await sql('delete from sets')
  await catalogDown(false)
  problems = []
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (m) => /Content Security Policy/i.test(m.text()) && problems.push(m.text()))
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => console.log(`Content Security Policy ${e.violatedDirective}`))
  })
})
test.afterEach(async () => {
  await catalogDown(false)
  expect(problems).toEqual([])
})

const PLACE = 7
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const dialog = (page: Page) => page.getByRole('dialog')
const uses = (page: Page) => dialog(page).getByRole('button', { name: /^Usar / })
const moreThree = (page: Page) => dialog(page).getByRole('button', { name: 'Ver otras tres', exact: true })
const regenerateOpen = (page: Page) => setAction(page, 'Regenerar lo no fijado')
const confirm = (page: Page) => dialog(page).getByRole('button', { name: 'Regenerar', exact: true })
const shows = async (page: Page, set: SetDetail) => expect.poll(() => titles(page)).toEqual(titlesOf(set))
const focusKept = (page: Page) =>
  expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toMatch(/^(BODY|HTML)$/)

async function open(page: Page, prepare: (id: string) => Promise<unknown> = async () => {}) {
  const { id, set } = await openSet(page, prepare)
  await shows(page, set)
  return { id, set, t: titlesOf(set) }
}

/** Asks for the alternatives of a song, from its detail. */
async function ask(page: Page, title: string) {
  await (await openDetail(page, title)).getByRole('button', { name: 'Alternativas', exact: true }).click()
}

async function noOverflow(page: Page) {
  const over = await page.evaluate(() => {
    const width = document.documentElement.clientWidth
    const all = [...document.querySelectorAll<HTMLElement>('main *, dialog[open] *')]
    return {
      page: document.documentElement.scrollWidth - width,
      outside: all
        // The neighbours of the deck of a phone peek from outside, clipped by it.
        .filter((el) => !el.closest('.sr-only, [data-deck-side]') && el.getBoundingClientRect().right > width + 1)
        .map((el) => el.tagName)
        .slice(0, 5),
      clipped: all
        // The name and the summary of the set keep one line on narrow screens, as in the mockup.
        .filter((el) => !el.matches('[data-name-row] h1, [data-name-row] p'))
        .filter((el) => getComputedStyle(el).textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth)
        .map((el) => el.textContent?.slice(0, 30)),
    }
  })
  expect(over).toEqual({ page: 0, outside: [], clipped: [] })
}

/** Holds the answers to the matching POSTs until released, and counts them. */
async function hold(page: Page, url: string) {
  let release!: () => void
  const held = new Promise<void>((done) => (release = done))
  const sent: string[] = []
  await page.route(url, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    sent.push(route.request().url())
    await held
    await route.fallback()
  })
  return { sent, release }
}

test('2: three candidates at a time, and using one places it and recalculates, by keyboard', async ({ page }) => {
  let chosen: { trackId: string; title: string }[] = []
  const { id, set, t } = await open(page, async (id) => {
    chosen = await pool(id, PLACE, 4)
    // All of them clash with the 8A around.
    await sql(`update tracks set key = 1, mode = 1 where spotify_id in (${chosen.map((c) => `'${c.trackId}'`).join()})`)
  })
  await expect.poll(() => marks(page)).toEqual(Array(15).fill(''))
  await ask(page, t[PLACE]!)
  await expect(dialog(page).getByRole('heading', { name: `Alternativas a «${t[PLACE]}»` })).toBeVisible()
  await expect(uses(page)).toHaveCount(3)
  await noOverflow(page)
  const names = () => uses(page).evaluateAll((all) => all.map((b) => b.getAttribute('aria-label')!))
  const first = await names()
  await moreThree(page).focus()
  await page.keyboard.press('Enter')
  const last = chosen.filter((c) => !first.some((n) => n.startsWith(`Usar ${c.title},`)))
  expect(last).toHaveLength(1)
  await expect(dialog(page).getByRole('button', { name: new RegExp(`^Usar ${last[0]!.title},`) })).toBeVisible()
  await expect(dialog(page).getByText('No hay más candidatas.')).toBeVisible()
  await expect(moreThree(page)).toBeDisabled()
  await focusKept(page)
  expect(await dialog(page).evaluate((d) => d.contains(document.activeElement)), 'focus stays in the dialog').toBe(true)
  await noOverflow(page)

  const use = dialog(page).getByRole('button', { name: new RegExp(`^Usar ${last[0]!.title},`) })
  await use.focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  const expected = t.map((title, i) => (i === PLACE ? last[0]!.title : title))
  await expect.poll(() => titles(page)).toEqual(expected)
  await expect.poll(() => marks(page)).toEqual(Array.from({ length: 15 }, (_, i) => (i === PLACE || i === PLACE + 1 ? '!' : '')))
  // An open detail takes the place of the panel on wide screens: the tab is there, out of sight.
  await expect(page.getByRole('tab', { name: 'Revisar: 2 cosas por revisar', exact: true, includeHidden: true })).toHaveCount(1)
  await expect(page.locator('[aria-live]').filter({ hasText: `Cambiada por «${last[0]!.title}».` })).toHaveCount(1)
  await focusKept(page)
  const now = await read(page.request, id)
  expect(entries(now)[PLACE]!.id).toBe(entries(set)[PLACE]!.id)
  expect(warned(now)).toEqual([PLACE, PLACE + 1])
  await page.reload()
  await shows(page, now)
})

test('2: an empty slot offers candidates and is filled with one', async ({ page }) => {
  const { id } = await open(page, (id) => makeGap(id, PLACE))
  await expect.poll(() => marks(page)).toEqual(Array.from({ length: 15 }, (_, i) => (i === PLACE ? '?' : '')))
  await openCard(page.locator('[data-phase-card]').filter({ hasText: 'Hueco de unos' }))
  await button(page, 'Ver candidatas cercanas').click()
  await expect(dialog(page).getByRole('heading', { name: 'Candidatas para el hueco' })).toBeVisible()
  await expect(uses(page)).toHaveCount(3)
  await noOverflow(page)
  const title = (await uses(page).first().getAttribute('aria-label'))!.replace(/^Usar /, '').replace(/, de .*$/, '')
  await uses(page).first().click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(button(page, 'Ver candidatas cercanas')).toHaveCount(0)
  await expect(moveHandle(page, title)).toBeVisible()
  await expect.poll(async () => (await titles(page))[PLACE]).toBe(title)
  await expect.poll(async () => (await marks(page))[PLACE]).not.toBe('?')
  await focusKept(page)
  await shows(page, await read(page.request, id))
})

test('2: no candidates says so; Escape closes and the focus goes back', async ({ page }) => {
  const { id, set, t } = await open(page, (id) => pool(id, PLACE, 0))
  const opener = detailOf(page, t[PLACE]!).getByRole('button', { name: 'Alternativas', exact: true })
  await ask(page, t[PLACE]!)
  await expect(dialog(page).getByText('No hay candidatas para este sitio entre los artistas de la sesión.')).toBeVisible()
  await expect(uses(page)).toHaveCount(0)
  await expect(moreThree(page)).toHaveCount(0)
  await noOverflow(page)
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(opener).toBeFocused()
  expect(await read(page.request, id)).toEqual(set)
})

test('2: a late answer for one song is not shown for another, nor after closing', async ({ page }) => {
  const { id, set, t } = await open(page)
  const first = entries(set)[1]!.id
  let release!: () => void
  const held = new Promise<void>((done) => (release = done))
  let answered = false
  await page.route(`**/api/sets/${id}/entries/${first}/alternatives`, async (route) => {
    const response = await route.fetch()
    await held
    await route.fulfill({ response })
    answered = true
  })
  await ask(page, t[1]!)
  await expect(dialog(page).getByText('Buscando candidatas…')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await ask(page, t[PLACE]!)
  await expect(dialog(page).getByRole('heading', { name: `Alternativas a «${t[PLACE]}»` })).toBeVisible()
  await expect(uses(page)).toHaveCount(3)
  const names = () => uses(page).evaluateAll((all) => all.map((b) => b.getAttribute('aria-label')!))
  const mine = await names()
  const late = page.waitForResponse((r) => r.url().includes(`/entries/${first}/alternatives`))
  release()
  await late
  await expect.poll(() => answered).toBe(true)
  await expect(dialog(page).getByRole('heading', { name: `Alternativas a «${t[PLACE]}»` })).toBeVisible()
  expect(await names()).toEqual(mine)
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
})

test('4: a catalog that does not answer is explained, changes nothing, and can be retried', async ({ page }) => {
  const { id, set, t } = await open(page)
  await loseCatalog()
  await ask(page, t[PLACE]!)
  await expect(dialog(page).getByText('El catálogo no responde', { exact: true })).toBeVisible()
  await expect(dialog(page).getByText('Tu sesión no ha cambiado.', { exact: false })).toBeVisible()
  await expect(uses(page)).toHaveCount(0)
  await noOverflow(page)
  expect(await read(page.request, id)).toEqual(set)
  await catalogDown(false)
  await dialog(page).getByRole('button', { name: 'Volver a intentar' }).click()
  await expect(uses(page)).toHaveCount(3)
  await expect(dialog(page).getByText('El catálogo no responde', { exact: true })).toHaveCount(0)
  await focusKept(page)
  await page.keyboard.press('Escape')

  await loseCatalog()
  await regenerateOpen(page)
  await confirm(page).click()
  await expect(page.getByText('El catálogo no responde', { exact: true })).toBeVisible()
  await expect(page.getByText('Tu sesión no ha cambiado.', { exact: false })).toBeVisible()
  await shows(page, set)
  await noOverflow(page)
  await focusKept(page)
  expect(await read(page.request, id)).toEqual(set)
  expect(await generations()).toBe(1)

  await catalogDown(false)
  await regenerateOpen(page)
  await confirm(page).click()
  await expect.poll(async () => (await read(page.request, id)).revision).toBe(set.revision + 1)
  await expect(page.getByText('El catálogo no responde', { exact: true })).toHaveCount(0)
  await shows(page, await read(page.request, id))
})

test('4: a lost connection or a broken server is explained and nothing stays locked', async ({ page }) => {
  const { id, set, t } = await open(page)
  let mode: 'cut' | 'error' | 'go' = 'cut'
  await page.route(`**/api/sets/${id}/**`, (route) => {
    if (route.request().method() === 'GET' || mode === 'go') return route.fallback()
    return mode === 'cut' ? route.abort('connectionfailed') : route.fulfill({ status: 500, body: '' })
  })
  for (const failure of ['cut', 'error'] as const) {
    mode = failure
    await ask(page, t[PLACE]!)
    await expect(dialog(page).getByText('No se han podido pedir las alternativas'), failure).toBeVisible()
    await expect(dialog(page).getByText('Tu sesión no ha cambiado.', { exact: false }), failure).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toHaveCount(0)
    await regenerateOpen(page)
    await confirm(page).click()
    await expect(live(page, page.getByText('No se ha confirmado el cambio', { exact: true })), failure).toBeVisible()
    await expect(page.getByText('Buscando canciones nuevas…'), failure).toHaveCount(0)
    await shows(page, set)
    await focusKept(page)
  }
  // Using one fails too: the song stays.
  mode = 'go'
  await ask(page, t[PLACE]!)
  await expect(uses(page)).toHaveCount(3)
  mode = 'cut'
  await uses(page).first().click()
  await expect(live(page, page.getByText('No se ha confirmado el cambio', { exact: true }))).toBeVisible()
  await shows(page, set)
  expect(await read(page.request, id)).toEqual(set)
  mode = 'go'
  await expect(dialog(page)).toHaveCount(0)
  await ask(page, t[PLACE]!)
  await expect(uses(page)).toHaveCount(3)
  await uses(page).first().click()
  await expect.poll(async () => (await read(page.request, id)).revision).toBe(set.revision + 1)
  await expect(page.getByText('No se ha confirmado el cambio', { exact: true })).toHaveCount(0)
  await shows(page, await read(page.request, id))
})

test('3: a candidate taken by another set meanwhile is explained and not placed', async ({ page }) => {
  let chosen: { trackId: string }[] = []
  let other = ''
  const { id, set, t } = await open(page, async (id) => {
    other = await createSet(page.request, { name: 'Otra noche' })
    chosen = await pool(id, PLACE, 1)
  })
  await ask(page, t[PLACE]!)
  await expect(uses(page)).toHaveCount(1)
  await sql(`update set_tracks set track_id = '${chosen[0]!.trackId}' where set_id = '${other}' and position = (select min(position) from set_tracks where set_id = '${other}')`)
  await uses(page).click()
  await expect(live(page, page.getByText('Esa canción ya no se puede usar', { exact: true }))).toBeVisible()
  await shows(page, set)
  expect(await read(page.request, id)).toEqual(set)
  await focusKept(page)
})

test('a set changed elsewhere is reloaded before alternatives or regeneration', async ({ page }) => {
  const { id, set, t } = await open(page)
  const elsewhere = async () => edit(page.request, id, entries(await read(page.request, id))[0]!.id, { move: { phase: 1, index: 0 } })
  for (const action of ['alternatives', 'regenerate'] as const) {
    const changed = await elsewhere()
    if (action === 'alternatives') await ask(page, t[PLACE]!)
    else {
      await regenerateOpen(page)
      await confirm(page).click()
    }
    await expect(live(page, page.getByText('La sesión había cambiado', { exact: true })), action).toBeVisible()
    await expect(dialog(page), action).toHaveCount(0)
    await shows(page, changed)
    await focusKept(page)
    expect((await read(page.request, id)).revision).toBe(changed.revision)
  }
  expect(await generations()).toBe(1)
  expect(set.revision).toBe(0)
})

test('1: regenerating asks first; cancelling does nothing', async ({ page }) => {
  const { id, t } = await open(page)
  await (await pinButton(page, t[2]!)).click()
  await expect(await pinButton(page, t[2]!)).toHaveAttribute('aria-checked', 'true')
  const set = await read(page.request, id)
  const posts: string[] = []
  page.on('request', (r) => void (r.method() === 'POST' && posts.push(r.url())))
  await setDots(page).press('Enter')
  await dialog(page).getByRole('button', { name: 'Regenerar lo no fijado' }).press('Enter')
  await expect(dialog(page).getByRole('heading', { name: '¿Regenerar lo no fijado?' })).toBeVisible()
  await expect(dialog(page).getByText('Se vuelven a buscar 14 canciones.', { exact: false })).toBeVisible()
  await expect(dialog(page).getByText('Se queda 1 fijada, en su sitio.', { exact: false })).toBeVisible()
  await expect(dialog(page).getByText('20', { exact: false })).toBeVisible()
  await noOverflow(page)
  await dialog(page).getByRole('button', { name: 'Cancelar' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(setDots(page)).toBeFocused()
  await regenerateOpen(page)
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(setDots(page)).toBeFocused()
  expect(posts).toEqual([])
  expect(await read(page.request, id)).toEqual(set)
})

test('1: regenerating shows progress, sends once and keeps the pinned song in its place', async ({ page }) => {
  const { id, t } = await open(page)
  await (await pinButton(page, t[2]!)).click()
  await expect(await pinButton(page, t[2]!)).toHaveAttribute('aria-checked', 'true')
  const set = await read(page.request, id)
  const { sent, release } = await hold(page, `**/api/sets/${id}/regenerate`)
  await regenerateOpen(page)
  await confirm(page).dblclick()
  await expect(page.getByText('Buscando canciones nuevas…', { exact: true })).toBeVisible()
  await expect(dialog(page)).toHaveCount(0)
  await focusKept(page)
  await noOverflow(page)
  // Nothing else gets through meanwhile.
  await openSetMenu(page)
  const again = dialog(page).getByRole('button', { name: 'Regenerar lo no fijado' })
  await expect(again).toHaveAttribute('aria-disabled', 'true')
  await again.click({ force: true })
  await expect(page.getByRole('heading', { name: '¿Regenerar lo no fijado?' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  release()
  await expect(page.getByText('Buscando canciones nuevas…', { exact: true })).toHaveCount(0)
  expect(sent).toHaveLength(1)
  const now = await read(page.request, id)
  expect(now.revision).toBe(set.revision + 1)
  await shows(page, now)
  expect((await titles(page))[2]).toBe(t[2])
  expect(await titles(page)).not.toEqual(t)
  await expect(await pinButton(page, t[2]!)).toHaveAttribute('aria-checked', 'true')
  await expect(inRows(page, 'Fijada')).toHaveCount(1)
  await expect(page.locator('[aria-live]').filter({ hasText: 'Canciones cambiadas.' })).toHaveCount(1)
  await focusKept(page)
  await noOverflow(page)
})

test('1: a removal can no longer be undone after regenerating', async ({ page }) => {
  const { id, t } = await open(page)
  await removeSong(page, t[1]!)
  await expect(button(page, 'Deshacer')).toBeVisible()
  await regenerateOpen(page)
  await confirm(page).click()
  await expect.poll(async () => (await read(page.request, id)).revision).toBe(2)
  await expect(button(page, 'Deshacer')).toHaveCount(0)
  await shows(page, await read(page.request, id))
})

test('4: the daily limit is explained and the set stays; alternatives still work', async ({ page }) => {
  // The creation and 19 regenerations use up the day.
  const { set, t, id } = await open(page, async (id) => {
    for (let revision = 0; revision < 19; revision++) {
      expect((await regenerate(page.request, id, { revision })).status()).toBe(200)
    }
  })
  await regenerateOpen(page)
  await confirm(page).click()
  await expect(live(page, page.getByText('Has llegado al límite de hoy', { exact: true }))).toBeVisible()
  await expect(page.getByText('Tu sesión no ha cambiado.', { exact: false })).toBeVisible()
  await shows(page, set)
  expect(await read(page.request, id)).toEqual(set)
  await noOverflow(page)
  await ask(page, t[PLACE]!)
  await expect(uses(page)).toHaveCount(3)
  expect((await alternatives(page.request, id, entries(set)[PLACE]!.id)).alternatives).toHaveLength(3)
})

test('in English: the alternatives and the confirmation', async ({ page }) => {
  const { t } = await open(page)
  await page.evaluate(() => localStorage.setItem('setcraft.locale', 'en'))
  await page.reload()
  await (await openDetail(page, t[PLACE]!, 'en')).getByRole('button', { name: 'Alternatives', exact: true }).click()
  await expect(dialog(page).getByRole('button', { name: /^Use / })).toHaveCount(3)
  await noOverflow(page)
  await page.keyboard.press('Escape')
  await setAction(page, 'Regenerate what is not pinned')
  await expect(dialog(page)).toBeVisible()
  await noOverflow(page)
})

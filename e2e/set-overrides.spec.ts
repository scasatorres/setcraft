// Acceptance criteria of slice 4d (corrected BPM and key), in the browser on mobile and desktop.
import type { Page } from '@playwright/test'
import { expect, sql, live, test } from './helpers'
import { detailOf, change, entries, fromMenu, inRows, openButton, openDetail, openMore, marks, moreActions, openSet, read, type SetDetail } from './set-edit'

let problems: string[] = []
test.beforeEach(async ({ page }) => {
  await sql('delete from sets')
  problems = []
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (m) => /Content Security Policy/i.test(m.text()) && problems.push(m.text()))
})
test.afterEach(() => expect(problems).toEqual([]))

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const write = (page: Page, title: string) => button(page, `Escribir los datos de ${title}`)
const dialog = (page: Page) => page.getByRole('dialog')
const bpm = (page: Page) => dialog(page).getByLabel('BPM', { exact: true })
const key = (page: Page) => dialog(page).getByLabel('Tonalidad Camelot')
const save = (page: Page) => dialog(page).getByRole('button', { name: 'Guardar', exact: true })
const restore = (page: Page) => dialog(page).getByRole('button', { name: 'Volver a los datos originales' })
const mark = (page: Page) => inRows(page, 'Corregido por ti')
// Between the rows: the open detail says it again.
const unchecked = (page: Page) => inRows(page, 'Transición sin comprobar: faltan datos')
const noData = (page: Page) => page.getByRole('region', { name: 'Canciones por fase' }).getByText('Sin datos de BPM ni tonalidad')
// Also out of sight: on wide screens an open detail takes the place of the panel.
const review = (page: Page) => page.getByRole('tab', { name: /^Revisar:/, includeHidden: true })
const marksFor = (warned: number[] = []) => Array.from({ length: 15 }, (_, i) => (warned.includes(i) ? '!' : ''))
const line = (page: Page) =>
  page.locator('figure polyline').evaluateAll((all) => all.map((p) => p.getAttribute('points')).join(' | '))
const row = (page: Page, title: string) => page.locator('li[data-entry]').filter({ has: openButton(page, title) })

async function open(page: Page, prepare: (id: string) => Promise<unknown> = async () => {}) {
  const { id, set } = await openSet(page, prepare)
  const t = entries(set).map((e) => e.title!)
  await expect(openButton(page, t[0]!)).toBeVisible()
  return { id, set, t }
}

async function askToCorrect(page: Page, title: string) {
  await fromMenu(page, title, button(page, 'Corregir BPM y tonalidad'))
  await expect(dialog(page).getByRole('heading', { name: 'Corregir BPM y tonalidad' })).toBeVisible()
  await expect(dialog(page)).toHaveCount(1)
}

const trackOf = (set: SetDetail, i: number) => entries(set)[i] as { bpm?: number | null; camelot?: string | null }

/** Every PUT the page sends. */
function puts(page: Page) {
  const seen: unknown[] = []
  page.on('request', (r) => void (r.method() === 'PUT' && seen.push(r.postDataJSON())))
  return seen
}

async function noOverflow(page: Page) {
  const over = await page.evaluate(() => {
    const width = document.documentElement.clientWidth
    const all = [...document.querySelectorAll<HTMLElement>('main *, dialog[open], dialog[open] *')]
    return {
      page: document.documentElement.scrollWidth - width,
      outside: all
        // The neighbours of the deck of a phone peek from outside, clipped by it.
        .filter((el) => !el.closest('.sr-only, [data-deck-side]') && el.getBoundingClientRect().right > width + 1)
        .map((el) => `${el.tagName} ${el.textContent?.slice(0, 30)}`)
        .slice(0, 5),
      scrolls: [...document.querySelectorAll('dialog[open], dialog[open] div, dialog[open] form, dialog[open] p')]
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.tagName),
      clipped: all
        // The name and the summary of the set keep one line on narrow screens, as in the mockup.
        .filter((el) => !el.matches('[data-name-row] h1, [data-name-row] p'))
        .filter((el) => getComputedStyle(el).textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth)
        .map((el) => el.textContent?.slice(0, 30)),
    }
  })
  expect(over).toEqual({ page: 0, outside: [], scrolls: [], clipped: [] })
}

test('1 and 4: correcting by keyboard recalculates the open screen, and the original can be brought back', async ({ page }) => {
  const { id, set, t } = await open(page)
  await expect.poll(() => marks(page)).toEqual(marksFor())
  await expect(mark(page)).toHaveCount(0)
  const flat = await line(page)

  await (await openMore(page, t[2]!)).focus()
  await page.keyboard.press('Enter')
  await button(page, 'Corregir BPM y tonalidad').focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toContainText(`«${t[2]}»`)
  await expect(dialog(page)).toContainText('El cambio solo te afecta a ti')
  await expect(dialog(page).getByText('Datos originales: 126 BPM, 8A.')).toBeVisible()
  await expect(restore(page)).toHaveCount(0)
  await noOverflow(page)
  await bpm(page).fill('132,5')
  await key(page).selectOption('3B')
  await bpm(page).press('Enter')

  await expect(dialog(page)).toHaveCount(0)
  await expect(moreActions(page, t[2]!)).toBeFocused()
  await expect(mark(page)).toHaveCount(1)
  // The row is marked. On a phone the open song takes its place, and the mark is seen on its detail.
  await expect(row(page, t[2]!).locator(inRows(page, 'Corregido por ti'))).toHaveCount(1)
  await expect(page.viewportSize()!.width < 1024
    ? detailOf(page, t[2]!).getByText('Corregido por ti', { exact: true })
    : row(page, t[2]!).locator(inRows(page, 'Corregido por ti'))).toBeVisible()
  await expect(row(page, t[2]!)).toContainText('3B')
  await expect.poll(() => marks(page)).toEqual(marksFor([2, 3]))
  await expect(review(page)).toHaveAttribute('aria-label', 'Revisar: 2 cosas por revisar')
  expect(await line(page)).not.toBe(flat)
  await noOverflow(page)
  const now = await read(page.request, id)
  expect([trackOf(now, 2).bpm, trackOf(now, 2).camelot]).toEqual([132.5, '3B'])

  await page.reload()
  await expect(mark(page)).toHaveCount(1)
  await expect.poll(() => marks(page)).toEqual(marksFor([2, 3]))

  await askToCorrect(page, t[2]!)
  await expect(bpm(page)).toHaveValue('132,5')
  await expect(key(page)).toHaveValue('3B')
  await expect(dialog(page).getByText('Datos originales: 126 BPM, 8A.')).toBeVisible()
  await restore(page).focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(moreActions(page, t[2]!)).toBeFocused()
  await expect(mark(page)).toHaveCount(0)
  await expect.poll(() => marks(page)).toEqual(marksFor())
  await expect(review(page)).toHaveAttribute('aria-label', 'Revisar: 0 cosas por revisar')
  expect(await line(page)).toBe(flat)
  expect({ ...(await read(page.request, id)), revision: 0 }).toEqual({ ...set, revision: 0 })
})

test('3: invalid values are explained next to the field, and nothing is sent until they are right', async ({ page }) => {
  const { id, set, t } = await open(page)
  const sent = puts(page)
  const range = 'Escribe un número entre 40 y 250.'
  const nothing = 'Escribe un BPM o elige una tonalidad.'
  const explained = async (message: string, value: string) => {
    await expect(dialog(page).getByRole('alert'), value).toHaveText(message)
    await expect(dialog(page).getByRole('alert'), value).toBeVisible()
    await expect(bpm(page), value).toHaveAttribute('aria-invalid', 'true')
    await expect(bpm(page), value).toHaveAccessibleDescription(new RegExp(message.replace('.', '\\.')))
    await expect(bpm(page), value).toBeFocused()
    await expect(dialog(page)).toHaveCount(1)
    await noOverflow(page)
  }

  await askToCorrect(page, t[2]!)
  await save(page).click()
  await explained(nothing, 'both empty')
  for (const value of ['abc', '39', '251', '12x', '-124', '1.2.4', '1e2']) {
    await bpm(page).fill(value)
    await key(page).selectOption('3B')
    await save(page).click()
    await explained(range, value)
    await expect(bpm(page)).toHaveValue(value)
  }
  await dialog(page).getByRole('button', { name: 'Cancelar' }).click()
  await expect(moreActions(page, t[2]!)).toBeFocused()

  // What was discarded is not there the next time.
  await askToCorrect(page, t[2]!)
  await expect(bpm(page)).toHaveValue('')
  await expect(key(page)).toHaveValue('')
  await expect(dialog(page).getByRole('alert')).toHaveCount(0)
  await expect(bpm(page)).toHaveAttribute('aria-invalid', 'false')
  await bpm(page).fill('999')
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  expect(sent).toEqual([])
  expect(await read(page.request, id)).toEqual(set)

  // A right value after a wrong one; then an unreadable one over a correction, and back.
  await askToCorrect(page, t[2]!)
  await bpm(page).fill('999')
  await save(page).click()
  await explained(range, '999')
  await bpm(page).fill('124 BPM')
  await save(page).click()
  await expect(mark(page)).toHaveCount(1)
  await askToCorrect(page, t[2]!)
  await bpm(page).fill('abc')
  await save(page).click()
  await explained(range, 'abc over a correction')
  await restore(page).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(mark(page)).toHaveCount(0)
  expect(sent).toHaveLength(2)
})

test('1: a row without data is written from "Escribirlos"', async ({ page }) => {
  const { id, t } = await open(page, (id) => change(id, 3, 'bpm = null, camelot = null'))
  await expect(noData(page)).toHaveCount(1)
  await expect(unchecked(page)).toHaveCount(2)
  await openDetail(page, t[3]!)
  await expect(page.getByRole('button', { name: /^Escribir los datos de / })).toHaveCount(1)
  await expect(write(page, t[3]!)).toHaveText('Escribirlos')
  const without = await line(page)
  await noOverflow(page)

  await write(page, t[3]!).focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page).getByText('Datos originales: sin datos.')).toBeVisible()
  await bpm(page).fill('126')
  await key(page).selectOption('8A')
  await save(page).click()

  await expect(dialog(page)).toHaveCount(0)
  await expect(write(page, t[3]!)).toHaveCount(0)
  await expect(noData(page)).toHaveCount(0)
  await expect(unchecked(page)).toHaveCount(0)
  await expect(mark(page)).toHaveCount(1)
  expect(await line(page)).not.toBe(without)
  // The button that opened the dialog is gone: the focus must not be lost.
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toMatch(/^(BODY|HTML)$/)
  expect(trackOf(await read(page.request, id), 3).bpm).toBe(126)

  await askToCorrect(page, t[3]!)
  await restore(page).click()
  await expect(write(page, t[3]!)).toBeVisible()
  await expect(unchecked(page)).toHaveCount(2)
  await expect(mark(page)).toHaveCount(0)
})

test('4 and 409: a save that fails or arrives late is said, changes nothing and can be repeated', async ({ page }) => {
  const { id, t } = await open(page)
  let fail = true
  await page.route('**/correction', (route) =>
    fail && route.request().method() === 'PUT' ? route.fulfill({ status: 500, json: {} }) : route.continue(),
  )
  const send = async (value: string) => {
    await askToCorrect(page, t[2]!)
    await bpm(page).fill(value)
    await save(page).click()
    await expect(dialog(page)).toHaveCount(0)
  }

  await send('132')
  await expect(live(page, page.getByText('No se ha confirmado el cambio', { exact: true }))).toBeVisible()
  await expect(mark(page)).toHaveCount(0)
  await expect.poll(() => marks(page)).toEqual(marksFor())
  await noOverflow(page)
  fail = false
  await send('132')
  await expect(mark(page)).toHaveCount(1)
  await expect.poll(() => marks(page)).toEqual(marksFor([2, 3]))
  await expect(page.getByText('No se ha confirmado el cambio', { exact: true })).toHaveCount(0)

  // The set changes elsewhere while this screen is open.
  await sql(`update sets set revision = revision + 1 where id = '${id}'`)
  await send('140')
  await expect(page.getByText('La sesión había cambiado', { exact: true })).toBeVisible()
  expect(trackOf(await read(page.request, id), 2).bpm).toBe(132)
  await send('140')
  await expect.poll(async () => trackOf(await read(page.request, id), 2).bpm).toBe(140)
  await expect(page.getByText('La sesión había cambiado', { exact: true })).toHaveCount(0)
})

// Acceptance criteria of slice 4a (pin, remove, move), in the browser on mobile and desktop.
import type { Locator, Page } from '@playwright/test'
import { expect, goTo, sql, live, test } from './helpers'
import {
  change, createSet, edit, entries, fromMenu, ids, inRows, makeGap, marks, openMore, moreActions, moveHandle, openPhaseOf, focusHandle, openCard, openSet, pinButton, read,
  removeSong, titles, titlesOf, warned, type SetDetail, toPage, detailOf,
} from './set-edit'

/** Each test collects CSP violations and page errors, and ends with none. */
let problems: string[] = []
test.beforeEach(async ({ page }) => {
  await sql('delete from sets')
  problems = []
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (m) => /Content Security Policy/i.test(m.text()) && problems.push(m.text()))
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => console.log(`Content Security Policy ${e.violatedDirective}`))
  })
})
test.afterEach(() => expect(problems).toEqual([]))

const mobile = () => test.info().project.name === 'mobile'
const list = (page: Page) => page.getByRole('region', { name: 'Canciones por fase' })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const menu = (page: Page) => page.getByRole('dialog')
const up = (page: Page) => button(page, 'Subir una posición')
const down = (page: Page) => button(page, 'Bajar una posición')
/** At the end of a phase, the item names the one the song goes into. */
const upTo = (page: Page, phase: string) => button(page, `Subir a ${phase}`)
const downTo = (page: Page, phase: string) => button(page, `Bajar a ${phase}`)
const undo = (page: Page) => live(page, button(page, 'Deshacer'))
const announced = (page: Page, text: string) => page.locator('[aria-live]').filter({ hasText: text })
const staleNotice = (page: Page) => live(page, page.getByText('La sesión había cambiado', { exact: true }))
const unconfirmed = (page: Page) => live(page, page.getByText('No se ha confirmado el cambio', { exact: true }))
const marksFor = (count: number, warnings: number[] = [], gaps: number[] = []) =>
  Array.from({ length: count }, (_, i) => (gaps.includes(i) ? '?' : warnings.includes(i) ? '!' : ''))

const shows = async (page: Page, set: SetDetail) => expect.poll(() => titles(page)).toEqual(titlesOf(set))

/** The focus is on something, not lost to the document. */
const focusKept = (page: Page) =>
  expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toMatch(/^(BODY|HTML)$/)

async function open(page: Page, prepare: (id: string) => Promise<unknown> = async () => {}) {
  const { id, set } = await openSet(page, prepare)
  await shows(page, set)
  return { id, set, t: titlesOf(set) }
}

/** Every PATCH the page sends. */
function patches(page: Page) {
  const seen: unknown[] = []
  page.on('request', (r) => void (r.method() === 'PATCH' && seen.push(r.postDataJSON())))
  return seen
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

/** The mark of the one pinned song in sight: on a phone, on its open detail, which takes the place of the row. */
async function expectPinMark(page: Page, title: string) {
  const narrow = page.viewportSize()!.width < 1024
  await expect(narrow ? detailOf(page, title).getByText('Fijada', { exact: true }) : inRows(page, 'Fijada')).toBeVisible()
}

test('1: pinning and unpinning stay after reload, by click and by keyboard', async ({ page }) => {
  const { id, t } = await open(page)
  await expect(await pinButton(page, t[1]!)).toHaveAttribute('aria-checked', 'false')
  await expect(inRows(page, 'Fijada')).toHaveCount(0)
  await (await pinButton(page, t[1]!)).click()
  await expect(await pinButton(page, t[1]!)).toHaveAttribute('aria-checked', 'true')
  await expect(inRows(page, 'Fijada')).toHaveCount(1)
  await expectPinMark(page, t[1]!)
  await focusKept(page)
  await noOverflow(page)
  await page.reload()
  await expect(await pinButton(page, t[1]!)).toHaveAttribute('aria-checked', 'true')
  await expectPinMark(page, t[1]!)
  expect(entries(await read(page.request, id)).filter((e) => e.pinned).map((e) => e.title)).toEqual([t[1]])

  await (await pinButton(page, t[1]!)).focus()
  await page.keyboard.press('Enter')
  await expect(await pinButton(page, t[1]!)).toHaveAttribute('aria-checked', 'false')
  await expect(inRows(page, 'Fijada')).toHaveCount(0)
  await page.reload()
  await expect(await pinButton(page, t[1]!)).toHaveAttribute('aria-checked', 'false')
  await expect(inRows(page, 'Fijada')).toHaveCount(0)
})

test('2: removing recalculates the list and the curve, and "Deshacer" puts it back', async ({ page }) => {
  const { id, t } = await open(page, (id) => change(id, 1, 'bpm = 132'))
  await expect.poll(() => marks(page)).toEqual(marksFor(15, [1, 2]))
  await toPage(page, 'analisis')
  await expect(page.getByRole('tab', { name: 'Revisar: 2 cosas por revisar', exact: true })).toBeVisible()
  await toPage(page, 'fases')
  await (await pinButton(page, t[1]!)).click()
  await expect(await pinButton(page, t[1]!)).toHaveAttribute('aria-checked', 'true')
  const before = await read(page.request, id)

  await removeSong(page, t[1]!)
  await expect(page.getByText(`«${t[1]}» quitada`, { exact: true })).toBeVisible()
  await expect(page.getByText('Se han recalculado las transiciones.')).toBeVisible()
  await expect.poll(() => titles(page)).toEqual(t.filter((x) => x !== t[1]))
  await expect.poll(() => marks(page)).toEqual(marksFor(14))
  await toPage(page, 'analisis')
  await expect(page.getByRole('tab', { name: 'Revisar: 0 cosas por revisar', exact: true })).toBeVisible()
  await toPage(page, 'fases')
  await expect(page.getByText('House, 56 min, 126 BPM.', { exact: false })).toBeVisible()
  await expect(page.getByText('House, 56 min, 126 BPM. 14 canciones.', { exact: false })).toBeVisible()
  await focusKept(page)
  await noOverflow(page)

  await undo(page).focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => titles(page)).toEqual(t)
  await expect.poll(() => marks(page)).toEqual(marksFor(15, [1, 2]))
  await expect(page.getByText('House, 60 min, 126 BPM.', { exact: false })).toBeVisible()
  await expect(await pinButton(page, t[1]!)).toHaveAttribute('aria-checked', 'true')
  await expect(undo(page)).toHaveCount(0)
  await focusKept(page)
  expect({ ...(await read(page.request, id)), revision: 0 }).toEqual({ ...before, revision: 0 })
  await page.reload()
  await shows(page, before)
})

test('2: a second removal is the one undone; a gap and a whole phase can be removed', async ({ page }) => {
  const { id, set, t } = await open(page, (id) => makeGap(id, 0))
  await expect.poll(() => marks(page)).toEqual(marksFor(15, [], [0]))
  await button(page, 'Quitar hueco').click()
  await expect(page.getByText('Hueco quitado', { exact: true })).toBeVisible()
  await expect(button(page, 'Quitar hueco')).toHaveCount(0)
  await expect.poll(() => marks(page)).toEqual(marksFor(14))
  await focusKept(page)
  await undo(page).click()
  await expect(button(page, 'Quitar hueco')).toBeVisible()
  await expect.poll(() => marks(page)).toEqual(marksFor(15, [], [0]))

  // The whole last phase, one song after another.
  const last = set.phases.at(-1)!.entries.map((e) => e.title!)
  await expect(page.getByText('Sin canciones en esta fase.')).toHaveCount(0)
  for (const title of last) {
    await removeSong(page, title)
    await expect(moveHandle(page, title)).toHaveCount(0)
    await focusKept(page)
  }
  await expect(page.getByText('Sin canciones en esta fase.')).toHaveCount(1)
  await expect(page.getByText('Sin canciones en esta fase.')).toBeVisible()
  await noOverflow(page)
  await undo(page).click()
  await expect(moveHandle(page, last.at(-1)!)).toBeVisible()
  await expect.poll(() => titles(page)).toEqual(t.filter((x) => !last.slice(0, -1).includes(x)))
  expect(entries(await read(page.request, id))).toHaveLength(15 - last.length + 1)
})

test('2: the notice of a removal does not follow to another set', async ({ page }) => {
  const { t } = await open(page)
  await createSet(page.request, { name: 'Otra noche', allowRepeated: true })
  await removeSong(page, t[0]!)
  await expect(undo(page)).toBeVisible()
  await goTo(page, 'Sesiones')
  await page.getByRole('link', { name: /Otra noche/ }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Otra noche')
  await expect(undo(page)).toHaveCount(0)
  await expect(page.getByText(`«${t[0]}» quitada`, { exact: true })).toHaveCount(0)
})

test('3: "Subir" and "Bajar" move within and across phases, and recalculate', async ({ page }) => {
  const { id, set, t } = await open(page, (id) => change(id, 1, 'bpm = 132'))
  await expect.poll(() => marks(page)).toEqual(marksFor(15, [1, 2]))
  const size = set.phases[0]!.entries.length

  await fromMenu(page, t[1]!, down(page))
  await expect.poll(() => titles(page)).toEqual([t[0], t[2], t[1], ...t.slice(3)])
  await expect.poll(() => marks(page)).toEqual(marksFor(15, [2, 3]))
  await expect(announced(page, `${t[1]} movida: posición 3 de ${size} en Calentamiento`)).toHaveCount(1)
  await expect(menu(page)).toHaveCount(0)
  await focusKept(page)

  await fromMenu(page, t[1]!, up(page))
  await expect.poll(() => titles(page)).toEqual(t)
  await expect.poll(() => marks(page)).toEqual(marksFor(15, [1, 2]))
  await focusKept(page)

  // The last of the first phase goes one place down, into the next one.
  const edge = t[size - 1]!
  await fromMenu(page, edge, downTo(page, 'Subida'))
  await expect(announced(page, `${edge} movida: posición 2 de ${set.phases[1]!.entries.length + 1} en Subida`)).toHaveCount(1)
  await expect.poll(() => titles(page)).toEqual([...t.slice(0, size - 1), t[size]!, edge, ...t.slice(size + 1)])
  const now = await read(page.request, id)
  expect(now.phases[0]!.entries).toHaveLength(size - 1)
  expect(now.phases[1]!.entries[1]!.title).toBe(edge)
  await page.reload()
  await shows(page, now)

  // Up twice: first of its phase, and then one place up into the one above.
  await fromMenu(page, edge, up(page))
  await expect.poll(() => titles(page)).toEqual(t)
  await fromMenu(page, edge, upTo(page, 'Calentamiento'))
  await expect.poll(async () => (await read(page.request, id)).phases[0]!.entries.map((e) => e.title)).toEqual([...t.slice(0, size - 2), edge, t[size - 2]])
  await shows(page, await read(page.request, id))
})

test('3: nothing moves past the first or the last place, and Escape closes the menu', async ({ page }) => {
  const { set, t } = await open(page)
  const sent = patches(page)
  // The only song of the last phase goes up into the one above.
  expect(set.phases.at(-1)!.entries).toHaveLength(1)
  const intoPeak = (page: Page) => upTo(page, 'Pico')
  for (const [title, item, other] of [[t[0]!, up, down], [t.at(-1)!, down, intoPeak]] as const) {
    await (await openMore(page, title)).click()
    await expect(menu(page)).toBeVisible()
    await expect(other(page)).toBeEnabled()
    await expect(item(page)).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(menu(page)).toHaveCount(0)
    await expect(moreActions(page, title)).toBeFocused()
  }
  expect(sent).toEqual([])
})

test('3: by keyboard: Enter grabs, arrows move, Enter drops, announced all along', async ({ page }) => {
  const { id, set, t } = await open(page, (id) => change(id, 1, 'bpm = 132'))
  const sent = patches(page)
  const size = set.phases[0]!.entries.length
  const title = t[1]!
  await focusHandle(page, title)
  await page.keyboard.press('Enter')
  await expect(moveHandle(page, title)).toHaveAttribute('aria-pressed', 'true')
  await expect(announced(page, `${title} cogida.`)).toHaveCount(1)
  await page.keyboard.press('ArrowDown')
  await expect(announced(page, `${title}: posición 3 de ${size} en Calentamiento.`)).toHaveCount(1)
  await expect.poll(() => titles(page)).toEqual([t[0], t[2], title, ...t.slice(3)])
  await expect(moveHandle(page, title)).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(announced(page, `en Subida.`)).toHaveCount(1)
  await expect(moveHandle(page, title)).toBeFocused()
  expect(sent, 'nothing is saved while it is held').toEqual([])
  await page.keyboard.press('Enter')
  await expect(announced(page, `${title} movida: posición 2 de ${set.phases[1]!.entries.length + 1} en Subida.`)).toHaveCount(1)
  await expect(moveHandle(page, title)).toHaveAttribute('aria-pressed', 'false')
  await expect(moveHandle(page, title)).toBeFocused()
  expect(sent).toHaveLength(1)
  const now = await read(page.request, id)
  expect(now.phases[1]!.entries[1]!.title).toBe(title)
  expect(warned(now).length).toBeGreaterThan(0)
  await expect.poll(() => marks(page)).toEqual(marksFor(15, warned(now)))
  await page.reload()
  await shows(page, now)

  // And back up, a second move over the new revision.
  await focusHandle(page, title)
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Enter')
  await expect.poll(async () => ids(await read(page.request, id))[0]!.length).toBe(size)
  await expect(staleNotice(page)).toHaveCount(0)
  await shows(page, await read(page.request, id))
})

test('3: by keyboard: Escape cancels, the ends hold, and leaving the handle does not leave it half done', async ({ page }) => {
  const { id, set, t } = await open(page)
  const sent = patches(page)
  await focusHandle(page, t[1]!)
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Escape')
  await expect(announced(page, 'Movimiento cancelado.')).toHaveCount(1)
  await expect.poll(() => titles(page)).toEqual(t)
  await expect(moveHandle(page, t[1]!)).toBeFocused()
  await expect(moveHandle(page, t[1]!)).toHaveAttribute('aria-pressed', 'false')

  for (const [title, key] of [[t[0]!, 'ArrowUp'], [t.at(-1)!, 'ArrowDown']] as const) {
    await focusHandle(page, title)
    await page.keyboard.press('Enter')
    await page.keyboard.press(key)
    await page.keyboard.press(key)
    await expect.poll(() => titles(page)).toEqual(t)
    await page.keyboard.press('Enter')
    await expect(moveHandle(page, title)).toHaveAttribute('aria-pressed', 'false')
  }
  expect(sent).toEqual([])
  expect(ids(await read(page.request, id))).toEqual(ids(set))

  // Tab away while holding it: the screen must end as the server has it, with nothing held.
  await focusHandle(page, t[1]!)
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Tab')
  await expect(list(page).getByRole('button', { name: /^Mover /, pressed: true })).toHaveCount(0)
  await expect.poll(async () => JSON.stringify(await titles(page)) === JSON.stringify(titlesOf(await read(page.request, id)))).toBe(true)
})

test('3: an emptied phase takes a song by keyboard and by menu', async ({ page }) => {
  const { id, set } = await open(page)
  const phase = set.phases.length - 1
  for (const e of set.phases[phase]!.entries) await edit(page.request, id, e.id, { removed: true })
  await page.reload()
  await openCard(page.locator(`[data-phase-card="${phase}"]`))
  await expect(page.getByText('Sin canciones en esta fase.')).toBeVisible()
  const title = set.phases[phase - 1]!.entries.at(-1)!.title!
  await focusHandle(page, title)
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowDown')
  await expect(announced(page, `${title}: posición 1 de 1 en Cierre.`)).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await read(page.request, id)).phases[phase]!.entries.map((e) => e.title)).toEqual([title])
  await expect(page.getByText('Sin canciones en esta fase.')).toHaveCount(0)

  await fromMenu(page, title, upTo(page, 'Pico'))
  await expect.poll(async () => (await read(page.request, id)).phases[phase]!.entries.length).toBe(0)
  await openCard(page.locator(`[data-phase-card="${phase}"]`))
  await expect(page.getByText('Sin canciones en esta fase.')).toBeVisible()
  // It is now before the last one above: one place down, and one more to leave the phase.
  await fromMenu(page, title, down(page))
  await expect.poll(async () => (await read(page.request, id)).phases[phase - 1]!.entries.at(-1)!.title).toBe(title)
  await fromMenu(page, title, downTo(page, 'Cierre'))
  await expect.poll(async () => (await read(page.request, id)).phases[phase]!.entries.map((e) => e.title)).toEqual([title])
})

/** Drags with the mouse, or with a finger on the phone, from a handle onto the row of another. */
async function drag(page: Page, from: Locator, onto: Locator) {
  const row = page.locator('li').filter({ has: onto })
  const head = page.locator('[data-phase-card]').filter({ has: onto }).locator('[data-phase-head]')
  const indexOf = (handle: Locator) =>
    page.locator('[data-phase-card]').filter({ has: handle }).getAttribute('data-phase-card').then(Number)
  // Only one phase is open: a row in another one has no place until its card is held over.
  const closed = (await head.getAttribute('aria-expanded')) !== 'true'
  // Opening a phase resizes the cards: nothing is measured until they are still.
  await expect
    .poll(() => page.locator('[data-phase-card]').evaluateAll((cards) => cards.flatMap((card) => card.getAnimations()).length))
    .toBe(0)
  const a = (await from.boundingBox())!
  const b = (await (closed ? head : row).boundingBox())!
  const x = a.x + a.width / 2
  const start = a.y + a.height / 2
  const downwards = closed ? (await indexOf(onto)) > (await indexOf(from)) : b.y > a.y
  // Past the middle of the target row, on the side it is coming to.
  const past = (box: { y: number; height: number }) => box.y + box.height * (downwards ? 0.75 : 0.25)
  const end = closed ? b.y + b.height / 2 : past(b)
  const hold = async (move: (y: number) => Promise<unknown>) => {
    if (!closed) return
    // A pixel apart each time, staying on the card until the 600 ms open it.
    for (let i = 0; i < 40 && (await head.getAttribute('aria-expanded')) !== 'true'; i++) {
      await move(end + (i % 2))
      await page.waitForTimeout(60)
    }
    await expect(head).toHaveAttribute('aria-expanded', 'true')
  }
  const moved = (await page.locator('li[data-entry]').filter({ has: from }).elementHandle())!
  const target = (await row.elementHandle())!
  // The list is laid out again as the row travels: where the drop would land is read from the
  // page, and the pointer keeps after the target until it is the intended place.
  const lands = () =>
    target.evaluate(
      (other, [dragged, after]) =>
        Boolean(other.compareDocumentPosition(dragged as Node) & (after ? Node.DOCUMENT_POSITION_FOLLOWING : Node.DOCUMENT_POSITION_PRECEDING)),
      [moved, downwards] as const,
    )
  const settle = async (move: (y: number) => Promise<unknown>) => {
    for (let i = 0; i < 40 && !(await lands()); i++) {
      // One pixel apart each time: a pointer that does not move reports nothing.
      await move(past((await target.boundingBox())!) + (i % 2))
      await page.waitForTimeout(60)
    }
    expect(await lands()).toBe(true)
  }
  const steps = 20
  if (!mobile()) {
    await page.mouse.move(x, start)
    await page.mouse.down()
    for (let i = 1; i <= steps; i++) await page.mouse.move(x, start + ((end - start) * i) / steps)
    await hold((y) => page.mouse.move(x, y))
    await settle((y) => page.mouse.move(x, y))
    await page.mouse.up()
    return
  }
  const cdp = await page.context().newCDPSession(page)
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: y === undefined ? [] : [{ x, y }] })
  await touch('touchStart', start)
  for (let i = 1; i <= steps; i++) {
    await touch('touchMove', start + ((end - start) * i) / steps)
    // The pace of a finger, not a wait for the app: under touch the library looks every 50 ms.
    await page.waitForTimeout(60)
  }
  await hold((y) => touch('touchMove', y))
  await settle((y) => touch('touchMove', y))
  await touch('touchEnd')
  await cdp.detach()
}

test('3: dragging by the handle, with mouse or finger, moves and recalculates, within and across phases', async ({ page }) => {
  // Both ends of each drag in sight, so that the page does not scroll meanwhile.
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 1800 })
  const { id, set, t } = await open(page, (id) => change(id, 1, 'bpm = 132'))
  const sent = patches(page)
  await drag(page, moveHandle(page, t[1]!), moveHandle(page, t[2]!))
  await expect.poll(() => titles(page)).toEqual([t[0], t[2], t[1], ...t.slice(3)])
  await expect.poll(() => marks(page)).toEqual(marksFor(15, [2, 3]))
  await expect.poll(() => sent.length).toBe(1)
  await expect.poll(async () => titlesOf(await read(page.request, id))).toEqual([t[0], t[2], t[1], ...t.slice(3)])

  // Across: up from the second phase into the first one.
  const from = set.phases[1]!.entries[1]!.title!
  const onto = set.phases[0]!.entries[0]!.title!
  await openPhaseOf(page, from)
  await drag(page, moveHandle(page, from), moveHandle(page, onto))
  await expect.poll(() => sent.length).toBe(2)
  await expect.poll(async () => (await read(page.request, id)).phases[0]!.entries[0]!.title).toBe(from)
  const now = await read(page.request, id)
  expect(now.phases[0]!.entries).toHaveLength(set.phases[0]!.entries.length + 1)
  await shows(page, now)
  await expect.poll(() => marks(page)).toEqual(marksFor(15, warned(now)))
  await expect(staleNotice(page)).toHaveCount(0)
  await page.reload()
  await shows(page, now)
})

test('4: a change over an old revision reloads the set and says so, for pin, remove, move and undo', async ({ page }) => {
  const { id, set, t } = await open(page)
  const elsewhere = async (index: number) => edit(page.request, id, entries(await read(page.request, id))[index]!.id, { move: { phase: 1, index: 0 } })
  const reloaded = async () => {
    await expect(staleNotice(page)).toBeVisible()
    await expect(live(page, page.getByText('La hemos vuelto a cargar.', { exact: false }))).toBeVisible()
    await shows(page, await read(page.request, id))
    await focusKept(page)
  }
  await elsewhere(0)
  await (await pinButton(page, t[1]!)).click()
  await reloaded()
  expect(entries(await read(page.request, id)).filter((e) => e.pinned).map((e) => e.title)).not.toContain(t[1])
  // The next change works, and the notice goes.
  await (await pinButton(page, t[1]!)).click()
  await expect(await pinButton(page, t[1]!)).toHaveAttribute('aria-checked', 'true')
  await expect(staleNotice(page)).toHaveCount(0)

  await elsewhere(0)
  await removeSong(page, t[1]!)
  await reloaded()
  expect(entries(await read(page.request, id))).toHaveLength(15)
  await expect(undo(page)).toHaveCount(0)

  await elsewhere(0)
  await focusHandle(page, set.phases[2]!.entries[0]!.title!)
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await reloaded()

  await removeSong(page, t[1]!)
  await expect(undo(page)).toBeVisible()
  await elsewhere(0)
  await undo(page).click()
  await reloaded()
  expect(entries(await read(page.request, id))).toHaveLength(14)
  await noOverflow(page)
})

test('4: a set deleted elsewhere says it is not found on the next change', async ({ page }) => {
  const { id, t } = await open(page)
  await sql(`delete from sets where id = '${id}'`)
  await (await pinButton(page, t[0]!)).click()
  await expect(page.getByText('No encontramos esta sesión')).toBeVisible()
})

test('4: stale and then unable to reload: says so, and works again afterwards', async ({ page }) => {
  const { id, set, t } = await open(page)
  await edit(page.request, id, entries(set)[0]!.id, { move: { phase: 1, index: 0 } })
  let cut = true
  await page.route(`**/api/sets/${id}`, (route) => (cut && route.request().method() === 'GET' ? route.abort('connectionfailed') : route.fallback()))
  await (await pinButton(page, t[1]!)).click()
  await expect(staleNotice(page)).toBeVisible()
  await expect(page.getByText('ni se ha podido volver a cargar', { exact: false })).toBeVisible()
  cut = false
  await page.reload()
  await shows(page, await read(page.request, id))
  await (await pinButton(page, t[1]!)).click()
  await expect(await pinButton(page, t[1]!)).toHaveAttribute('aria-checked', 'true')
})

test('failures: a change that fails or whose answer is lost is told, and nothing stays locked', async ({ page }) => {
  const { id, t } = await open(page)
  let mode: 'go' | 'cut' | 'error' | 'lost' = 'go'
  await page.route(`**/api/sets/${id}/entries/*`, async (route) => {
    if (route.request().method() !== 'PATCH' || mode === 'go') return route.fallback()
    if (mode === 'error') return route.fulfill({ status: 500, body: '' })
    if (mode === 'lost') await route.fetch()
    await route.abort('connectionfailed')
  })
  for (const failure of ['cut', 'error'] as const) {
    mode = failure
    await removeSong(page, t[0]!)
    await expect(unconfirmed(page), failure).toBeVisible()
    await expect.poll(() => titles(page), failure).toEqual(t)
    await expect(undo(page), failure).toHaveCount(0)
    await focusKept(page)
    await (await pinButton(page, t[1]!)).click()
    await expect(await pinButton(page, t[1]!), failure).toHaveAttribute('aria-checked', 'false')

    await focusHandle(page, t[0]!)
    await page.keyboard.press('Enter')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(unconfirmed(page), failure).toBeVisible()
    await expect.poll(() => titles(page), `${failure}: the move is not left on screen`).toEqual(t)
  }
  mode = 'go'
  await (await pinButton(page, t[1]!)).click()
  await expect(await pinButton(page, t[1]!)).toHaveAttribute('aria-checked', 'true')
  await expect(unconfirmed(page)).toHaveCount(0)

  // Done by the server, answer lost.
  mode = 'lost'
  await removeSong(page, t[0]!)
  await expect(unconfirmed(page)).toBeVisible()
  expect(entries(await read(page.request, id))).toHaveLength(14)
  // The screen already shows what the server did, and the next change works.
  await expect.poll(() => titles(page)).toEqual(t.slice(1))
  mode = 'go'
  await (await pinButton(page, t[1]!)).click()
  await expect(await pinButton(page, t[1]!)).toHaveAttribute('aria-checked', 'false')
  await expect(unconfirmed(page)).toHaveCount(0)
  await expect(staleNotice(page)).toHaveCount(0)
})

test('failures: "Deshacer" is still there after it fails, or after another change fails', async ({ page }) => {
  const { id, t } = await open(page)
  let cut = false
  await page.route(`**/api/sets/${id}/entries/*`, (route) =>
    cut && route.request().method() === 'PATCH' ? route.abort('connectionfailed') : route.fallback())
  await removeSong(page, t[0]!)
  await expect(undo(page)).toBeVisible()

  // Nothing was saved, so the removal can still be undone.
  cut = true
  await (await pinButton(page, t[1]!)).click()
  await expect(unconfirmed(page)).toBeVisible()
  await expect.soft(undo(page), 'after another change fails').toHaveCount(1)
  cut = false
  await removeSong(page, t[1]!)
  cut = true
  await undo(page).click()
  await expect(unconfirmed(page)).toBeVisible()
  await expect(undo(page), 'after the undo itself fails').toBeVisible()
  cut = false
  await undo(page).click()
  await expect(moveHandle(page, t[1]!)).toBeVisible()
})

test('failures: repeated presses while the answer is late send one change, and then it works', async ({ page }) => {
  const { id, t } = await open(page)
  const sent = patches(page)
  let release!: () => void
  const held = new Promise<void>((done) => (release = done))
  await page.route(`**/api/sets/${id}/entries/*`, async (route) => {
    await held
    await route.fallback()
  })
  await (await pinButton(page, t[0]!)).click()
  await (await pinButton(page, t[0]!)).click({ force: true })
  await (await pinButton(page, t[1]!)).click({ force: true })
  await focusHandle(page, t[2]!)
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  release()
  await expect(await pinButton(page, t[0]!)).toHaveAttribute('aria-checked', 'true')
  expect(sent).toHaveLength(1)
  await expect.poll(() => titles(page)).toEqual(t)
  await expect(staleNotice(page)).toHaveCount(0)
  await (await pinButton(page, t[1]!)).click()
  await expect(await pinButton(page, t[1]!)).toHaveAttribute('aria-checked', 'true')
})

test('in English: names, notices and announcements', async ({ page }) => {
  const { t } = await open(page)
  await page.evaluate(() => localStorage.setItem('setcraft.locale', 'en'))
  await page.reload()
  await button(page, `Move ${t[0]}`).focus()
  await page.keyboard.press('Enter')
  await expect(announced(page, `${t[0]} grabbed.`)).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(announced(page, 'Move cancelled.')).toHaveCount(1)
  await (await openMore(page, t[0]!, 'en')).click()
  await button(page, 'Remove from this set').click()
  await expect(page.getByText(`“${t[0]}” removed`, { exact: true })).toBeVisible()
  await button(page, 'Undo').click()
  await expect(await pinButton(page, t[0]!, 'en')).toBeVisible()
  await noOverflow(page)
})

/** What of the focused control of the list the notification above it covers, in pixels. */
const covered = (page: Page) =>
  page.evaluate(() => {
    const control = document.activeElement!
    if (!control.closest('li[data-entry]')) return 0
    const notification = document.querySelector('[data-toast]:not([inert])')!.getBoundingClientRect()
    const at = control.getBoundingClientRect()
    if (at.right <= notification.left || at.left >= notification.right) return 0
    return Math.max(0, Math.round(notification.bottom - at.top))
  })

test('the notification never covers the focused control of a row', async ({ page }) => {
  const { id, t } = await open(page)
  await removeSong(page, t[0]!)
  await expect(undo(page)).toBeFocused()
  // Also with the failure of another change in its place.
  await page.route(`**/api/sets/${id}/entries/*`, (route) => route.abort('connectionfailed'))
  await (await pinButton(page, t[1]!)).click()
  await expect(unconfirmed(page)).toBeVisible()
  await page.unroute(`**/api/sets/${id}/entries/*`)
  // Under the pointer its time stops, so it is there all along.
  await page.locator('[data-toast]:not([inert])').hover()

  // Backwards with Shift+Tab, from far down the list.
  await focusHandle(page, t[7]!)
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press('Shift+Tab')
    expect(await covered(page), `after ${i + 1} Shift+Tab`).toBe(0)
  }

  // Up with the arrows, to the top of the list.
  await focusHandle(page, t[7]!)
  await page.keyboard.press('Enter')
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('ArrowUp')
    await expect(moveHandle(page, t[7]!)).toBeFocused()
    expect(await covered(page), `after ${i + 1} ArrowUp`).toBe(0)
  }
  await page.keyboard.press('Escape')
})

test('12: a track dropped with the mouse on a closed phase moves there', async ({ page }) => {
  const { id, set, t } = await open(page)
  const head = page.locator('[data-phase-card="1"] [data-phase-head]')
  await expect(head).toHaveAttribute('aria-expanded', 'false')
  const a = (await moveHandle(page, t[0]!).boundingBox())!
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await page.mouse.down()
  await head.scrollIntoViewIfNeeded()
  const b = (await head.boundingBox())!
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 4 })
  await page.mouse.up()
  await expect
    .poll(async () => (await read(page.request, id)).phases[1]!.entries.map((e) => e.title))
    .toContain(t[0])
  const now = await read(page.request, id)
  expect(now.phases[0]!.entries).toHaveLength(set.phases[0]!.entries.length - 1)
  expect(now.phases[1]!.entries).toHaveLength(set.phases[1]!.entries.length + 1)
})

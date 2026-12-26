// Acceptance criteria of slice 4a (pin, remove, move), in the browser on mobile and desktop.
import type { Locator, Page } from '@playwright/test'
import { expect, signIn, sql, test } from './helpers'
import { change, createSet, edit, entries, flatten, ids, makeGap, read, warned, type SetDetail } from './set-edit'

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
const pin = (page: Page, title: string) => button(page, `Fijar ${title}`)
const handle = (page: Page, title: string) => button(page, `Mover ${title}`)
const more = (page: Page, title: string) => button(page, `Más acciones para ${title}`)
const menu = (page: Page) => page.getByRole('dialog')
const up = (page: Page) => button(page, 'Subir una posición')
const down = (page: Page) => button(page, 'Bajar una posición')
const undo = (page: Page) => button(page, 'Deshacer')
const announced = (page: Page, text: string) => page.locator('[aria-live]').filter({ hasText: text })
const staleNotice = (page: Page) => page.getByText('La sesión había cambiado', { exact: true })
const unconfirmed = (page: Page) => page.getByText('No se ha confirmado el cambio', { exact: true })
const marks = (page: Page) =>
  page.locator('figure [data-curve="mark"]').allTextContents().then((all) => all.map((t) => t.trim()))
const marksFor = (count: number, warnings: number[] = [], gaps: number[] = []) =>
  Array.from({ length: count }, (_, i) => (gaps.includes(i) ? '?' : warnings.includes(i) ? '!' : ''))

/** The titles on the screen, in order, gaps left out. */
const titles = (page: Page) =>
  list(page)
    .getByRole('button', { name: /^Mover / })
    .evaluateAll((all) => all.map((b) => b.getAttribute('aria-label')!.replace('Mover ', '')))
const titlesOf = (set: SetDetail) => entries(set).flatMap((e) => (e.type === 'track' ? [e.title!] : []))
const shows = async (page: Page, set: SetDetail) => expect.poll(() => titles(page)).toEqual(titlesOf(set))

/** The focus is on something, not lost to the document. */
const focusKept = (page: Page) =>
  expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toMatch(/^(BODY|HTML)$/)

async function open(page: Page, prepare: (id: string) => Promise<unknown> = async () => {}) {
  await signIn(page.request)
  const id = await createSet(page.request)
  await flatten(id)
  await prepare(id)
  const set = await read(page.request, id)
  await page.goto(`/sesiones/${id}`)
  await shows(page, set)
  return { id, set, t: titlesOf(set) }
}

/** Every PATCH the page sends. */
function patches(page: Page) {
  const seen: unknown[] = []
  page.on('request', (r) => void (r.method() === 'PATCH' && seen.push(r.postDataJSON())))
  return seen
}

/** Removes a song the way the screen size offers: its button, or the menu. */
async function removeSong(page: Page, title: string) {
  if (mobile()) {
    await more(page, title).click()
    await button(page, 'Quitar de esta sesión').click()
  } else {
    await button(page, `Quitar ${title}`).click()
  }
}
async function fromMenu(page: Page, title: string, item: Locator) {
  await more(page, title).click()
  await item.click()
}

async function noOverflow(page: Page) {
  const over = await page.evaluate(() => {
    const width = document.documentElement.clientWidth
    const all = [...document.querySelectorAll<HTMLElement>('main *, dialog[open] *')]
    return {
      page: document.documentElement.scrollWidth - width,
      outside: all
        .filter((el) => !el.closest('.sr-only') && el.getBoundingClientRect().right > width + 1)
        .map((el) => el.tagName)
        .slice(0, 5),
      clipped: all
        .filter((el) => getComputedStyle(el).textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth)
        .map((el) => el.textContent?.slice(0, 30)),
    }
  })
  expect(over).toEqual({ page: 0, outside: [], clipped: [] })
}

test('1: pinning and unpinning stay after reload, by click and by keyboard', async ({ page }) => {
  const { id, t } = await open(page)
  await expect(pin(page, t[1]!)).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByText('Fijada', { exact: true })).toHaveCount(0)
  await pin(page, t[1]!).click()
  await expect(pin(page, t[1]!)).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('Fijada', { exact: true })).toHaveCount(1)
  await expect(page.getByText('Fijada', { exact: true })).toBeVisible()
  await focusKept(page)
  await noOverflow(page)
  await page.reload()
  await expect(pin(page, t[1]!)).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('Fijada', { exact: true })).toBeVisible()
  expect(entries(await read(page.request, id)).filter((e) => e.pinned).map((e) => e.title)).toEqual([t[1]])

  await pin(page, t[1]!).focus()
  await page.keyboard.press('Enter')
  await expect(pin(page, t[1]!)).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByText('Fijada', { exact: true })).toHaveCount(0)
  await page.reload()
  await expect(pin(page, t[1]!)).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByText('Fijada', { exact: true })).toHaveCount(0)
})

test('2: removing recalculates the list and the curve, and "Deshacer" puts it back', async ({ page }) => {
  const { id, t } = await open(page, (id) => change(id, 1, 'bpm = 132'))
  await expect.poll(() => marks(page)).toEqual(marksFor(15, [1, 2]))
  await expect(page.getByText('2 transiciones con aviso')).toBeVisible()
  await pin(page, t[1]!).click()
  await expect(pin(page, t[1]!)).toHaveAttribute('aria-pressed', 'true')
  const before = await read(page.request, id)

  await removeSong(page, t[1]!)
  await expect(page.getByText(`«${t[1]}» quitada`, { exact: true })).toBeVisible()
  await expect(page.getByText('Se han recalculado las transiciones.')).toBeVisible()
  await expect.poll(() => titles(page)).toEqual(t.filter((x) => x !== t[1]))
  await expect.poll(() => marks(page)).toEqual(marksFor(14))
  await expect(page.getByText(/transici(ón|ones) con aviso/)).toHaveCount(0)
  await expect(page.getByText('House, 56 min, 126 BPM.', { exact: false })).toBeVisible()
  await expect(page.getByText('House, 56 min, 126 BPM. 14 canciones.', { exact: false })).toBeVisible()
  await focusKept(page)
  await noOverflow(page)

  await undo(page).focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => titles(page)).toEqual(t)
  await expect.poll(() => marks(page)).toEqual(marksFor(15, [1, 2]))
  await expect(page.getByText('House, 60 min, 126 BPM.', { exact: false })).toBeVisible()
  await expect(pin(page, t[1]!)).toHaveAttribute('aria-pressed', 'true')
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
    await expect(handle(page, title)).toHaveCount(0)
    await focusKept(page)
  }
  await expect(page.getByText('Sin canciones en esta fase.')).toHaveCount(1)
  await expect(page.getByText('Sin canciones en esta fase.')).toBeVisible()
  await noOverflow(page)
  await undo(page).click()
  await expect(handle(page, last.at(-1)!)).toBeVisible()
  await expect.poll(() => titles(page)).toEqual(t.filter((x) => !last.slice(0, -1).includes(x)))
  expect(entries(await read(page.request, id))).toHaveLength(15 - last.length + 1)
})

test('2: the notice of a removal does not follow to another set', async ({ page }) => {
  const { t } = await open(page)
  await createSet(page.request, { name: 'Otra noche', allowRepeated: true })
  await removeSong(page, t[0]!)
  await expect(undo(page)).toBeVisible()
  await page.getByRole('link', { name: 'Sesiones', exact: true }).click()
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
  await fromMenu(page, edge, down(page))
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
  await fromMenu(page, edge, up(page))
  await expect.poll(async () => (await read(page.request, id)).phases[0]!.entries.map((e) => e.title)).toEqual([...t.slice(0, size - 2), edge, t[size - 2]])
  await shows(page, await read(page.request, id))
})

test('3: nothing moves past the first or the last place, and Escape closes the menu', async ({ page }) => {
  const { t } = await open(page)
  const sent = patches(page)
  for (const [title, item, other] of [[t[0]!, up, down], [t.at(-1)!, down, up]] as const) {
    await more(page, title).click()
    await expect(menu(page)).toBeVisible()
    await expect(other(page)).toBeEnabled()
    if (await item(page).count()) await expect(item(page)).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(menu(page)).toHaveCount(0)
    await expect(more(page, title)).toBeFocused()
  }
  expect(sent).toEqual([])
})

test('3: by keyboard: Enter grabs, arrows move, Enter drops, announced all along', async ({ page }) => {
  const { id, set, t } = await open(page, (id) => change(id, 1, 'bpm = 132'))
  const sent = patches(page)
  const size = set.phases[0]!.entries.length
  const title = t[1]!
  await handle(page, title).focus()
  await page.keyboard.press('Enter')
  await expect(handle(page, title)).toHaveAttribute('aria-pressed', 'true')
  await expect(announced(page, `${title} cogida.`)).toHaveCount(1)
  await page.keyboard.press('ArrowDown')
  await expect(announced(page, `${title}: posición 3 de ${size} en Calentamiento.`)).toHaveCount(1)
  await expect.poll(() => titles(page)).toEqual([t[0], t[2], title, ...t.slice(3)])
  await expect(handle(page, title)).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(announced(page, `en Subida.`)).toHaveCount(1)
  await expect(handle(page, title)).toBeFocused()
  expect(sent, 'nothing is saved while it is held').toEqual([])
  await page.keyboard.press('Enter')
  await expect(announced(page, `${title} movida: posición 2 de ${set.phases[1]!.entries.length + 1} en Subida.`)).toHaveCount(1)
  await expect(handle(page, title)).toHaveAttribute('aria-pressed', 'false')
  await expect(handle(page, title)).toBeFocused()
  expect(sent).toHaveLength(1)
  const now = await read(page.request, id)
  expect(now.phases[1]!.entries[1]!.title).toBe(title)
  expect(warned(now).length).toBeGreaterThan(0)
  await expect.poll(() => marks(page)).toEqual(marksFor(15, warned(now)))
  await page.reload()
  await shows(page, now)

  // And back up, a second move over the new revision.
  await handle(page, title).focus()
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
  await handle(page, t[1]!).focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Escape')
  await expect(announced(page, 'Movimiento cancelado.')).toHaveCount(1)
  await expect.poll(() => titles(page)).toEqual(t)
  await expect(handle(page, t[1]!)).toBeFocused()
  await expect(handle(page, t[1]!)).toHaveAttribute('aria-pressed', 'false')

  for (const [title, key] of [[t[0]!, 'ArrowUp'], [t.at(-1)!, 'ArrowDown']] as const) {
    await handle(page, title).focus()
    await page.keyboard.press('Enter')
    await page.keyboard.press(key)
    await page.keyboard.press(key)
    await expect.poll(() => titles(page)).toEqual(t)
    await page.keyboard.press('Enter')
    await expect(handle(page, title)).toHaveAttribute('aria-pressed', 'false')
  }
  expect(sent).toEqual([])
  expect(ids(await read(page.request, id))).toEqual(ids(set))

  // Tab away while holding it: the screen must end as the server has it, with nothing held.
  await handle(page, t[1]!).focus()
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
  await expect(page.getByText('Sin canciones en esta fase.')).toBeVisible()
  const title = set.phases[phase - 1]!.entries.at(-1)!.title!
  await handle(page, title).focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowDown')
  await expect(announced(page, `${title}: posición 1 de 1 en Cierre.`)).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await read(page.request, id)).phases[phase]!.entries.map((e) => e.title)).toEqual([title])
  await expect(page.getByText('Sin canciones en esta fase.')).toHaveCount(0)

  await fromMenu(page, title, up(page))
  await expect.poll(async () => (await read(page.request, id)).phases[phase]!.entries.length).toBe(0)
  await expect(page.getByText('Sin canciones en esta fase.')).toBeVisible()
  // It is now before the last one above: one place down, and one more to leave the phase.
  await fromMenu(page, title, down(page))
  await expect.poll(async () => (await read(page.request, id)).phases[phase - 1]!.entries.at(-1)!.title).toBe(title)
  await fromMenu(page, title, down(page))
  await expect.poll(async () => (await read(page.request, id)).phases[phase]!.entries.map((e) => e.title)).toEqual([title])
})

/** Drags with the mouse, or with a finger on the phone, from a handle onto the row of another. */
async function drag(page: Page, from: Locator, onto: Locator) {
  const row = page.locator('li').filter({ has: onto })
  const a = (await from.boundingBox())!
  const b = (await row.boundingBox())!
  const x = a.x + a.width / 2
  const start = a.y + a.height / 2
  const downwards = b.y > a.y
  // Past the middle of the target row, on the side it is coming to.
  const past = (box: { y: number; height: number }) => box.y + box.height * (downwards ? 0.75 : 0.25)
  const end = past(b)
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
  await settle((y) => touch('touchMove', y))
  await touch('touchEnd')
  await cdp.detach()
}

test('3: dragging by the handle, with mouse or finger, moves and recalculates, within and across phases', async ({ page }) => {
  // Both ends of each drag in sight, so that the page does not scroll meanwhile.
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 1800 })
  const { id, set, t } = await open(page, (id) => change(id, 1, 'bpm = 132'))
  const sent = patches(page)
  await drag(page, handle(page, t[1]!), handle(page, t[2]!))
  await expect.poll(() => titles(page)).toEqual([t[0], t[2], t[1], ...t.slice(3)])
  await expect.poll(() => marks(page)).toEqual(marksFor(15, [2, 3]))
  await expect.poll(() => sent.length).toBe(1)
  await expect.poll(async () => titlesOf(await read(page.request, id))).toEqual([t[0], t[2], t[1], ...t.slice(3)])

  // Across: up from the second phase into the first one.
  const from = set.phases[1]!.entries[1]!.title!
  const onto = set.phases[0]!.entries[0]!.title!
  await drag(page, handle(page, from), handle(page, onto))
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
    await expect(page.getByText('La hemos vuelto a cargar.', { exact: false })).toBeVisible()
    await shows(page, await read(page.request, id))
    await focusKept(page)
  }
  await elsewhere(0)
  await pin(page, t[1]!).click()
  await reloaded()
  expect(entries(await read(page.request, id)).filter((e) => e.pinned)).toEqual([])
  // The next change works, and the notice goes.
  await pin(page, t[1]!).click()
  await expect(pin(page, t[1]!)).toHaveAttribute('aria-pressed', 'true')
  await expect(staleNotice(page)).toHaveCount(0)

  await elsewhere(0)
  await removeSong(page, t[1]!)
  await reloaded()
  expect(entries(await read(page.request, id))).toHaveLength(15)
  await expect(undo(page)).toHaveCount(0)

  await elsewhere(0)
  await handle(page, set.phases[2]!.entries[0]!.title!).focus()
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
  await pin(page, t[0]!).click()
  await expect(page.getByText('No encontramos esta sesión')).toBeVisible()
})

test('4: stale and then unable to reload: says so, and works again afterwards', async ({ page }) => {
  const { id, set, t } = await open(page)
  await edit(page.request, id, entries(set)[0]!.id, { move: { phase: 1, index: 0 } })
  let cut = true
  await page.route(`**/api/sets/${id}`, (route) => (cut && route.request().method() === 'GET' ? route.abort('connectionfailed') : route.fallback()))
  await pin(page, t[1]!).click()
  await expect(staleNotice(page)).toBeVisible()
  await expect(page.getByText('ni se ha podido volver a cargar', { exact: false })).toBeVisible()
  cut = false
  await page.reload()
  await shows(page, await read(page.request, id))
  await pin(page, t[1]!).click()
  await expect(pin(page, t[1]!)).toHaveAttribute('aria-pressed', 'true')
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
    await pin(page, t[1]!).click()
    await expect(pin(page, t[1]!), failure).toHaveAttribute('aria-pressed', 'false')

    await handle(page, t[0]!).focus()
    await page.keyboard.press('Enter')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(unconfirmed(page), failure).toBeVisible()
    await expect.poll(() => titles(page), `${failure}: the move is not left on screen`).toEqual(t)
  }
  mode = 'go'
  await pin(page, t[1]!).click()
  await expect(pin(page, t[1]!)).toHaveAttribute('aria-pressed', 'true')
  await expect(unconfirmed(page)).toHaveCount(0)

  // Done by the server, answer lost.
  mode = 'lost'
  await removeSong(page, t[0]!)
  await expect(unconfirmed(page)).toBeVisible()
  expect(entries(await read(page.request, id))).toHaveLength(14)
  // The screen already shows what the server did, and the next change works.
  await expect.poll(() => titles(page)).toEqual(t.slice(1))
  mode = 'go'
  await pin(page, t[1]!).click()
  await expect(pin(page, t[1]!)).toHaveAttribute('aria-pressed', 'false')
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
  await pin(page, t[1]!).click()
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
  await expect(handle(page, t[1]!)).toBeVisible()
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
  await pin(page, t[0]!).click()
  await pin(page, t[0]!).click({ force: true })
  await pin(page, t[1]!).click({ force: true })
  await handle(page, t[2]!).focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  release()
  await expect(pin(page, t[0]!)).toHaveAttribute('aria-pressed', 'true')
  expect(sent).toHaveLength(1)
  await expect.poll(() => titles(page)).toEqual(t)
  await expect(staleNotice(page)).toHaveCount(0)
  await pin(page, t[1]!).click()
  await expect(pin(page, t[1]!)).toHaveAttribute('aria-pressed', 'true')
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
  await button(page, `More actions for ${t[0]}`).click()
  await button(page, 'Remove from this set').click()
  await expect(page.getByText(`“${t[0]}” removed`, { exact: true })).toBeVisible()
  await button(page, 'Undo').click()
  await expect(button(page, `Pin ${t[0]}`)).toBeVisible()
  await noOverflow(page)
})

/** What of the focused control of the list the notices above it cover, in pixels. */
const covered = (page: Page) =>
  page.evaluate(() => {
    const control = document.activeElement!
    if (!control.closest('li[data-entry]')) return 0
    const notices = document.querySelector('[data-notices]')!.getBoundingClientRect()
    return Math.max(0, Math.round(notices.bottom - control.getBoundingClientRect().top))
  })

test('the notices never cover the focused control of a row', async ({ page }) => {
  const { id, t } = await open(page)
  await removeSong(page, t[0]!)
  await expect(undo(page)).toBeFocused()
  // Also with two notices stacked.
  await page.route(`**/api/sets/${id}/entries/*`, (route) => route.abort('connectionfailed'))
  await pin(page, t[1]!).click()
  await expect(unconfirmed(page)).toBeVisible()
  await page.unroute(`**/api/sets/${id}/entries/*`)

  // Backwards with Shift+Tab, from far down the list.
  await handle(page, t[7]!).focus()
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press('Shift+Tab')
    expect(await covered(page), `after ${i + 1} Shift+Tab`).toBe(0)
  }

  // Up with the arrows, to the top of the list.
  await handle(page, t[7]!).focus()
  await page.keyboard.press('Enter')
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('ArrowUp')
    await expect(handle(page, t[7]!)).toBeFocused()
    expect(await covered(page), `after ${i + 1} ArrowUp`).toBe(0)
  }
  await page.keyboard.press('Escape')
})

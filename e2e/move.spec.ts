// Acceptance criteria of the visual refresh, slice 14: moving a track pins it and can be undone.
import type { Page } from '@playwright/test'
import { expect, signIn, sql, test } from './helpers'
import {
  createSet, detailOf, entries, flatten, focusHandle, fromMenu, ids, marks, moreActions, moveHandle, openMore, openPhaseOf,
  openSet, read, titles, titlesOf, change, type SetDetail,
} from './set-edit'

const SHOTS = process.env.SHOTS_DIR ?? 'e2e/.screens'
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
})
test.afterEach(() => expect(problems).toEqual([]))

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const toast = (page: Page) => page.locator('[data-toast]:not([inert])')
const undo = (page: Page) => toast(page).getByRole('button', { name: 'Deshacer', exact: true })
const announced = (page: Page, text: string) => page.locator('[aria-live]').filter({ hasText: text })
const dialog = (page: Page) => page.getByRole('dialog')

async function open(page: Page, prepare: (id: string) => Promise<unknown> = async () => {}) {
  // The notification leaves after 5 s: the clock of the page only moves when told, after loading.
  const { id, set } = await openSet(page, prepare)
  await expect.poll(() => titles(page)).toEqual(titlesOf(set))
  return { id, set, t: titlesOf(set) }
}

function patches(page: Page) {
  const seen: unknown[] = []
  page.on('request', (r) => void (r.method() === 'PATCH' && seen.push(r.postDataJSON())))
  return seen
}

/** Keeps the notification on screen: under the pointer or with the focus its time stops. */
const keep = (page: Page) => undo(page).focus()

/** Order, phase and pin mark, which is all a move and its undoing may touch. */
const shape = (set: SetDetail) => set.phases.map((p) => p.entries.map((e) => [e.id, !!e.pinned]))
const pinnedTitles = (set: SetDetail) => entries(set).filter((e) => e.pinned).map((e) => e.title)

/** The "Fijada" mark of the row of a song. */
const mark = (page: Page, title: string) =>
  page.locator('li[data-entry]').filter({ has: moveHandle(page, title) }).getByText('Fijada', { exact: true }).and(page.locator(':not([data-detail] *)'))

/** The row is marked, and the mark is in sight: on a phone with the song open, on its detail. */
async function expectMarked(page: Page, title: string) {
  await expect(mark(page, title)).toHaveCount(1)
  const onDetail = page.viewportSize()!.width < 1024 && (await detailOf(page, title).isVisible())
  await expect(onDetail ? detailOf(page, title).getByText('Fijada', { exact: true }) : mark(page, title)).toBeVisible()
}

/** Every number drawn from the set: phase heads, curve, summary and panel. Not the rows themselves. */
const figures = (page: Page) =>
  page.evaluate(() => {
    const text = (e: Element) => e.textContent!.replace(/\s+/g, ' ').trim()
    const outside = document.querySelector('main')!.cloneNode(true) as HTMLElement
    outside.querySelectorAll('[data-phase-card], [aria-live], dialog, [data-tooltip]').forEach((e) => e.remove())
    return {
      outside: text(outside),
      heads: [...document.querySelectorAll('[data-phase-head]')].map((head) =>
        (text(head).match(/\d+ (min|canciones|canción)/g) ?? []).join(' '),
      ),
      curve: [...document.querySelectorAll('figure polyline, figure rect, figure [data-curve="striped"]')].map((e) =>
        ['points', 'x', 'y', 'height', 'class', 'style'].map((name) => e.getAttribute(name)).join(),
      ),
      marks: [...document.querySelectorAll('figure [data-curve="mark"]')].map(text),
    }
  })

async function menuMove(page: Page, title: string, item: string) {
  await fromMenu(page, title, button(page, item))
}

/** Through the dialog of "Mover a otra fase", with the pointer. */
async function toPhase(page: Page, title: string, phase: RegExp, where: 'Al principio' | 'Al final') {
  await fromMenu(page, title, button(page, 'Mover a otra fase'))
  await dialog(page).getByRole('radio', { name: phase }).check()
  await dialog(page).getByLabel('Posición').selectOption({ label: where })
  await dialog(page).getByRole('button', { name: 'Mover', exact: true }).click()
}

test('14: "Bajar" pins, says so, and "Deshacer" puts back order and mark, by keyboard', async ({ page }) => {
  const { id, t } = await open(page)
  const before = await read(page.request, id)
  await menuMove(page, t[0]!, 'Bajar una posición')
  await expect(toast(page)).toContainText('Movida a la posición 2. Queda fijada.')
  await expectMarked(page, t[0]!)
  expect(pinnedTitles(await read(page.request, id))).toEqual([t[0]])
  await undo(page).focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => titles(page)).toEqual(t)
  await expect(announced(page, `Movimiento deshecho. ${t[0]} vuelve a Calentamiento, posición 1, sin fijar.`)).toHaveCount(1)
  await expect(mark(page, t[0]!)).toHaveCount(0)
  // On a phone the song stays open in the place of its row: the focus goes to its title.
  await expect(page.viewportSize()!.width < 1024
    ? detailOf(page, t[0]!).getByRole('heading', { name: t[0]! })
    : moveHandle(page, t[0]!)).toBeFocused()
  expect(shape(await read(page.request, id))).toEqual(shape(before))
  await expect(undo(page)).toHaveCount(0)
})

test('14: undoing the move of a track that was pinned leaves it pinned', async ({ page }) => {
  const { id, set, t } = await open(page, (id) => change(id, 0, 'pinned = true'))
  const before = await read(page.request, id)
  await toPhase(page, t[0]!, /Subida/, 'Al final')
  await expect(toast(page)).toContainText('Movida a Subida. Queda fijada.')
  const moved = await read(page.request, id)
  expect(moved.phases[1]!.entries.at(-1)).toMatchObject({ title: t[0], pinned: true })
  expect(moved.phases[0]!.entries).toHaveLength(set.phases[0]!.entries.length - 1)
  await undo(page).click()
  await expect(announced(page, `vuelve a Calentamiento, posición 1, fijada como estaba.`)).toHaveCount(1)
  await openPhaseOf(page, t[0]!)
  await expectMarked(page, t[0]!)
  expect(shape(await read(page.request, id))).toEqual(shape(before))
})

test('14: by keyboard across phases, it pins and undoes; dropping it where it was does neither', async ({ page }) => {
  const { id, set, t } = await open(page)
  const before = await read(page.request, id)
  const sent = patches(page)
  const last = t[set.phases[0]!.entries.length - 1]!

  await focusHandle(page, last)
  for (const key of ['Enter', 'ArrowUp', 'ArrowDown', 'Enter']) await page.keyboard.press(key)
  await expect(moveHandle(page, last)).toHaveAttribute('aria-pressed', 'false')
  await focusHandle(page, t[0]!)
  for (const key of ['Space', 'ArrowDown', 'ArrowUp', 'Space']) await page.keyboard.press(key)
  await expect(moveHandle(page, t[0]!)).toHaveAttribute('aria-pressed', 'false')
  expect(sent).toEqual([])
  await expect(page.locator('[data-toast]')).toHaveCount(0)
  await expect(mark(page, t[0]!)).toHaveCount(0)

  await focusHandle(page, last)
  for (const key of ['Enter', 'ArrowDown', 'Enter']) await page.keyboard.press(key)
  await expect(toast(page)).toContainText('Movida a Subida. Queda fijada.')
  await expectMarked(page, last)
  expect(pinnedTitles(await read(page.request, id))).toEqual([last])
  await keep(page)
  await page.keyboard.press('Enter')
  await expect.poll(async () => shape(await read(page.request, id))).toEqual(shape(before))
  await expect(moveHandle(page, last)).toBeFocused()
  await expect(mark(page, last)).toHaveCount(0)
})

test('14: dropping on a closed phase with the mouse pins and can be undone; a drop in place does nothing', async ({ page }) => {
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 1800 })
  const { id, t } = await open(page)
  const before = await read(page.request, id)
  const sent = patches(page)
  const from = (await moveHandle(page, t[0]!).boundingBox())!
  const [x, y] = [from.x + from.width / 2, from.y + from.height / 2]
  // Picked up, moved a little and left on its own place.
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y + 12, { steps: 4 })
  await page.mouse.move(x, y, { steps: 4 })
  await page.mouse.up()
  await expect(page.locator('.drag-hole, .drag-copy')).toHaveCount(0)

  const head = page.locator('[data-phase-card="1"] [data-phase-head]')
  await expect(head).toHaveAttribute('aria-expanded', 'false')
  const b = (await head.boundingBox())!
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 4 })
  await page.mouse.up()
  await expect(toast(page)).toContainText('Movida a Subida. Queda fijada.')
  // Only the second drag was sent.
  expect(sent).toHaveLength(1)
  expect(pinnedTitles(await read(page.request, id))).toEqual([t[0]])
  await undo(page).click()
  await expect.poll(async () => shape(await read(page.request, id))).toEqual(shape(before))
  await expect.poll(() => titles(page)).toEqual(t)
})

test('14: while held, with the keyboard or the mouse, no number, curve or summary changes', async ({ page }) => {
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 1800 })
  // A jump next to the first track: moving it changes warnings, marks and curve.
  const { id, set, t } = await open(page, async (id) => {
    await flatten(id)
    await change(id, 1, 'bpm = 132')
  })
  const sent = patches(page)
  await expect.poll(() => marks(page)).toContain('!')
  const still = await figures(page)

  const last = t[set.phases[0]!.entries.length - 1]!
  await focusHandle(page, t[1]!)
  await page.keyboard.press('Enter')
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown')
  await expect(announced(page, 'en Subida.')).toHaveCount(1)
  expect(await figures(page), 'held with the keyboard').toEqual(still)
  await page.keyboard.press('Escape')
  await expect.poll(() => figures(page)).toEqual(still)

  await openPhaseOf(page, last)
  const from = (await moveHandle(page, t[1]!).boundingBox())!
  const head = page.locator('[data-phase-card="1"] [data-phase-head]')
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  // Held over the closed card until it opens: a pixel apart each time.
  let tick = 0
  await expect(async () => {
    const b = (await head.boundingBox())!
    await page.mouse.move(b.x + b.width / 2 + (tick++ % 2), b.y + b.height / 2)
    await expect(head).toHaveAttribute('aria-expanded', 'true', { timeout: 100 })
  }).toPass()
  await expect(page.locator('.drag-hole')).toHaveCount(1)
  expect(await figures(page), 'held with the mouse over another phase').toEqual(still)
  expect(sent).toEqual([])
  await page.mouse.up()
  await expect.poll(() => sent.length).toBe(1)
  await expect.poll(() => figures(page)).not.toEqual(still)
  expect(shape(await read(page.request, id))[1]!.some(([, pinned]) => pinned)).toBe(true)
})

test('14: the dialog offers the other phases, with their songs, and by keyboard moves to start or end', async ({ page }) => {
  const { id, set, t } = await open(page)
  const sent = patches(page)
  const openIt = async () => {
    await (await openMore(page, t[0]!)).focus()
    await page.keyboard.press('Enter')
    await button(page, 'Mover a otra fase').focus()
    await page.keyboard.press('Enter')
    await expect(dialog(page)).toHaveCount(1)
    await expect(dialog(page)).toContainText(`Mover «${t[0]}»`)
  }
  await openIt()
  const radios = dialog(page).getByRole('radio')
  await expect(radios).toHaveCount(set.phases.length - 1)
  await expect(dialog(page).getByRole('radio', { name: /Calentamiento/ })).toHaveCount(0)
  await expect(radios.first()).toBeChecked()
  await expect(dialog(page)).toContainText(`${set.phases[1]!.entries.length} canciones`)

  for (const way of ['Escape', 'Cancelar', 'Cerrar']) {
    if (way === 'Escape') await page.keyboard.press('Escape')
    else {
      await dialog(page).getByRole('button', { name: way, exact: true }).focus()
      await page.keyboard.press('Enter')
    }
    await expect(dialog(page), way).toHaveCount(0)
    await expect(moreActions(page, t[0]!), way).toBeFocused()
    await openIt()
  }
  expect(sent).toEqual([])

  // Arrows choose the phase, Tab reaches the position and the buttons, all with the focus in sight.
  await radios.first().focus()
  await page.keyboard.press('ArrowDown')
  await expect(radios.nth(1)).toBeChecked()
  const ring = () =>
    page.evaluate(() => {
      const s = getComputedStyle(document.activeElement!)
      return (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none'
    })
  expect(await ring(), 'radio').toBe(true)
  await page.keyboard.press('Tab')
  const select = dialog(page).getByLabel('Posición')
  await expect(select).toBeFocused()
  expect(await ring(), 'select').toBe(true)
  await select.selectOption({ label: 'Al final' })
  await page.keyboard.press('Tab')
  const confirm = dialog(page).getByRole('button', { name: 'Mover', exact: true })
  await expect(confirm).toBeFocused()
  expect(await ring(), 'confirm').toBe(true)
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(toast(page)).toContainText(`Movida a Reconocibles. Queda fijada.`)
  await expect(moreActions(page, t[0]!)).toBeFocused()
  expect((await read(page.request, id)).phases[2]!.entries.at(-1)).toMatchObject({ title: t[0], pinned: true })
  expect(sent).toHaveLength(1)

  // It opens again on the first of the others and at the start, whatever was chosen before.
  await button(page, `Más acciones para ${t[0]}`).click()
  await button(page, 'Mover a otra fase').click()
  await expect(dialog(page).getByRole('radio').first()).toBeChecked()
  await expect(dialog(page).getByLabel('Posición')).toHaveValue('start')
  await dialog(page).getByRole('button', { name: 'Mover', exact: true }).click()
  await expect(toast(page)).toContainText('Movida a Calentamiento. Queda fijada.')
  expect((await read(page.request, id)).phases[0]!.entries[0]!.title).toBe(t[0])
})

test('14: at the ends of a phase the menu names the one it goes into, and into an empty one too', async ({ page }) => {
  const { id, set, t } = await open(page)
  const size = set.phases[0]!.entries.length
  await (await openMore(page, t[size - 1]!)).click()
  await expect(button(page, 'Bajar a Subida')).toBeEnabled()
  await expect(button(page, 'Subir una posición')).toBeEnabled()
  await page.keyboard.press('Escape')
  await (await openMore(page, t[size]!)).click()
  await expect(button(page, 'Subir a Calentamiento')).toBeEnabled()
  await page.keyboard.press('Escape')
  await (await openMore(page, t[0]!)).click()
  await expect(button(page, 'Subir una posición')).toHaveAttribute('aria-disabled', 'true')
  await page.keyboard.press('Escape')

  await sql(`update set_tracks set removed = true where set_id = '${id}' and phase_position = 1`)
  await page.reload()
  await toPhase(page, t[0]!, /Subida/, 'Al final')
  await expect.poll(async () => (await read(page.request, id)).phases[1]!.entries.map((e) => e.title)).toEqual([t[0]])
})

test('14: a move that fails is told, pins nothing and offers no undo', async ({ page }) => {
  const { id, t } = await open(page)
  const before = await read(page.request, id)
  await page.route(`**/api/sets/${id}/entries/*`, (route) =>
    route.request().method() === 'PATCH' ? route.abort('connectionfailed') : route.fallback())
  await toPhase(page, t[0]!, /Subida/, 'Al principio')
  await expect(toast(page)).toContainText('No se ha confirmado el cambio')
  await expect(undo(page)).toHaveCount(0)
  await openPhaseOf(page, t[0]!)
  await expect(mark(page, t[0]!)).toHaveCount(0)
  expect(await read(page.request, id)).toEqual(before)
})

test('14: a change made while a move is on its way does not send a second one', async ({ page }) => {
  const { id, t } = await open(page)
  const sent = patches(page)
  let release!: () => void
  const held = new Promise<void>((done) => (release = done))
  await page.route(`**/api/sets/${id}/entries/*`, async (route) => {
    await held
    await route.fallback()
  })
  await toPhase(page, t[0]!, /Subida/, 'Al principio')
  await expect.poll(() => sent.length).toBe(1)
  await (await openMore(page, t[0]!)).click({ force: true })
  await expect(dialog(page)).toHaveCount(0)
  release()
  await expect(toast(page)).toContainText('Movida a Subida. Queda fijada.')
  expect(sent).toHaveLength(1)
})

test('14: in English', async ({ page }) => {
  await signIn(page.request)
  const id = await createSet(page.request)
  await flatten(id)
  const t = titlesOf(await read(page.request, id))
  await page.goto(`/sesiones/${id}`)
  await page.evaluate(() => localStorage.setItem('setcraft.locale', 'en'))
  await page.reload()
  await (await openMore(page, t[0]!, 'en')).click()
  await button(page, 'Move to another phase').click()
  await expect(dialog(page)).toContainText(`Move “${t[0]}”`)
  await expect(dialog(page).getByRole('group', { name: 'To phase' })).toBeVisible()
  await dialog(page).getByLabel('Position').selectOption({ label: 'At the end' })
  await expect(dialog(page).getByRole('button', { name: 'Cancel', exact: true })).toBeVisible()
  await dialog(page).getByRole('button', { name: 'Move', exact: true }).click()
  await expect(toast(page)).toContainText('Moved to Build-up. It stays pinned.')
  await toast(page).getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(announced(page, `Move undone. ${t[0]} goes back to Warm-up, place 1, not pinned.`)).toHaveCount(1)
})

/** What of the dialog or the notification breaks the layout rules. */
const audit = (page: Page, selector: string) =>
  page.evaluate((selector) => {
    const bad: string[] = []
    const root = document.documentElement
    if (root.scrollWidth > root.clientWidth) bad.push(`page ${root.scrollWidth - root.clientWidth}px`)
    const box = document.querySelector(selector)!
    const at = box.getBoundingClientRect()
    if (at.left < 0 || at.right > root.clientWidth + 0.5 || at.top < -0.5 || at.bottom > window.innerHeight + 0.5) bad.push('out of screen')
    for (const e of [box, ...box.querySelectorAll<HTMLElement>('*')]) {
      if (e.closest('.sr-only, svg, option') || !e.checkVisibility()) continue
      const s = getComputedStyle(e)
      if (s.textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth) bad.push('ellipsis')
      if (s.display !== 'inline' && !e.matches('select') && e.scrollWidth > e.clientWidth + 1) bad.push(`${e.tagName} wider`)
      if (e.matches('button, select, a, input')) {
        const r = (e.matches('[type=radio]') ? e.closest('label')! : e).getBoundingClientRect()
        if (r.width < 43.5 || r.height < 43.5) bad.push(`${e.tagName} ${Math.round(r.width)}x${Math.round(r.height)}`)
      }
    }
    for (const e of document.querySelectorAll('*')) {
      for (const pseudo of ['', '::before', '::after', '::backdrop']) {
        const filter = getComputedStyle(e, pseudo || null).backdropFilter
        if (document.documentElement.dataset.glass === 'off' && filter && filter !== 'none') bad.push(`blur ${e.tagName}${pseudo}`)
      }
    }
    return bad
  }, selector)

for (const scheme of ['light', 'dark'] as const) {
  test(`14: dialog and notification at the four sizes, ${scheme}, with and without transparencies`, async ({ page }) => {
    test.skip(test.info().project.name !== 'desktop', 'the sizes are set here: once is enough')
    test.setTimeout(60_000)
    await page.emulateMedia({ colorScheme: scheme })
    const { t } = await open(page)
    for (const size of SIZES) {
      await page.setViewportSize(size)
      const shot = [375, 1280].includes(size.width)
      for (const glass of ['on', 'off']) {
        await page.evaluate((glass) => (document.documentElement.dataset.glass = glass), glass)
        const where = `${size.width}x${size.height} glass ${glass}`
        await fromMenu(page, t[0]!, button(page, 'Mover a otra fase'))
        await expect(dialog(page)).toBeVisible()
        await expect.poll(() => dialog(page).evaluate((e) => e.getAnimations({ subtree: true }).length)).toBe(0)
        expect(await audit(page, 'dialog[open]'), where).toEqual([])
        if (shot && glass === 'on') await page.screenshot({ path: `${SHOTS}/move-dialog-${scheme}-${size.width}.png` })
        await dialog(page).getByRole('button', { name: 'Mover', exact: true }).click()
        await expect(toast(page)).toContainText('Movida a Subida. Queda fijada.')
        await keep(page)
        // Its first frame has no animation yet, and is drawn 12px higher.
        await expect(toast(page)).not.toHaveClass(/toast-enter/)
        await expect.poll(() => toast(page).evaluate((e) => e.getAnimations().length)).toBe(0)
        expect(await audit(page, '[data-toast]:not([inert])'), where).toEqual([])
        if (shot && glass === 'on') await page.screenshot({ path: `${SHOTS}/move-toast-${scheme}-${size.width}.png` })
        await undo(page).click()
        await expect.poll(() => titles(page)).toEqual(t)
      }
    }
  })
}

test('14: with reduced motion the dialog does not move', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const { t } = await open(page)
  await fromMenu(page, t[0]!, button(page, 'Mover a otra fase'))
  await expect(dialog(page)).toBeVisible()
  expect(
    await dialog(page).evaluate((d) =>
      [d, ...d.querySelectorAll('*')]
        .filter((e) => {
          const s = getComputedStyle(e)
          return s.animationName !== 'none' || parseFloat(s.transitionDuration) > 0.001
        })
        .map((e) => e.tagName),
    ),
  ).toEqual([])
})

test('14: the order of the entries is all there is to a move', async ({ page }) => {
  // Nothing lost or repeated after a run of moves by the three ways.
  const { id, t } = await open(page)
  const all = ids(await read(page.request, id)).flat().sort()
  await menuMove(page, t[0]!, 'Bajar una posición')
  await expect.poll(async () => titlesOf(await read(page.request, id))[1]).toBe(t[0])
  await toPhase(page, t[0]!, /Cierre/, 'Al final')
  await expect.poll(async () => titlesOf(await read(page.request, id)).at(-1)).toBe(t[0])
  expect(ids(await read(page.request, id)).flat().sort()).toEqual(all)
})

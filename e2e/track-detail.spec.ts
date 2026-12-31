// Acceptance criteria of the track detail on the set screen (slice 11).
import type { Page, Route } from '@playwright/test'
import { expect, live, sql, test, setAction } from './helpers'
import {
  change, detailOf, entries, inRows, makeGap, moreActions, openButton, openDetail, openPhaseOf, openSet, pinButton, read, titlesOf,
} from './set-edit'

const SHOTS = process.env.SHOTS_DIR ?? 'e2e/.screens'
const PHONE = { width: 375, height: 667 }
const LAPTOP = { width: 1280, height: 800 }
const SIZES = [PHONE, { width: 390, height: 844 }, LAPTOP, { width: 1440, height: 900 }]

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

/** The tests that set their own window size run once. */
const once = () => test.skip(test.info().project.name !== 'desktop', 'sets its own sizes: once is enough')

async function open(page: Page, prepare: (id: string) => Promise<unknown> = async () => {}) {
  const { id, set } = await openSet(page, prepare)
  const t = titlesOf(set)
  await expect(openButton(page, t[0]!)).toBeVisible()
  return { id, set, t }
}

const toast = (page: Page) => page.locator('[data-toast]:not([inert])')
const anyDetail = (page: Page) => page.getByRole('article')

/** Holds every PATCH until released, and then lets it pass or cuts it. */
async function holdPatches(page: Page, id: string) {
  const sent: unknown[] = []
  let release!: (fail?: boolean) => void
  const held = new Promise<boolean>((done) => (release = (fail = false) => done(fail)))
  const url = `**/api/sets/${id}/entries/*`
  await page.route(url, async (route: Route) => {
    if (route.request().method() !== 'PATCH') return route.fallback()
    sent.push(route.request().postDataJSON())
    if (await held) await route.abort('connectionfailed')
    else await route.fallback()
  })
  return { sent, release, off: () => page.unroute(url) }
}

/** Marks the nodes on screen, to tell later whether they are still the same ones. */
const markNodes = (page: Page) =>
  page.evaluate(() => {
    const nodes = [...document.querySelectorAll('li[data-entry], [data-detail], [data-detail] [data-action]')]
    for (const node of nodes) (node as Element & { kept?: boolean }).kept = true
    return nodes.length
  })

/** What must not change when pinning: the nodes, the scroll of the page and of the column, the focus. */
const still = (page: Page) =>
  page.evaluate(() => {
    const nodes = [...document.querySelectorAll('li[data-entry], [data-detail], [data-detail] [data-action]')]
    // The box of the column that scrolls, when it has to.
    let column = document.querySelector('[data-detail]')!.parentElement!
    while (!/auto|scroll/.test(getComputedStyle(column).overflowY) && column !== document.body) column = column.parentElement!
    return {
      kept: nodes.filter((n) => (n as Element & { kept?: boolean }).kept).length,
      all: nodes.length,
      page: window.scrollY,
      column: column.scrollTop,
      scroller: column.tagName,
      focus: document.activeElement?.getAttribute('data-action'),
      top: Math.round(document.querySelector('[data-detail] [data-action="pin"]')!.getBoundingClientRect().top),
    }
  })

for (const size of SIZES) {
  test(`pinning keeps the detail, the list, the scroll and the focus at ${size.width}x${size.height}`, async ({ page }) => {
    once()
    await page.setViewportSize(size)
    const { id, t } = await open(page)
    const pin = await pinButton(page, t[6]!)
    await pin.focus()
    // On a phone the page scrolls smoothly to what was opened: wait for it to stop.
    await page.evaluate(() => new Promise<void>((done) => {
      let last = -1, frames = 0
      const tick = () => {
        frames = window.scrollY === last ? frames + 1 : 0
        last = window.scrollY
        if (frames > 20) done()
        else requestAnimationFrame(tick)
      }
      tick()
    }))
    const count = await markNodes(page)
    const before = await still(page)
    // Below 64rem the detail is in the list, which the page scrolls.
    expect(before).toMatchObject({ kept: count, all: count, focus: 'pin', scroller: size.width < 1024 ? 'BODY' : 'DIV' })
    const patches = await holdPatches(page, id)

    await page.keyboard.press('Space')
    await expect.poll(() => patches.sent.length).toBe(1)
    await expect(pin).toHaveAttribute('aria-disabled', 'true')
    expect(await still(page), 'while the answer is late').toEqual(before)
    // Nothing else is sent while it waits.
    await page.keyboard.press('Space')
    await page.keyboard.press('Enter')
    patches.release()
    await expect(pin).toHaveAttribute('aria-checked', 'true')
    await expect(pin).not.toHaveAttribute('aria-disabled', 'true')
    await expect(inRows(page, 'Fijada')).toHaveCount(1)
    await expect(detailOf(page, t[6]!).getByText('Fijada', { exact: true })).toBeVisible()
    expect(patches.sent).toHaveLength(1)
    expect(await still(page), 'after the answer').toEqual(before)
    await patches.off()

    // And a failed one: the switch goes back to what is saved.
    const failing = await holdPatches(page, id)
    await page.keyboard.press('Space')
    await expect.poll(() => failing.sent.length).toBe(1)
    failing.release(true)
    await expect(toast(page)).toContainText('No se ha confirmado el cambio')
    await expect(pin).toHaveAttribute('aria-checked', 'true')
    await expect(pin).not.toHaveAttribute('aria-disabled', 'true')
    const after = await still(page)
    expect({ ...after, focus: null }, 'after a failure').toEqual({ ...before, focus: null })
    expect(entries(await read(page.request, id)).filter((e) => e.pinned).map((e) => e.title)).toEqual([t[6]])
    await failing.off()
    await pin.click()
    await expect(pin).toHaveAttribute('aria-checked', 'false')
  })
}

for (const fail of [false, true]) {
  test(`opening another track while a pin ${fail ? 'fails' : 'is pending'} leaves each with its own state`, async ({ page }) => {
    const { id, t } = await open(page)
    const pin = await pinButton(page, t[1]!)
    const patches = await holdPatches(page, id)
    await pin.click()
    await expect.poll(() => patches.sent.length).toBe(1)
    const other = await pinButton(page, t[2]!)
    await expect(anyDetail(page)).toHaveCount(1)
    await expect(other).toHaveAttribute('aria-checked', 'false')
    await expect(other).toHaveAttribute('aria-disabled', 'true')
    await other.click({ force: true })
    await detailOf(page, t[2]!).getByRole('button', { name: 'Alternativas', exact: true }).click({ force: true })
    await moreActions(page, t[2]!).click({ force: true })
    await expect(page.getByRole('dialog')).toHaveCount(0)
    patches.release(fail)
    await expect(other).not.toHaveAttribute('aria-disabled', 'true')
    await expect(detailOf(page, t[2]!)).toBeVisible()
    await expect(other).toHaveAttribute('aria-checked', 'false')
    await expect(inRows(page, 'Fijada')).toHaveCount(fail ? 0 : 1)
    if (!fail) await expect(page.locator('li[data-entry]').filter({ has: openButton(page, t[1]!) })).toContainText('Fijada')
    else await expect(toast(page)).toContainText('No se ha confirmado el cambio')
    expect(patches.sent).toHaveLength(1)
  })
}

test('the close button has no destructive action beside it: remove and ban are in "Más acciones"', async ({ page }) => {
  const { t } = await open(page)
  const detail = await openDetail(page, t[1]!)
  // On a phone the cross is in the head of the phase.
  await expect(page.getByRole('button', { name: 'Cerrar la canción' })).toBeVisible()
  await expect(detail.getByRole('button', { name: /Quitar|Vetar/ })).toHaveCount(0)
  const row = page.locator('li[data-entry] [data-action="open"]').first().locator('xpath=../..')
  await expect(row.getByRole('button', { name: /^(Fijar|Quitar|Alternativas|Más acciones)/ })).toHaveCount(0)
  await moreActions(page, t[1]!).click()
  const menu = page.getByRole('dialog')
  for (const name of ['Corregir BPM y tonalidad', 'Subir una posición', 'Bajar una posición', 'Quitar de esta sesión', 'Vetar canción o artista'])
    await expect(menu.getByRole('button', { name, exact: true })).toBeVisible()
})

test('removing from the detail closes it, and undoing does not open it again', async ({ page }) => {
  const { t } = await open(page)
  await openDetail(page, t[1]!)
  await moreActions(page, t[1]!).click()
  await page.getByRole('button', { name: 'Quitar de esta sesión' }).click()
  await expect(anyDetail(page)).toHaveCount(0)
  await expect(openButton(page, t[1]!)).toHaveCount(0)
  const undo = live(page, page.getByRole('button', { name: 'Deshacer', exact: true }))
  await expect(undo).toBeFocused()
  await undo.press('Enter')
  await expect(openButton(page, t[1]!)).toBeFocused()
  await expect(openButton(page, t[1]!)).toHaveAttribute('aria-expanded', 'false')
  await expect(anyDetail(page)).toHaveCount(0)
})

test('regenerating with a detail open never leaves the detail of a song that is gone', async ({ page }) => {
  const { id, set, t } = await open(page)
  await openDetail(page, t[1]!)
  await setAction(page, 'Regenerar lo no fijado')
  await page.getByRole('dialog').getByRole('button', { name: 'Regenerar', exact: true }).click()
  await expect.poll(async () => (await read(page.request, id)).revision).toBe(set.revision + 1)
  await expect(page.locator('[aria-live]').filter({ hasText: 'Canciones cambiadas.' })).toHaveCount(1)
  const now = titlesOf(await read(page.request, id))
  await expect.poll(() => page.locator('li[data-entry] [data-action="open"]').count()).toBe(now.length)
  const shown = await anyDetail(page).evaluateAll((all) => all.map((a) => a.querySelector('h2')!.textContent!.trim()))
  const expanded = await page
    .locator('[data-action="open"][aria-expanded="true"]')
    .evaluateAll((all) => all.map((b) => b.querySelector('[data-title]')!.textContent!.trim()))
  expect(shown).toEqual(expanded)
  expect(shown.filter((title) => !now.includes(title))).toEqual([])
})

test('arrows step through the tracks, Escape closes and the focus returns to the row', async ({ page }) => {
  const { t } = await open(page)
  await openButton(page, t[0]!).focus()
  await page.keyboard.press('Enter')
  const heading = (title: string) => detailOf(page, title).getByRole('heading', { name: title })
  await expect(heading(t[0]!)).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(heading(t[0]!)).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(heading(t[1]!)).toBeFocused()
  await expect(anyDetail(page)).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(anyDetail(page)).toHaveCount(0)
  await expect(openButton(page, t[1]!)).toBeFocused()
  await openPhaseOf(page, t.at(-1)!)
  await openButton(page, t.at(-1)!).press('Enter')
  await page.keyboard.press('ArrowRight')
  await expect(heading(t.at(-1)!)).toBeFocused()
  await page.getByRole('button', { name: 'Cerrar la canción' }).press('Enter')
  await expect(openButton(page, t.at(-1)!)).toBeFocused()
})

test('crossing the breakpoint keeps the detail of the same track and the focus', async ({ page }) => {
  once()
  await page.setViewportSize(LAPTOP)
  const { t } = await open(page)
  const pin = await pinButton(page, t[3]!)
  await pin.focus()
  for (const size of [PHONE, LAPTOP]) {
    await page.setViewportSize(size)
    await expect(anyDetail(page)).toHaveCount(1)
    await expect(detailOf(page, t[3]!)).toBeVisible()
    // It moves a moment after the resize: wait for it, it is visible in both places.
    await expect.poll(() => detailOf(page, t[3]!).evaluate((a) => !!a.closest('li[data-entry]'))).toBe(size === PHONE)
    await expect.soft(pin, `focus at ${size.width}`).toBeFocused()
  }
})

test('a track without BPM, key or energy says so', async ({ page }) => {
  const { t } = await open(page, async (id) => {
    await change(id, 1, 'bpm = null, camelot = null')
    await sql(`update tracks set energy = null where spotify_id = (select track_id from set_tracks where set_id = '${id}'
      order by position offset 1 limit 1)`)
  })
  const detail = await openDetail(page, t[1]!)
  await expect(detail.getByRole('definition')).toHaveText([/^\?\s*sin datos$/, /^\?\s*sin datos$/, /^\?\s*sin datos$/])
  for (const unknown of await detail.getByText('?', { exact: true }).all()) await expect(unknown).toBeVisible()
})

/** Controls of the open detail and of its row that are under 44px. */
const small = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('[data-detail] button, [data-detail] a, li[data-entry] button, li[data-entry] a')]
      .map((el) => ({ name: el.getAttribute('aria-label') ?? el.textContent!.trim(), box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.width && (box.width < 43.5 || box.height < 43.5))
      .map(({ name, box }) => `${name} ${Math.round(box.width)}x${Math.round(box.height)}`),
  )
const horizontal = (page: Page) =>
  page.evaluate(() => ({
    page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    boxes: [...document.querySelectorAll('main section, [data-detail], dialog[open]')]
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.tagName),
  }))

/** Puts the focus on each control in turn with Tab, and tells which shows no ring or is covered. */
async function tabThrough(page: Page, presses: number) {
  const bad: string[] = []
  for (let i = 0; i < presses; i++) {
    await page.keyboard.press('Tab')
    const problem = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement
      if (el === document.body) return null
      const name = el.getAttribute('aria-label') ?? el.textContent!.trim().slice(0, 30)
      const style = getComputedStyle(el)
      if (style.outlineStyle === 'none' && style.boxShadow === 'none') return `no ring: ${name}`
      const box = el.getBoundingClientRect()
      // Its centre and its corners, a little inside: whatever is on top there must be itself.
      const points = [[0.5, 0.5], [0.15, 0.2], [0.85, 0.8]]
      const covered = points.filter(([x, y]) => {
        const top = document.elementFromPoint(box.left + box.width * x!, box.top + box.height * y!)
        return !top || !(el.contains(top) || top.contains(el))
      })
      if (!covered.length) return null
      // Says what is on top and where: enough to tell why on a machine that cannot be looked at.
      const [x, y] = covered[0]!
      const over = document.elementFromPoint(box.left + box.width * x!, box.top + box.height * y!)
      const by = over ? `${over.tagName}[${[...over.attributes].filter((a) => a.name.startsWith('data-') || a.name === 'aria-label').map((a) => `${a.name}=${a.value}`).join(' ')}] ${over.textContent!.trim().slice(0, 20)}` : 'nothing'
      return `covered (${covered.length}/3): ${name} at y=${Math.round(box.top)}-${Math.round(box.bottom)} of ${innerHeight}, by ${by}`
    })
    if (problem) bad.push(problem)
  }
  return bad
}

for (const size of SIZES) {
  test(`layout, targets, focus and light/dark at ${size.width}x${size.height}`, async ({ page }) => {
    // What enters starts smaller (scale .97): without motion the targets are measured at their size.
    await page.emulateMedia({ reducedMotion: 'reduce' })
    once()
    await page.setViewportSize(size)
    const { t } = await open(page, (id) => makeGap(id, 4))
    await openDetail(page, t[1]!)
    expect.soft(await small(page)).toEqual([])
    const colors: string[] = []
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      await openDetail(page, t[1]!)
      expect(await horizontal(page), scheme).toEqual({ page: 0, boxes: [] })
      colors.push(await detailOf(page, t[1]!).getByRole('heading').evaluate((h) => getComputedStyle(h).color))
      await page.screenshot({ path: `${SHOTS}/detail-${size.width}-${scheme}.png`, animations: 'disabled' })
      await moreActions(page, t[1]!).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      await expect.poll(() => dialog.evaluate((d) => d.getAnimations({ subtree: true }).length)).toBe(0)
      expect(await horizontal(page), `${scheme} menu`).toEqual({ page: 0, boxes: [] })
      await page.screenshot({ path: `${SHOTS}/menu-${size.width}-${scheme}.png` })
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await expect(moreActions(page, t[1]!)).toBeFocused()
    }
    expect(colors[0]).not.toBe(colors[1])
    await detailOf(page, t[1]!).getByRole('heading').focus()
    expect.soft(await tabThrough(page, 40), 'tab through').toEqual([])
    // After the gap (the fifth entry).
    const after = await openDetail(page, t[4]!)
    await expect(after).toContainText('Viene después de un hueco')
    await page.screenshot({ path: `${SHOTS}/after-gap-${size.width}.png`, animations: 'disabled' })
  })
}

test('a corrected track and the screen in English', async ({ page }) => {
  once()
  const { t } = await open(page)
  await openDetail(page, t[2]!)
  await moreActions(page, t[2]!).click()
  await page.getByRole('button', { name: 'Corregir BPM y tonalidad' }).click()
  await page.getByRole('dialog').getByLabel('BPM').fill('124')
  await page.getByRole('dialog').getByRole('button', { name: 'Guardar', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(detailOf(page, t[2]!).getByText('Corregido por ti')).toBeVisible()
  await expect(detailOf(page, t[2]!).getByRole('definition').first()).toHaveText('124')
  for (const size of SIZES) {
    await page.setViewportSize(size)
    await openDetail(page, t[2]!)
    await page.screenshot({ path: `${SHOTS}/corrected-${size.width}.png`, animations: 'disabled' })
  }
  await page.evaluate(() => localStorage.setItem('setcraft.locale', 'en'))
  await page.reload()
  for (const size of SIZES) {
    await page.setViewportSize(size)
    const detail = await openDetail(page, t[2]!, 'en')
    await expect(detail.getByRole('switch', { name: 'Pin', exact: true })).toBeVisible()
    await expect(detail).toContainText('Stays when you regenerate')
    await expect(detail).toContainText(`From “${t[1]}”`)
    await expect(detail).not.toContainText(/Fijar|Alternativas|Energía|Desde|Corregido|set\./)
    expect(await horizontal(page)).toEqual({ page: 0, boxes: [] })
    await page.screenshot({ path: `${SHOTS}/en-${size.width}.png`, animations: 'disabled' })
  }
})

test('without transparencies nothing blurs; with reduced motion nothing travels', async ({ page }) => {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }, { name: 'prefers-reduced-motion', value: 'reduce' }],
  })
  const { t } = await open(page)
  const pin = await pinButton(page, t[1]!)
  const blurred = () =>
    page.evaluate(() => [...document.querySelectorAll('*')].filter((e) => getComputedStyle(e).backdropFilter !== 'none').length)
  expect(await blurred()).toBe(0)
  await page.evaluate(() => {
    const seen: string[] = []
    Object.assign(window, { seen })
    const tick = () => {
      for (const a of document.getAnimations()) {
        const frames = (a.effect as KeyframeEffect).getKeyframes()
        if (frames.some((f) => 'translate' in f || 'transform' in f || 'scale' in f) && Number(a.effect!.getTiming().duration) > 1)
          seen.push((a as CSSTransition).transitionProperty ?? 'animation')
      }
      requestAnimationFrame(tick)
    }
    tick()
  })
  await pin.click()
  await expect(pin).toHaveAttribute('aria-checked', 'true')
  await moreActions(page, t[1]!).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  expect(await blurred()).toBe(0)
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([])
})

test('a failure notice is seen with a dialog open over the detail', async ({ page }) => {
  const { id, t } = await open(page)
  const pin = await pinButton(page, t[1]!)
  const patches = await holdPatches(page, id)
  await pin.click()
  await expect.poll(() => patches.sent.length).toBe(1)
  await setAction(page, 'Borrar sesión')
  await expect(page.getByRole('dialog')).toBeVisible()
  patches.release(true)
  const notice = page.getByText('No se ha confirmado el cambio', { exact: true })
  await expect(notice).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/failure-over-dialog-${page.viewportSize()!.width}.png`, animations: 'disabled' })
  await expect
    .poll(() => notice.evaluate((n) => {
      const b = n.getBoundingClientRect()
      return n.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2))
    }))
    .toBe(true)
})

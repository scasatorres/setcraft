// Acceptance criteria of slice 17: the set screen on phones.
import type { Locator, Page } from '@playwright/test'
import { expect, sql, test } from './helpers'
import {
  change, createSet, detailOf, makeGap, openButton, openCard, openDetail, openSet, removeSong,
  shownInItsPhase, titlesOf, toPage,
} from './set-edit'

const SHOTS = process.env.SHOTS_DIR ?? 'e2e/.screens'
const PHONES = [{ width: 375, height: 667 }, { width: 390, height: 844 }]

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

const phoneOnly = () => test.skip(test.info().project.name !== 'mobile', 'the screen of phones')
const once = () => test.skip(test.info().project.name !== 'desktop', 'sets its own sizes: once is enough')

const bar = (page: Page) => page.locator('[data-bar]')
const songsLink = (page: Page) => bar(page).getByRole('link', { name: 'Fases y canciones', exact: true })
const analysisLink = (page: Page) => bar(page).getByRole('link', { name: /^Análisis/ })
const backArrow = (page: Page) => page.getByRole('link', { name: 'Volver a Sesiones' }).or(page.getByRole('button', { name: 'Volver a Sesiones' }))
const backToAnalysis = (page: Page) => page.getByRole('button', { name: 'Volver a Análisis' }).or(page.getByRole('link', { name: 'Volver a Análisis' }))
const tabs = (page: Page) => page.getByRole('tablist', { name: 'Resumen de la sesión' })
const tab = (page: Page, name: string) => tabs(page).getByRole('tab', { name: new RegExp(`^${name}:`) })
const graph = (page: Page) => page.getByRole('slider', { name: /^Gráfica de la sesión/ })
const songArticle = (page: Page) => page.getByRole('article', { name: /^Ficha de / })

/** A gap (4th) and a song without BPM (2nd): things to review. */
const crafted = async (id: string) => {
  await change(id, 1, 'bpm = null, camelot = null')
  await makeGap(id, 3)
}

/** From the list, as a person arrives: list, then the set. */
async function fromList(page: Page, prepare: (id: string) => Promise<unknown> = crafted) {
  const opened = await openSet(page, prepare)
  await expect(graph(page)).toBeVisible()
  await page.goto('/')
  await page.getByRole('link', { name: /Viernes en casa/ }).first().click()
  await expect(graph(page)).toBeVisible()
  return { ...opened, t: titlesOf(opened.set) }
}
const atList = async (page: Page) => {
  await expect(page).toHaveURL(/127\.0\.0\.1:4173\/$/)
  await expect(page.getByRole('link', { name: /Viernes en casa/ }).first()).toBeVisible()
  await expect(bar(page)).toHaveCount(0)
}
const atSongs = async (page: Page, id: string) => {
  await expect(page).toHaveURL(new RegExp(`/sesiones/${id}$`))
  await expect(songsLink(page)).toHaveAttribute('aria-current', 'page')
  await expect(graph(page)).toBeVisible()
  await expect(songArticle(page)).toHaveCount(0)
  await expect(tabs(page)).toBeHidden()
}
const atAnalysis = async (page: Page, id: string) => {
  await expect(page).toHaveURL(new RegExp(`/sesiones/${id}/analisis$`))
  await expect(analysisLink(page)).toHaveAttribute('aria-current', 'page')
  await expect(tabs(page)).toBeVisible()
  await expect(graph(page)).toBeHidden()
}

test('system back walks list, set, analysis, one step at a time, and forward returns', async ({ page }) => {
  phoneOnly()
  const { id } = await fromList(page)
  await atSongs(page, id)
  // Opening phases adds no history.
  const cards = page.locator('[data-phase-card]')
  await openCard(cards.nth(1))
  await openCard(cards.nth(2))
  await analysisLink(page).click()
  await atAnalysis(page, id)
  await page.goBack()
  await atSongs(page, id)
  await page.goForward()
  await atAnalysis(page, id)
  // Going back and forth in the bar does not pile up steps.
  for (let i = 0; i < 2; i++) {
    await songsLink(page).click()
    await atSongs(page, id)
    await analysisLink(page).click()
    await atAnalysis(page, id)
  }
  await page.goBack()
  await atSongs(page, id)
  await page.goBack()
  await atList(page)
})

test('system back closes the song; changing song adds no step; the cross leaves no step behind', async ({ page }) => {
  phoneOnly()
  const { id, t } = await fromList(page)
  await openDetail(page, t[0]!)
  await page.locator('[data-deck-step="1"]').focus()
  await page.keyboard.press('Enter')
  await expect(detailOf(page, t[1]!)).toBeVisible()
  await page.goBack()
  await atSongs(page, id)
  // Closed by hand: the next "back" leaves the set.
  await openDetail(page, t[0]!)
  await page.keyboard.press('Escape')
  await atSongs(page, id)
  await page.goBack()
  await atList(page)
})

test('the hidden step buttons stay out of sight at both ends of the deck', async ({ page }) => {
  phoneOnly()
  const { t } = await fromList(page)
  await openDetail(page, t[0]!)
  await expect(page.locator('[data-deck-step="-1"]')).toBeDisabled()
  await expect(page.locator('[data-deck-step="-1"]')).toHaveCSS('opacity', '0')
  await page.keyboard.press('Escape')
  await openDetail(page, t.at(-1)!)
  await expect(page.locator('[data-deck-step="1"]')).toBeDisabled()
  await expect(page.locator('[data-deck-step="1"]')).toHaveCSS('opacity', '0')
})

test('a song opened from a warning offers «Volver a Análisis», and system back returns there', async ({ page }) => {
  phoneOnly()
  const { id } = await fromList(page)
  await analysisLink(page).click()
  await tab(page, 'Revisar').click()
  const item = page.getByRole('tabpanel').getByRole('button').first()
  const name = (await item.locator('strong').innerText()).trim()
  await item.click()
  await shownInItsPhase(page, name)
  await expect(songsLink(page)).toHaveAttribute('aria-current', 'page')
  await expect(backToAnalysis(page)).toBeVisible()
  await page.goBack()
  await atAnalysis(page, id)
  await item.click()
  await expect(detailOf(page, name)).toBeVisible()
  await backToAnalysis(page).click()
  await atAnalysis(page, id)
  await expect(tab(page, 'Revisar')).toHaveAttribute('aria-selected', 'true')
  await expect(item).toBeFocused()
  await page.goBack()
  await atSongs(page, id)
  await page.goBack()
  await atList(page)
})

test('a song of a warning closed by another phase or its removal stays on the songs, with the analysis behind', async ({ page }) => {
  phoneOnly()
  const { id } = await fromList(page)
  await analysisLink(page).click()
  await tab(page, 'Revisar').click()
  const item = page.getByRole('tabpanel').getByRole('button').first()
  const name = (await item.locator('strong').innerText()).trim()
  await item.click()
  await shownInItsPhase(page, name)
  await page.locator('[data-phase-head][aria-expanded="false"]').last().click()
  await atSongs(page, id)
  await page.goBack()
  await atAnalysis(page, id)

  await item.click()
  await shownInItsPhase(page, name)
  await removeSong(page, name)
  await expect(openButton(page, name)).toHaveCount(0)
  await atSongs(page, id)
  await page.goBack()
  await atAnalysis(page, id)
})

test('rotating piles up no steps: widening undoes those of the set', async ({ page }) => {
  once()
  await page.setViewportSize(PHONES[0]!)
  const { id, t } = await fromList(page)
  const rotate = async (size: { width: number; height: number }) => {
    await page.setViewportSize(size)
    await expect(bar(page)).toBeVisible({ visible: size.width < 1024 })
  }
  const wide = { width: 1280, height: 800 }
  await openDetail(page, t[0]!)
  for (let i = 0; i < 2; i++) {
    await rotate(wide)
    await expect(page).toHaveURL(new RegExp(`/sesiones/${id}$`))
    await rotate(PHONES[0]!)
    await expect(page).toHaveURL(new RegExp(`/sesiones/${id}\\?cancion=`))
  }
  await page.goBack()
  await atSongs(page, id)
  await analysisLink(page).click()
  await expect(page).toHaveURL(/\/analisis$/)
  await rotate(wide)
  await expect(page).toHaveURL(new RegExp(`/sesiones/${id}$`))
  await rotate(PHONES[0]!)
  await atSongs(page, id)
  await page.goBack()
  await atList(page)
})

test('the arrow goes to the list from a song or from analysis, undoing the steps of the set', async ({ page }) => {
  phoneOnly()
  const { id, t } = await fromList(page)
  await page.goto('/cuenta')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.goto('/')
  await page.getByRole('link', { name: /Viernes en casa/ }).first().click()
  await expect(graph(page)).toBeVisible()
  const box = (await backArrow(page).boundingBox())!
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(43.5)
  await openDetail(page, t[0]!)
  await backArrow(page).click()
  await atList(page)
  // Nothing of the set is left behind the list.
  await page.goBack()
  await expect(page).toHaveURL(/\/cuenta$/)

  await page.goto('/')
  await page.getByRole('link', { name: /Viernes en casa/ }).first().click()
  await analysisLink(page).click()
  await backArrow(page).press('Enter')
  await atList(page)
  await page.goBack()
  await expect(page).toHaveURL(/\/cuenta$/)
  expect(page.url()).not.toContain(id)
})

test('arrived by a direct link, the arrow takes the place of the set', async ({ page }) => {
  phoneOnly()
  const { id } = await openSet(page)
  await expect(graph(page)).toBeVisible()
  await page.goto('/cuenta')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.goto(`/sesiones/${id}/analisis`)
  await atAnalysis(page, id)
  await backArrow(page).click()
  await atList(page)
  await page.goBack()
  await expect(page).toHaveURL(/\/cuenta$/)
})

test('two icon links with names, the current one marked, and a badge with what «Revisar» lists', async ({ page }) => {
  phoneOnly()
  const { id, t } = await fromList(page)
  await expect(bar(page).getByRole('link')).toHaveCount(2)
  for (const link of await bar(page).getByRole('link').all()) {
    const box = (await link.boundingBox())!
    expect(box.height).toBeGreaterThanOrEqual(44)
    expect(box.width).toBeGreaterThanOrEqual(page.viewportSize()!.width / 2 - 2)
  }
  await analysisLink(page).click()
  await tab(page, 'Revisar').click()
  const items = page.getByRole('tabpanel').getByRole('listitem')
  const n = await items.count()
  expect(n).toBeGreaterThanOrEqual(2)
  await expect(analysisLink(page)).toHaveAccessibleName(`Análisis, ${n} por revisar`)
  await expect(bar(page).locator('[data-badge]')).toHaveText(String(n))
  await expect(bar(page).locator('[data-badge]')).toBeVisible()
  // It follows a change on screen: removing the song with no BPM.
  await songsLink(page).click()
  await removeSong(page, t[1]!)
  await expect(openButton(page, t[1]!)).toHaveCount(0)
  await analysisLink(page).click()
  await tab(page, 'Revisar').click()
  await expect.poll(() => items.count()).toBeLessThan(n)
  await expect(bar(page).locator('[data-badge]')).toHaveText(String(await items.count()))
  // Nothing to review: no badge.
  await sql(`update set_tracks set bpm = 126, camelot = '8A' where set_id = '${id}' and track_id is not null`)
  await sql(`delete from set_tracks where set_id = '${id}' and track_id is null`)
  await page.reload()
  await expect(analysisLink(page)).toHaveAccessibleName('Análisis')
  await expect(bar(page).locator('[data-badge]')).toHaveCount(0)
})

test('each page keeps its scroll, and the pages do not change by swiping', async ({ page }) => {
  phoneOnly()
  await page.setViewportSize(PHONES[0]!)
  const { id } = await fromList(page)
  await openCard(page.locator('[data-phase-card]').nth(2))
  await expect.poll(() => page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length)).toBe(0)
  await page.evaluate(() => window.scrollTo(0, 250))
  const y = await page.evaluate(() => window.scrollY)
  expect(y).toBeGreaterThan(100)
  await analysisLink(page).click()
  await atAnalysis(page, id)
  await songsLink(page).click()
  await atSongs(page, id)
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(y)
  // A swipe over the list of songs stays on it.
  await swipe(page, page.locator('[data-phase-head]').nth(3), -220)
  await atSongs(page, id)
})

/** A finger that goes sideways and stops before lifting, so that it is not taken as a fling. */
async function swipe(page: Page, on: Locator, dx: number) {
  await expect.poll(() => page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length)).toBe(0)
  const box = (await on.boundingBox())!
  const x = dx < 0 ? Math.min(box.x + box.width - 30, 340) : Math.max(box.x + 30, 40)
  const y = box.y + Math.min(box.height / 2, 60)
  const cdp = await page.context().newCDPSession(page)
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: number) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at === undefined ? [] : [{ x: at, y }] })
  await touch('touchStart', x)
  for (let i = 1; i <= 10; i++) await touch('touchMove', x + (dx * i) / 10)
  for (let i = 0; i < 3; i++) await touch('touchMove', x + dx)
  await touch('touchEnd')
  await cdp.detach()
}

test('the open song is a deck: swipe, buttons that show on focus, and arrow keys', async ({ page }) => {
  phoneOnly()
  const { id, t } = await fromList(page, async () => {})
  await openDetail(page, t[1]!)
  const deck = page.locator('[data-deck]')
  await expect(deck).toBeInViewport()
  await swipe(page, detailOf(page, t[1]!), -220)
  await expect(detailOf(page, t[2]!)).toBeVisible()
  await expect(songArticle(page)).toHaveCount(1)
  await swipe(page, detailOf(page, t[2]!), 220)
  await expect(detailOf(page, t[1]!)).toBeVisible()

  const previous = page.getByRole('button', { name: /^(Canción anterior|Anterior)$/ })
  const next = page.getByRole('button', { name: /^(Canción siguiente|Siguiente)$/ })
  await expect(next).toHaveCSS('opacity', '0')
  // Reached with the keyboard, as whoever needs it does.
  for (let i = 0; i < 30 && !(await next.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press('Tab')
  await expect(next).toBeFocused()
  await expect(next).toHaveCSS('opacity', '1')
  const size = (await next.boundingBox())!
  expect(size.height).toBeGreaterThanOrEqual(43.5)
  await page.keyboard.press('Enter')
  await expect(detailOf(page, t[2]!)).toBeVisible()
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY')
  await previous.focus()
  await page.keyboard.press('Space')
  await expect(detailOf(page, t[1]!)).toBeVisible()
  // The focus stays on the button once the song has changed: only then do the arrows count.
  await expect(previous).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(detailOf(page, t[2]!)).toBeVisible()
  await page.keyboard.press('ArrowLeft')
  await expect(detailOf(page, t[1]!)).toBeVisible()
  // The browser keeps its shortcuts.
  const taken = await page.evaluate(() =>
    ['altKey', 'metaKey', 'ctrlKey'].flatMap((mod) =>
      ['ArrowLeft', 'ArrowRight'].filter(
        (key) => !document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, [mod]: true, bubbles: true, cancelable: true })),
      ).map((key) => `${mod}+${key}`)))
  expect(taken).toEqual([])
  await expect(detailOf(page, t[1]!)).toBeVisible()

  // Swiped into the next phase, and the ends give nowhere to go.
  await page.keyboard.press('Escape')
  await openDetail(page, t[0]!)
  await swipe(page, detailOf(page, t[0]!), 220)
  await expect(detailOf(page, t[0]!)).toBeVisible()
  await expect(previous).toBeDisabled()
  for (let i = 1; i < t.length; i++) {
    await swipe(page, detailOf(page, t[i - 1]!), -220)
    await shownInItsPhase(page, t[i]!)
  }
  await expect(next).toBeDisabled()
  await expect(page).toHaveURL(new RegExp(`/sesiones/${id}\\?cancion=`))
  await page.goBack()
  await atSongs(page, id)
})

test('the tabs of «Análisis» change by swiping, and also by pressing them', async ({ page }) => {
  phoneOnly()
  await fromList(page)
  await analysisLink(page).click()
  const names = ['Revisar', 'Tempo', 'Tonos']
  await tab(page, names[0]!).click()
  await swipe(page, page.getByRole('tabpanel'), -250)
  await expect(tab(page, names[1]!)).toHaveAttribute('aria-selected', 'true')
  await swipe(page, page.getByRole('tabpanel'), 250)
  await expect(tab(page, names[0]!)).toHaveAttribute('aria-selected', 'true')
  await tab(page, names[2]!).click()
  await expect(tab(page, names[2]!)).toHaveAttribute('aria-selected', 'true')
})

test('the graph shrinks to a strip as the page scrolls and stays with the name on top', async ({ page }) => {
  phoneOnly()
  for (const size of PHONES) {
    await page.setViewportSize(size)
    await sql('delete from users')
    await openSet(page)
    const long = await createSet(page.request, { duration: 240, name: 'Larga' })
    await page.goto(`/sesiones/${long}`)
    const full = Math.max(180, Math.min(280, size.height * 0.34))
    await expect.poll(async () => (await graph(page).boundingBox())!.height).toBeGreaterThan(90)
    const before = (await page.locator('figure').boundingBox())!.height
    // The longest phase, so that there is page enough to scroll.
    await openCard(page.locator('[data-phase-card]').nth(2))
    // The cards are still resizing: the page is scrolled once they are at their final size.
    await expect
      .poll(() => page.locator('[data-phase-card]').evaluateAll((cards) => cards.flatMap((card) => card.getAnimations()).length))
      .toBe(0)
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await expect.poll(async () => (await page.locator('figure').boundingBox())!.height, `strip, was ${before} of ${full}`).toBeLessThanOrEqual(64)
    await expect(graph(page)).toBeInViewport()
    await expect(backArrow(page)).toBeInViewport()
    // The last thing of the page is above the bar.
    const last = page.locator('[data-phase-card]').last()
    const gap = async () => (await bar(page).boundingBox())!.y - ((await last.boundingBox())!.y + (await last.boundingBox())!.height)
    await expect.poll(gap).toBeGreaterThanOrEqual(0)
  }
})

test('no horizontal scroll, and Tab never leaves the focus hidden under what is fixed', async ({ page }) => {
  phoneOnly()
  test.setTimeout(60_000)
  await page.setViewportSize(PHONES[0]!)
  const { id } = await fromList(page)
  const check = async (what: string) => {
    for (const size of PHONES) {
      await page.setViewportSize(size)
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${what} ${size.width}`).toBe(0)
    }
    await page.setViewportSize(PHONES[0]!)
  }
  const walk = async (what: string) => {
    const hidden: string[] = []
    let seen = 0
    for (let i = 0; i < 60; i++) {
      await page.keyboard.press('Tab')
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
      const state = () =>
        page.evaluate(() => {
          const e = document.activeElement as HTMLElement
          if (!e || e === document.body) return null
          const r = e.getBoundingClientRect()
          const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
          const name = `${e.tagName} ${(e.getAttribute('aria-label') ?? e.textContent ?? '').trim().slice(0, 40)}`
          return { name, covered: !top || !(e === top || e.contains(top) || top.contains(e)) }
        })
      const now = await state()
      if (!now) continue
      seen++
      if (now.covered) {
        const settled = await expect.poll(async () => (await state())?.covered, { timeout: 1500 }).toBe(false).then(() => true, () => false)
        if (!settled) hidden.push(now.name)
      }
    }
    expect(seen, what).toBeGreaterThan(5)
    expect(hidden, what).toEqual([])
  }
  await check('songs')
  await walk('songs')
  await analysisLink(page).click()
  await atAnalysis(page, id)
  await check('analysis')
  await walk('analysis')
})

test('screens at 375px, light and dark, with reduced motion', async ({ page }) => {
  phoneOnly()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize(PHONES[0]!)
  const { t } = await fromList(page)
  const still = () => page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && Number(a.effect!.getComputedTiming().duration) > 1).length)
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
    await page.screenshot({ path: `${SHOTS}/phone-songs-${scheme}-375.png` })
    await openDetail(page, t[0]!)
    expect(await still()).toBe(0)
    await page.screenshot({ path: `${SHOTS}/phone-song-${scheme}-375.png` })
    await page.keyboard.press('Escape')
    await expect(songArticle(page)).toHaveCount(0)
    await analysisLink(page).click()
    await tab(page, 'Revisar').click()
    expect(await still()).toBe(0)
    await page.screenshot({ path: `${SHOTS}/phone-analysis-${scheme}-375.png` })
    await songsLink(page).click()
  }
})

test('widening and narrowing keeps one screen: no bar on desktop, and the open song survives', async ({ page }) => {
  once()
  await page.setViewportSize({ width: 1280, height: 800 })
  const { id, set } = await openSet(page, crafted)
  const t = titlesOf(set)
  await expect(graph(page)).toBeVisible()
  await expect(bar(page)).toBeHidden()
  await expect(backArrow(page)).toBeHidden()
  await page.screenshot({ path: `${SHOTS}/phone-desktop-1280.png` })
  await openDetail(page, t[0]!)
  await page.setViewportSize(PHONES[0]!)
  await expect(bar(page)).toBeVisible()
  await shownInItsPhase(page, t[0]!)
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(detailOf(page, t[0]!)).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/sesiones/${id}$`))
  await page.keyboard.press('Escape')
  await page.setViewportSize(PHONES[0]!)
  await toPage(page, 'analisis')
  await expect(tabs(page)).toBeVisible()
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(tabs(page)).toBeVisible()
  await expect(graph(page)).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/sesiones/${id}$`))
})

test('narrowing to phone width with «Ver N más» focused keeps the focus', async ({ page }) => {
  once()
  await page.setViewportSize({ width: 1280, height: 720 })
  await openSet(page)
  const long = await createSet(page.request, { duration: 240, name: 'Larga' })
  await sql(`update set_tracks set bpm = case when position % 2 = 0 then 126 else 136 end, camelot = '8A' where set_id = '${long}' and track_id is not null`)
  await page.goto(`/sesiones/${long}`)
  await expect(tabs(page)).toBeVisible()
  // The artists take two columns: it takes a lower window for them not to fit.
  for (const [name, height] of [['Revisar', 720], ['Artistas', 560]] as const) {
    await page.setViewportSize({ width: 1280, height })
    await tab(page, name).click()
    const more = page.getByRole('tabpanel').locator('[data-more]')
    await more.focus()
    await expect(more).toBeFocused()
    await page.setViewportSize(PHONES[0]!)
    await expect(bar(page)).toBeVisible()
    await expect(more).toHaveCount(0)
    // On the songs page the panel is out of sight: the focus must not be left on the page itself.
    await expect.poll(() => page.evaluate(() => {
      const e = document.activeElement as HTMLElement | null
      if (!e || e === document.body) return 'lost to the page'
      return e.getClientRects().length ? 'on screen' : `on something hidden: ${e.tagName}`
    }), `focus after narrowing from ${name}`).toBe('on screen')
  }
})

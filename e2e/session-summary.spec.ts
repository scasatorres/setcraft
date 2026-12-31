// Acceptance criteria of slice 16: the summary of the set in five tabs.
import type { Locator, Page } from '@playwright/test'
import { expect, setAction, sql, test } from './helpers'
import {
  change, createSet, detailOf, makeGap, openButton, openCard, openSet, pinButton, read, removeSong, titlesOf, toPage,
} from './set-edit'
import { tracker } from './set-export'

const SHOTS = process.env.SHOTS_DIR ?? 'e2e/.screens'
const DESKTOPS = [{ width: 1280, height: 720 }, { width: 1280, height: 800 }, { width: 1440, height: 900 }]
const SIZES = [{ width: 375, height: 667 }, { width: 390, height: 844 }, ...DESKTOPS.slice(1)]
const NAMES = {
  es: { list: 'Resumen de la sesión', tabs: ['Revisar', 'Tempo', 'Tonos', 'Artistas', 'Exportar'] },
  en: { list: 'Set summary', tabs: ['Review', 'Tempo', 'Keys', 'Artists', 'Export'] },
}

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

const once = () => test.skip(test.info().project.name !== 'desktop', 'sets its own sizes: once is enough')
const tablist = (page: Page, locale: 'es' | 'en' = 'es') => page.getByRole('tablist', { name: NAMES[locale].list })
const tab = (page: Page, index: number, locale: 'es' | 'en' = 'es') =>
  tablist(page, locale).getByRole('tab', { name: new RegExp(`^${NAMES[locale].tabs[index]}:`) })
const panel = (page: Page) => page.getByRole('tabpanel')

/** 15 entries: one without data (2nd), a gap (4th), a tempo jump in and out (7th), a key clash in and out (11th). */
async function crafted(id: string) {
  await change(id, 1, 'bpm = null, camelot = null')
  await makeGap(id, 3)
  await change(id, 6, 'bpm = 136')
  await change(id, 10, "camelot = '3B'")
}
async function open(page: Page, prepare: (id: string) => Promise<unknown> = crafted) {
  const opened = await openSet(page, prepare)
  await expect(page.locator('figure')).toBeVisible()
  await toPage(page, 'analisis')
  await expect(tablist(page)).toBeVisible()
  return opened
}

/** What the five figures must be for the songs the set holds now, worked out here from its rows. */
async function figuresOf(id: string) {
  const rows = (await sql(
    `select s.track_id, s.bpm, s.camelot, s.pinned, (select a.name from track_artists t join artists a on a.spotify_id = t.artist_id
       where t.track_id = s.track_id order by t.position limit 1) as artist
     from set_tracks s where s.set_id = '${id}' and not s.removed order by s.position`,
  )) as { track_id: string | null; bpm: number | null; camelot: string | null; pinned: boolean; artist: string | null }[]
  const songs = rows.filter((r) => r.track_id)
  let forced = 0, clashes = 0, pairs = 0, neighbours = 0, review = 0
  rows.forEach((row, i) => {
    const before = rows[i - 1]
    let jumps = false, clash = false
    if (row.track_id && before?.track_id) {
      if (row.bpm && before.bpm) jumps = Math.abs(row.bpm - before.bpm) / before.bpm > 0.06
      if (row.camelot && before.camelot) {
        const [n, m] = [parseInt(row.camelot), parseInt(before.camelot)]
        const d = Math.abs(n - m)
        const near = n === m || (row.camelot.slice(-1) === before.camelot.slice(-1) && (d === 1 || d === 11))
        pairs++
        if (near) neighbours++
        else clash = true
      }
    }
    forced += Number(jumps)
    clashes += Number(clash)
    review += Number(!row.track_id || !row.bpm || !row.camelot || jumps || clash)
  })
  const artists = new Map<string, number>()
  for (const s of songs) artists.set(s.artist!, (artists.get(s.artist!) ?? 0) + 1)
  return {
    review, forced, clashes, keys: `${neighbours}/${pairs}`, artists,
    songs: songs.length, gaps: rows.length - songs.length,
    noData: songs.filter((s) => !s.bpm || !s.camelot).length, pinned: songs.filter((s) => s.pinned).length,
  }
}
/** The big figure of each tab, as it is read on screen. */
const shownFigures = (page: Page, locale: 'es' | 'en' = 'es') =>
  tablist(page, locale).getByRole('tab').evaluateAll((all) =>
    all.map((t) => (t as HTMLElement).innerText.trim().split(/\s+/)[0]))
const expectedFigures = (f: Awaited<ReturnType<typeof figuresOf>>) =>
  [f.review, f.forced, f.keys, f.artists.size, f.songs].map(String)

/** Every content, against the songs of the set. */
async function matches(page: Page, id: string) {
  const f = await figuresOf(id)
  await expect.poll(() => shownFigures(page)).toEqual(expectedFigures(f))

  await tab(page, 0).click()
  await expect(panel(page).getByRole('listitem')).toHaveCount(f.review)
  await tab(page, 2).click()
  const [near, pairs] = f.keys.split('/')
  await expect(panel(page)).toContainText(new RegExp(`${near} de ${pairs}`))
  await tab(page, 3).click()
  const listed = await panel(page).getByRole('listitem').allInnerTexts()
  const read = listed.map((text) => {
    const name = [...f.artists.keys()].find((n) => text.includes(n))
    return [name, Number(text.replace(name!, '').match(/\d+/)?.[0])]
  })
  expect(read.sort()).toEqual([...f.artists].sort())
  await tab(page, 4).click()
  const facts = (await panel(page).getByRole('listitem').allInnerTexts()).map((t) => Number(t.trim().split(/\s+/)[0]))
  expect(facts).toEqual([f.songs, f.gaps, f.forced, f.noData, f.pinned])
  await tab(page, 0).click()
  return f
}

test('five tabs whose figures match the songs, and follow what changes on screen', async ({ page }) => {
  const { id, set } = await open(page)
  await expect(tablist(page).getByRole('tab')).toHaveCount(5)
  const first = await matches(page, id)
  // Known by construction.
  expect([first.review, first.forced, first.keys, first.songs, first.gaps, first.noData]).toEqual([6, 2, '8/10', 14, 1, 1])
  await tab(page, 1).click()
  const jumps = await panel(page).getByRole('listitem').allInnerTexts()
  expect(jumps.length).toBeGreaterThanOrEqual(2)
  expect(jumps[0]).toContain('7,9')
  expect(jumps[1]).toContain('7,4')
  await tab(page, 4).click()

  // Pinning and removing with the panel already on screen.
  const songs = titlesOf(set)
  await toPage(page, 'fases')
  await (await pinButton(page, songs[0]!)).click()
  await page.keyboard.press('Escape')
  await expect.poll(async () => (await figuresOf(id)).pinned).toBe(1)
  await toPage(page, 'analisis')
  await expect(panel(page).getByRole('listitem').last()).toContainText(/^1\s*canción fijada/)
  await toPage(page, 'fases')
  await removeSong(page, songs.at(-1)!)
  await expect(openButton(page, songs.at(-1)!)).toHaveCount(0)
  await toPage(page, 'analisis')
  await matches(page, id)
})

test('a set with nothing to review says so, and singular figures read right', async ({ page }) => {
  const { id } = await open(page, async () => {})
  await expect(tab(page, 0)).toHaveAccessibleName('Revisar: 0 cosas por revisar')
  await tab(page, 0).click()
  await expect(panel(page)).toContainText('Nada que revisar')
  await expect(panel(page).getByRole('listitem')).toHaveCount(0)
  await expect(tab(page, 1)).toHaveAccessibleName('Tempo: 0 saltos forzados')
  await change(id, 3, 'bpm = null')
  await change(id, 7, "camelot = null")
  await page.reload()
  await expect(tab(page, 0)).toHaveAccessibleName('Revisar: 2 cosas por revisar')
  await matches(page, id)
  await change(id, 7, "camelot = '8A'")
  await page.reload()
  await expect(tab(page, 0)).toHaveAccessibleName('Revisar: 1 cosa por revisar')
})

test('reference artists are told apart from the others', async ({ page }) => {
  const { id } = await open(page)
  const set = (await read(page.request, id)) as unknown as { referenceArtists: { id: string; name: string }[] }
  expect(set.referenceArtists.length).toBeGreaterThanOrEqual(3)
  const f = await figuresOf(id)
  // One artist of the set stops being one it was asked for.
  const outsider = [...f.artists.keys()][0]!
  await sql(`update sets set artist_ids = array_remove(artist_ids, (select spotify_id from artists where name = '${outsider}' limit 1)) where id = '${id}'`)
  await page.reload()
  await tab(page, 3).click()
  const items = panel(page).getByRole('listitem')
  await expect(items).toHaveCount(f.artists.size)
  await expect(items.filter({ hasText: outsider })).not.toContainText('de referencia')
  await expect(items.filter({ hasNotText: outsider }).filter({ hasText: 'de referencia' })).toHaveCount(f.artists.size - 1)
})

test('opening another phase or a song leaves the panel as it was', async ({ page }) => {
  const { set } = await open(page)
  await tab(page, 3).click()
  await expect(tab(page, 3)).toHaveAttribute('aria-selected', 'true')
  await tablist(page).evaluate((e) => ((e as unknown as { kept: boolean }).kept = true))
  const drawn = () => panel(page).innerHTML()
  await expect.poll(() => panel(page).evaluate((e) => e.getAnimations({ subtree: true }).length)).toBe(0)
  const before = await drawn()
  const cards = page.locator('[data-phase-card]')
  for (let i = (await cards.count()) - 1; i >= 0; i--) {
    await toPage(page, 'fases')
    await openCard(cards.nth(i))
    await toPage(page, 'analisis')
    expect(await panel(page).evaluate((e) => e.getAnimations({ subtree: true }).length)).toBe(0)
    await expect(tab(page, 3)).toHaveAttribute('aria-selected', 'true')
    expect(await drawn()).toBe(before)
  }
  const song = titlesOf(set)[0]!
  await toPage(page, 'fases')
  await openCard(cards.first())
  await openButton(page, song).click()
  await expect(detailOf(page, song)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(detailOf(page, song)).toHaveCount(0)
  await toPage(page, 'analisis')
  await expect(tab(page, 3)).toHaveAttribute('aria-selected', 'true')
  expect(await drawn()).toBe(before)
  expect(await tablist(page).evaluate((e) => (e as unknown as { kept?: boolean }).kept)).toBe(true)
})

/** A focus ring the eye can see: an outline or a shadow that the element does not have without focus. */
const ring = (locator: Locator) =>
  locator.evaluate((e) => {
    const style = getComputedStyle(e)
    return (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0) || style.boxShadow !== 'none'
  })

test('tabs by keyboard with a visible focus, and the items open their songs', async ({ page }) => {
  await open(page)
  const selected = async (index: number) => {
    await expect(tab(page, index)).toBeFocused()
    await expect(tab(page, index)).toHaveAttribute('aria-selected', 'true')
    await expect(panel(page)).toHaveAccessibleName(new RegExp(`^${NAMES.es.tabs[index]}:`))
    expect(await ring(tab(page, index)), `focus ring on tab ${index}`).toBe(true)
    // Only the selected tab is in the Tab order.
    expect(await tablist(page).getByRole('tab').evaluateAll((all) => all.filter((t) => (t as HTMLElement).tabIndex >= 0).length)).toBe(1)
  }
  await tab(page, 0).focus()
  await page.keyboard.press('ArrowRight')
  await selected(1)
  await page.keyboard.press('End')
  await selected(4)
  await page.keyboard.press('ArrowRight')
  await selected(0)
  await page.keyboard.press('ArrowLeft')
  await selected(4)
  await page.keyboard.press('Home')
  await selected(0)
  const taken = await tab(page, 0).evaluate((e) =>
    ['altKey', 'metaKey', 'ctrlKey'].flatMap((mod) =>
      ['ArrowLeft', 'ArrowRight', 'Home', 'End'].filter(
        (key) => !e.dispatchEvent(new KeyboardEvent('keydown', { key, [mod]: true, bubbles: true, cancelable: true })),
      ).map((key) => `${mod}+${key}`)))
  expect(taken).toEqual([])
  await selected(0)

  // Tab goes into the content, and every item there is reached and opens its song.
  const items = panel(page).getByRole('button')
  await expect(items).toHaveCount(6)
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press('Tab')
    if (await items.first().evaluate((e) => e === document.activeElement)) break
  }
  await expect(items.first()).toBeFocused()
  expect(await ring(items.first())).toBe(true)
  const name = (await items.first().locator('strong').innerText()).trim()
  await page.keyboard.press('Enter')
  await expect(detailOf(page, name)).toBeVisible()
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY')
  await page.keyboard.press('Escape')
  await expect(detailOf(page, name)).toHaveCount(0)
  // On a phone the focus comes back once the history has gone back.
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY')
  await expect(tab(page, 0)).toHaveAttribute('aria-selected', 'true')
})

/** Tabs and buttons of the contents smaller than 44px. */
async function small(page: Page) {
  const found: string[] = []
  for (let i = 0; i < 5; i++) {
    await tab(page, i).click()
    for (const one of await tablist(page).getByRole('tab').or(panel(page).getByRole('button')).all()) {
      const box = (await one.boundingBox())!
      if (box.width < 43.5 || box.height < 43.5) found.push(`${i}: ${(await one.innerText()).slice(0, 30)} ${box.width.toFixed(1)}x${box.height.toFixed(1)}`)
    }
  }
  return found
}

/** What scrolls or is cut off: the page, and any box of the column of the graph or of the panel. */
const overflow = (page: Page) =>
  page.evaluate(() => {
    const root = document.documentElement
    const column = document.querySelector('figure')!.closest('section')!
    const list = document.querySelector('[role="tablist"]')!
    const all = new Set([column, ...column.querySelectorAll<HTMLElement>('*'), ...list.parentElement!.querySelectorAll<HTMLElement>('*')])
    const said = (e: Element) => `${e.tagName}.${(e.getAttribute('class') ?? '').slice(0, 50)}`
    return {
      page: [root.scrollWidth - root.clientWidth, root.scrollHeight - root.clientHeight],
      scrolls: [...all].filter((e) => !e.closest('[inert]') && /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1)
        .map((e) => `${said(e)} +${e.scrollHeight - e.clientHeight}px`),
      // Past the bottom or the right of the window: not reachable without a scroll.
      outside: [...list.parentElement!.querySelectorAll<HTMLElement>('[role="tab"], [role="tabpanel"] :is(h2, li, p, svg, [role="img"])')]
        .filter((e) => !e.closest('[inert]') && e.getClientRects().length)
        .filter((e) => { const b = e.getBoundingClientRect(); return b.bottom > innerHeight + 1 || b.right > innerWidth + 1 })
        .map((e) => `${said(e)} "${e.textContent!.slice(0, 30)}"`),
    }
  })
const NOTHING = { page: [0, 0], scrolls: [], outside: [] }

async function stillAtAllDesktops(page: Page, what: string, locale: 'es' | 'en' = 'es', song = false) {
  for (const size of DESKTOPS) {
    await page.setViewportSize(size)
    for (let i = 0; i < (song ? 1 : 5); i++) {
      if (!song) await tab(page, i, locale).click()
      await expect.soft.poll(() => overflow(page), { message: `${what}, ${song ? 'song open' : NAMES[locale].tabs[i]}, ${size.width}x${size.height}`, timeout: 2000 }).toEqual(NOTHING)
    }
  }
}

test('from 1280x720 neither the page nor the graph column scroll, in any tab or with a song open', async ({ page }) => {
  once()
  test.setTimeout(90_000)
  const playlists = await tracker()
  await page.setViewportSize(DESKTOPS[0]!)
  const { id, set } = await open(page)
  await stillAtAllDesktops(page, 'crafted')

  const [artist] = await sql('select spotify_id as id from artists order by spotify_id limit 1')
  await sql(`update sets set missing_artist_ids = array['${artist!.id}'] where id = '${id}'`)
  await page.reload()
  await expect(page.getByText(/Catálogo incompleto/).first()).toBeVisible()
  await setAction(page, 'Exportar a Spotify')
  await page.getByRole('dialog').getByRole('button', { name: 'Crear lista', exact: true }).click()
  await expect.poll(async () => (await playlists()).length).toBe(1)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await stillAtAllDesktops(page, 'exported, missing artists')
  await page.setViewportSize(DESKTOPS[0]!)
  await openButton(page, titlesOf(set)[0]!).click()
  await expect(detailOf(page, titlesOf(set)[0]!)).toBeVisible()
  await stillAtAllDesktops(page, 'exported, missing artists', 'es', true)
})

/** 60 songs, every other one a forced jump: the longest there can be to review. */
async function worst(page: Page) {
  await open(page, async () => {})
  const long = await createSet(page.request, { duration: 240, name: 'Larga' })
  await sql(`update set_tracks set bpm = case when position % 2 = 0 then 126 else 136 end, camelot = '8A' where set_id = '${long}' and track_id is not null`)
  await page.goto(`/sesiones/${long}`)
  await expect(tablist(page)).toBeVisible()
  return long
}

test('a long set full of things to review does not make the panel scroll either, and lists them all', async ({ page }) => {
  once()
  test.setTimeout(60_000)
  await page.setViewportSize(DESKTOPS[0]!)
  const id = await worst(page)
  const f = await figuresOf(id)
  expect(f.review).toBeGreaterThan(20)
  await expect.poll(() => shownFigures(page)).toEqual(expectedFigures(f))
  await stillAtAllDesktops(page, '60 songs')
  await page.setViewportSize(DESKTOPS[0]!)
  await tab(page, 0).click()
  // What does not fit is in a dialog, with everything listed.
  await panel(page).locator('[data-more]').click()
  await expect(page.getByRole('dialog').getByRole('listitem')).toHaveCount(f.review)
})

test('no horizontal scroll, targets of 44px, both languages', async ({ page }) => {
  once()
  test.setTimeout(90_000)
  await open(page)
  for (const locale of ['es', 'en'] as const) {
    if (locale === 'en') {
      await page.evaluate(() => localStorage.setItem('setcraft.locale', 'en'))
      await page.reload()
      await expect(tablist(page, 'en')).toBeVisible()
    }
    for (const size of SIZES) {
      await page.setViewportSize(size)
      await toPage(page, 'analisis')
      for (let i = 0; i < 5; i++) {
        await tab(page, i, locale).click()
        const wide = await page.evaluate(() => {
          const root = document.documentElement
          const inside = [...document.querySelector('[role="tablist"]')!.parentElement!.querySelectorAll<HTMLElement>('[role="tablist"], [role="tabpanel"]:not([inert]), [role="tabpanel"]:not([inert]) *')]
            .filter((e) => e.clientWidth > 1 && /auto|scroll|hidden|clip/.test(getComputedStyle(e).overflowX) && e.scrollWidth > e.clientWidth + 1)
          return [root.scrollWidth - root.clientWidth, ...inside.map((e) => `${e.tagName}.${e.getAttribute('class')} +${e.scrollWidth - e.clientWidth}`)]
        })
        expect.soft(wide, `${locale} ${NAMES[locale].tabs[i]} ${size.width}x${size.height}`).toEqual([0])
        if (size.width === 375 || size.width === 1280) {
          await page.screenshot({ path: `${SHOTS}/summary-${locale}-${NAMES[locale].tabs[i]!.toLowerCase()}-${size.width}.png`, fullPage: true })
        }
      }
      if (locale === 'es') {
        const sizes = await small(page)
        expect.soft(sizes, `targets at ${size.width}x${size.height}`).toEqual([])
      }
    }
  }
  // Nothing left in Spanish.
  for (let i = 0; i < 5; i++) {
    await tab(page, i, 'en').click()
    await expect(panel(page)).not.toContainText(/canci|revisar|tonalidad|salto|hueco|referencia|Antes de|Quién|Rueda/i)
    await expect(tab(page, i, 'en')).not.toHaveAccessibleName(/canci|revisar|tonalidad|salto|artistas\b/i)
  }
})

test('light and dark, no glass without transparencies, reduced motion', async ({ page }) => {
  once()
  await page.setViewportSize(DESKTOPS[1]!)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await open(page)
  const inks: string[] = []
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
    for (let i = 0; i < 5; i++) {
      await tab(page, i).click()
      expect(await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && Number(a.effect!.getComputedTiming().duration) > 1).length), `animations on tab ${i}`).toBe(0)
      await page.screenshot({ path: `${SHOTS}/summary-${scheme}-${NAMES.es.tabs[i]!.toLowerCase()}-focus-1280x800.png` })
    }
    inks.push(await tab(page, 0).evaluate((e) => getComputedStyle(e).color))
  }
  expect(inks[0]).not.toBe(inks[1])
  await page.evaluate(() => (document.documentElement.dataset.glass = 'off'))
  await tab(page, 2).click()
  expect(await page.evaluate(() => [...document.querySelectorAll('*')].filter((e) => getComputedStyle(e).backdropFilter !== 'none').length)).toBe(0)
})

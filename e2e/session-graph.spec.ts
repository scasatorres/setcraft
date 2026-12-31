// Acceptance criteria of slice 15: the graph of the whole session.
import type { Page } from '@playwright/test'
import { expect, setAction, sql, test } from './helpers'
import { change, createSet, detailOf, entries, makeGap, marks, openButton, openSet, read, titlesOf } from './set-edit'
import { tracker } from './set-export'

const SHOTS = process.env.SHOTS_DIR ?? 'e2e/.screens'
const DESKTOPS = [{ width: 1280, height: 720 }, { width: 1280, height: 800 }, { width: 1440, height: 900 }]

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
const graph = (page: Page) => page.getByRole('slider', { name: /^(Gráfica de la sesión|Graph of the set)/ })

async function open(page: Page, prepare: (id: string) => Promise<unknown> = async () => {}) {
  const { id, set } = await openSet(page, prepare)
  await expect(graph(page)).toBeVisible()
  return { id, set, t: titlesOf(set) }
}
/** Where the bar of a position (from 0) is, inside the graph. */
async function barAt(page: Page, index: number, n: number) {
  const box = (await graph(page).boundingBox())!
  return { x: box.x + (box.width * (index + 0.5)) / n, y: box.y + box.height / 2 }
}

test('arrows walk every song, stop at the ends, Enter opens it in any phase and Escape returns', async ({ page }) => {
  const { t } = await open(page)
  const slider = graph(page)
  await slider.focus()
  await expect(slider).toBeFocused()
  await expect(slider).toHaveAttribute('aria-valuemax', String(t.length))
  await page.keyboard.press('ArrowLeft')
  await expect(slider).toHaveAttribute('aria-valuenow', '1')
  for (let i = 1; i < t.length; i++) {
    await page.keyboard.press('ArrowRight')
    await expect(slider).toHaveAttribute('aria-valuenow', String(i + 1))
    await expect(slider).toHaveAttribute('aria-valuetext', new RegExp(`${t[i]}\\b`))
  }
  await page.keyboard.press('ArrowRight')
  await expect(slider).toHaveAttribute('aria-valuenow', String(t.length))
  await page.keyboard.press('Home')
  await expect(slider).toHaveAttribute('aria-valuenow', '1')
  await page.keyboard.press('End')
  await expect(slider).toHaveAttribute('aria-valuenow', String(t.length))
  // A visible focus ring.
  expect(await slider.evaluate((e) => getComputedStyle(e).outlineStyle + getComputedStyle(e).boxShadow)).not.toBe('nonenone')
  // The browser keeps its own shortcuts.
  const taken = await slider.evaluate((e) =>
    ['altKey', 'metaKey', 'ctrlKey'].filter(
      (mod) => !e.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', [mod]: true, bubbles: true, cancelable: true })),
    ),
  )
  expect(taken).toEqual([])
  await expect(slider).toHaveAttribute('aria-valuenow', String(t.length))

  const last = t.length - 1
  await page.keyboard.press('Enter')
  await expect(detailOf(page, t[last]!)).toBeVisible()
  await expect(openButton(page, t[last]!)).toBeVisible()
  await expect(slider).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(detailOf(page, t[last]!)).toHaveCount(0)
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY')
  // Another one, straight from the graph again.
  await slider.focus()
  await page.keyboard.press('Home')
  await page.keyboard.press('Enter')
  await expect(detailOf(page, t[0]!)).toBeVisible()
  await expect(openButton(page, t[0]!)).toBeVisible()
})

test('a click or a tap on a bar opens its song, in another phase and then another', async ({ page, hasTouch }) => {
  const { t } = await open(page)
  for (const index of [t.length - 1, 4, 0]) {
    await graph(page).scrollIntoViewIfNeeded()
    const { x, y } = await barAt(page, index, t.length)
    if (hasTouch) await page.touchscreen.tap(x, y)
    else await page.mouse.click(x, y)
    await expect(graph(page), `position under the pointer, asked for ${index + 1}`).toHaveAttribute('aria-valuenow', String(index + 1))
    await expect(detailOf(page, t[index]!)).toBeVisible()
    await expect(openButton(page, t[index]!)).toBeVisible()
  }
  expect((await graph(page).boundingBox())!.height).toBeGreaterThanOrEqual(44)
})

test('at 1280x720 and larger nothing scrolls but the list, with everything that can grow', async ({ page }) => {
  once()
  test.setTimeout(60_000)
  const playlists = await tracker()
  const still = async (what: string) => {
    for (const size of DESKTOPS) {
      await page.setViewportSize(size)
      const read = () =>
        page.evaluate(() => {
          const root = document.documentElement
          const column = document.querySelector('figure')!.closest('section')!
          return {
            page: [root.scrollWidth - root.clientWidth, root.scrollHeight - root.clientHeight],
            column: [column, ...column.querySelectorAll<HTMLElement>('*')]
              .filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1)
              .map((e) => `${e.tagName}.${e.className.slice(0, 60)} +${e.scrollHeight - e.clientHeight}px`),
          }
        })
      await expect.soft.poll(read, `${what} at ${size.width}x${size.height}`).toEqual({ page: [0, 0], column: [] })
    }
  }
  await page.setViewportSize(DESKTOPS[0]!)
  const { id, t } = await open(page)
  await still('closed')
  await openButton(page, t[0]!).click()
  await still('song open')
  await page.keyboard.press('Escape')

  const [artist] = await sql('select spotify_id as id from artists order by spotify_id limit 1')
  await sql(`update sets set missing_artist_ids = array['${artist!.id}'] where id = '${id}'`)
  await page.reload()
  await expect(page.getByText(/Catálogo incompleto/).first()).toBeVisible()
  await setAction(page, 'Exportar a Spotify')
  await page.getByRole('dialog').getByRole('button', { name: 'Crear lista', exact: true }).click()
  await expect.poll(async () => (await playlists()).length).toBe(1)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await still('exported, missing artists')
  await openButton(page, t[0]!).click()
  await expect(detailOf(page, t[0]!)).toBeVisible()
  await still('exported, missing artists, song open')

  const long = await createSet(page.request, { duration: 240, name: 'Larga' })
  await page.goto(`/sesiones/${long}`)
  await expect(graph(page)).toHaveAttribute('aria-valuemax', '60')
  await still('60 songs')
  await openButton(page, titlesOf(await read(page.request, long))[0]!).click()
  await still('60 songs, song open')
})

test('no BPM, no energy and a gap are told apart by shape, and follow a change on screen', async ({ page }) => {
  const { id, t } = await open(page, async (id) => {
    await sql('update tracks set energy = 0.5')
    await change(id, 1, 'bpm = null')
    await sql(`update tracks set energy = null where spotify_id = (select track_id from set_tracks where set_id = '${id}' order by position offset 2 limit 1)`)
    await makeGap(id, 3)
  })
  expect(t.length).toBeGreaterThan(10)
  // Each special position has its own drawing where the others have a solid bar.
  const slots = (selector: string) =>
    page.locator(`figure ${selector}`).evaluateAll((all) => {
      const plot = document.querySelector('figure [role="img"]')!.getBoundingClientRect()
      return all.map((e) => {
        const b = e.getBoundingClientRect()
        return Math.floor(((b.left + b.width / 2 - plot.left) / plot.width) * 15)
      })
    })
  expect(await slots('[data-curve="box"][data-kind="noEnergy"]')).toEqual([2])
  expect(await slots('[data-curve="striped"]')).toEqual([2])
  expect(await slots('[data-curve="box"]:not([data-kind="noEnergy"])')).toEqual([3])
  const solid = await slots('[data-curve="bar"]')
  expect(solid).toContain(1)
  expect(solid).not.toContain(2)
  expect(solid).not.toContain(3)
  const shown = await marks(page)
  expect(shown[1], 'no BPM has its sign').toBe('?')
  expect(shown[3]).toBe('?')
  expect(shown[0]).toBe('')
  // The line does not go through the song without BPM.
  const xs = await page.locator('figure polyline').evaluateAll((all) =>
    all.flatMap((p) => [...(p as SVGPolylineElement).points].map((pt) => Math.floor((pt.x / 1000) * 15))),
  )
  expect(xs).toContain(0)
  expect(xs).not.toContain(1)

  await sql(`update set_tracks set bpm = 126 where set_id = '${id}' and track_id is not null`)
  await page.reload()
  await expect(graph(page)).toBeVisible()
  expect((await marks(page))[1]).toBe('')
  expect(entries(await read(page.request, id))[1]!.bpm).toBe(126)
})

test('nothing in the graph is recalculated while a song is carried', async ({ page }) => {
  await open(page, (id) => change(id, 2, 'bpm = 132'))
  const drawn = () =>
    page.locator('figure').evaluate((f) => ({
      bars: [...f.querySelectorAll('[data-curve="bar"]')].map((r) => `${r.getAttribute('x')},${r.getAttribute('height')},${r.getAttribute('class')}`),
      line: [...f.querySelectorAll('polyline')].map((p) => p.getAttribute('points')),
      marks: [...f.querySelectorAll('[data-curve="mark"]')].map((m) => m.textContent!.trim()),
      summary: f.querySelector('[role="img"]')!.getAttribute('aria-label'),
    }))
  const before = await drawn()
  expect(before.bars.length).toBe(15)
  expect(before.line.length).toBeGreaterThan(0)
  const handle = page.getByRole('button', { name: /^Mover / }).first()
  await handle.focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  expect(await drawn()).toEqual(before)
  await page.keyboard.press('Enter')
  await expect.poll(drawn).not.toEqual(before)
})

test('sizes, themes, languages, glass off and reduced motion', async ({ page }) => {
  once()
  test.setTimeout(60_000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const { t } = await open(page)
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
    for (const size of [{ width: 375, height: 667 }, { width: 390, height: 844 }, ...DESKTOPS]) {
      await page.setViewportSize(size)
      await expect(graph(page)).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
      if (size.width !== 390 && size.height !== 800) {
        await page.screenshot({ path: `${SHOTS}/graph-${scheme}-${size.width}x${size.height}.png`, fullPage: true })
      }
    }
    await graph(page).focus()
    await page.keyboard.press('ArrowRight')
    await page.screenshot({ path: `${SHOTS}/graph-${scheme}-focus-1440x900.png` })
    await page.keyboard.press('Enter')
    await page.screenshot({ path: `${SHOTS}/graph-${scheme}-open-1440x900.png` })
    expect(await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length)).toBe(0)
    await page.keyboard.press('Escape')
  }
  await page.evaluate(() => (document.documentElement.dataset.glass = 'off'))
  await graph(page).focus()
  await page.keyboard.press('ArrowRight')
  expect(
    await page.evaluate(() => [...document.querySelectorAll('*')].filter((e) => getComputedStyle(e).backdropFilter !== 'none').length),
  ).toBe(0)

  await page.evaluate(() => localStorage.setItem('setcraft.locale', 'en'))
  await page.reload()
  await expect(graph(page)).toBeVisible()
  await expect(page.locator('figure')).not.toContainText(/Toda la sesión|Barras|Línea|aviso|hueco|Calentamiento/)
  await graph(page).focus()
  await page.keyboard.press('ArrowRight')
  await expect(graph(page)).toHaveAttribute('aria-valuetext', new RegExp(`^(Song|Track) 2 of ${t.length}`))
  await expect(graph(page)).not.toHaveAttribute('aria-label', /Gráfica/)
})

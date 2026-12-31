// Acceptance criteria of the pending motion of the style guide.
import type { Page } from '@playwright/test'
import { closeControl, expect, openControl, setAction, signIn, sql, test } from './helpers'
import {
  detailOf, moveHandle, openCard, openDetail, openSet, pinButton, removeSong, titlesOf, toPage,
} from './set-edit'

const SHOTS = process.env.SHOTS_DIR ?? 'e2e/.screens'
const desktopOnly = () => test.skip(test.info().project.name !== 'desktop', 'wide screen')
const phoneOnly = () => test.skip(test.info().project.name !== 'mobile', 'narrow screen')

interface Motion {
  on: string
  text: string
  duration: number
  delay: number
  travels: boolean
  appears: boolean
  blur: boolean
  resizes: boolean
}

/** Notes every animation the page runs, however it was started. */
async function record(page: Page) {
  await page.addInitScript(() => {
    const seen = new WeakSet<Animation>()
    const log: unknown[] = []
    ;(window as unknown as { motion: unknown[] }).motion = log
    const note = (a: Animation) => {
      if (seen.has(a)) return
      const effect = a.effect as KeyframeEffect | null
      const el = effect?.target as HTMLElement | null
      if (!effect || !el) return
      seen.add(a)
      const frames = effect.getKeyframes()
      const timing = effect.getTiming()
      const has = (...keys: string[]) => frames.some((f) => keys.some((k) => f[k] !== undefined && f[k] !== 'none'))
      log.push({
        on: [el.tagName, ...[...el.attributes].filter((x) => x.name.startsWith('data-') && !x.name.startsWith('data-v-')).map((x) => x.name)].join(' '),
        text: (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60),
        duration: Number(timing.duration),
        delay: Number(timing.delay ?? 0),
        travels: has('transform', 'translate', 'scale', 'height', 'width', 'top', 'left', 'flexGrow', 'gridTemplateRows'),
        appears: frames.length > 1 && String(frames[0]!.opacity) === '0',
        blur: frames.some((f) => String(f.filter ?? '').includes('blur')),
        resizes: has('height', 'flex', 'flexGrow', 'flexBasis', 'gridTemplateRows'),
      })
    }
    const animate = Element.prototype.animate
    Element.prototype.animate = function (...args) {
      const animation = animate.apply(this, args)
      note(animation)
      return animation
    }
    const sample = () => {
      document.getAnimations().forEach(note)
      requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  })
}

const motions = (page: Page) => page.evaluate(() => (window as unknown as { motion: Motion[] }).motion)
const forget = (page: Page) => page.evaluate(() => void ((window as unknown as { motion: Motion[] }).motion.length = 0))
/** Two frames drawn and nothing finite left running. */
async function settled(page: Page) {
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  await expect
    .poll(() => page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && a.effect!.getTiming().iterations !== Infinity).length))
    .toBe(0)
}
/** Entrances of content, leaving out the notification, which has its own rule. */
const entrances = async (page: Page) =>
  (await motions(page)).filter((m) => m.appears && m.duration > 1 && !m.on.includes('data-toast'))
const resizes = async (page: Page) => (await motions(page)).filter((m) => m.duration === 520 && m.resizes)

async function open(page: Page, prepare: (id: string) => Promise<unknown> = async () => {}) {
  await record(page)
  const { id, set } = await openSet(page, prepare)
  await expect(page.locator('[data-phase-card]').first()).toBeVisible()
  await settled(page)
  return { id, set, t: titlesOf(set) }
}
const head = (page: Page, i: number) => page.locator('[data-phase-card]').nth(i).locator('[data-phase-head]')

test.beforeEach(async () => void (await sql('delete from sets')))

test('the detail enters once: pinning, unpinning and recalculating do not replay it', async ({ page }) => {
  desktopOnly()
  const { t } = await open(page)
  await forget(page)
  await openDetail(page, t[0]!)
  await settled(page)
  expect((await entrances(page)).length).toBeGreaterThan(0)
  const pin = await pinButton(page, t[0]!)
  await forget(page)
  for (const checked of ['true', 'false']) {
    await pin.click()
    await expect(pin).toHaveAttribute('aria-checked', checked)
    await settled(page)
  }
  expect(await entrances(page)).toEqual([])
  // A recalculation with the detail open: another song leaves the set.
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.screenshot({ path: `${SHOTS}/motion-detail-1280.png` })
  await openDetail(page, t[1]!)
  await settled(page)
  await forget(page)
  await removeSong(page, t[1]!)
  await expect(detailOf(page, t[1]!)).toHaveCount(0)
  await settled(page)
  // The panel was hidden behind the detail: coming back is not new content.
  expect((await entrances(page)).filter((m) => /Revisar|Tempo|Tonos/.test(m.text))).toEqual([])
})

test('closing the detail brings the panel back without replaying its entrance', async ({ page }) => {
  desktopOnly()
  const { t } = await open(page)
  await openDetail(page, t[0]!)
  await settled(page)
  await forget(page)
  await page.keyboard.press('Escape')
  await expect(detailOf(page, t[0]!)).toHaveCount(0)
  await settled(page)
  expect(await entrances(page)).toEqual([])
})

test('the summary tabs enter once: choosing a tab or returning to them does not replay them', async ({ page }) => {
  await record(page)
  const { set } = await openSet(page)
  const block = async () => (await entrances(page)).filter((m) => /Revisar.*Tempo/.test(m.text))
  await expect(page.locator('[data-phase-card]').first()).toBeVisible()
  await toPage(page, 'analisis')
  await expect(page.getByRole('tab', { name: /^Tempo:/ })).toBeVisible()
  await settled(page)
  expect(set.phases.length).toBeGreaterThan(1)
  expect(await block()).toHaveLength(1)
  await forget(page)
  await page.getByRole('tab', { name: /^Tempo:/ }).click()
  await toPage(page, 'fases')
  await toPage(page, 'analisis')
  await settled(page)
  expect(await block()).toEqual([])
})

test('without transparencies what enters has no blur', async ({ page }) => {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] })
  await open(page)
  await openCard(page.locator('[data-phase-card]').nth(1))
  await setAction(page, 'Exportar a Spotify')
  await expect(page.getByRole('dialog')).toBeVisible()
  await settled(page)
  expect((await entrances(page)).length).toBeGreaterThan(0)
  expect((await motions(page)).filter((m) => m.blur)).toEqual([])
})

test('phase cards resize over 520ms on a change of phase, and at no other time', async ({ page }) => {
  desktopOnly()
  const { t } = await open(page)
  expect(await resizes(page)).toEqual([])
  await head(page, 1).click()
  await expect(head(page, 1)).toHaveAttribute('aria-expanded', 'true')
  await settled(page)
  expect((await resizes(page)).length).toBeGreaterThan(0)

  await forget(page)
  await page.setViewportSize({ width: 1440, height: 700 })
  await settled(page)
  await page.setViewportSize({ width: 1280, height: 800 })
  await settled(page)
  expect(await resizes(page)).toEqual([])

  // Keyboard move and drag.
  await head(page, 0).click()
  await settled(page)
  await forget(page)
  await moveHandle(page, t[0]!).focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await motions(page)) && page.locator('[data-toast]:not([inert])').count()).toBeGreaterThan(0)
  await settled(page)
  expect(await resizes(page)).toEqual([])
  await page.screenshot({ path: `${SHOTS}/motion-set-1280.png` })
})

/** Takes a row down to the lower part of another and leaves it there, still held. */
async function hold(page: Page, from: string, over: string) {
  const start = (await moveHandle(page, from).boundingBox())!
  const row = page.locator('li[data-entry]').filter({ has: moveHandle(page, over) })
  const end = (await row.boundingBox())!
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
  await page.mouse.down()
  await page.mouse.move(start.x + start.width / 2, end.y + end.height * 0.8, { steps: 12 })
}

for (const motion of ['no-preference', 'reduce'] as const) {
  test(`dragging moves the rows aside and still drops (${motion})`, async ({ page }) => {
    desktopOnly()
    await page.emulateMedia({ reducedMotion: motion })
    await page.setViewportSize({ width: 1280, height: 1800 })
    const { t } = await open(page)
    await forget(page)
    await hold(page, t[0]!, t[1]!)
    await expect(page.locator('.drag-hole')).toHaveCount(1)
    await expect(page.locator('.drag-hole')).toHaveAttribute('data-hole', 'Calentamiento, posición 2')
    await settled(page)
    const aside = (await motions(page)).filter((m) => m.travels && m.on.startsWith('LI') && m.duration > 1)
    if (motion === 'reduce') expect((await motions(page)).filter((m) => m.travels && m.duration > 1)).toEqual([])
    else expect(aside.map((m) => m.duration)).toContain(240)
    expect(await resizes(page)).toEqual([])
    await page.mouse.up()
    const rows = () =>
      page.getByRole('button', { name: /^Mover /, includeHidden: true }).evaluateAll((all) => all.map((b) => b.getAttribute('aria-label')!.slice(6)))
    await expect.poll(async () => (await rows()).slice(0, 3)).toEqual([t[1], t[0], t[2]])
    await settled(page)
    expect(await resizes(page)).toEqual([])
  })
}

test('with reduced motion nothing travels: phase, detail, tab, dialog', async ({ page }) => {
  desktopOnly()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const { t } = await open(page)
  await head(page, 1).click()
  await openDetail(page, t[0]!)
  await page.keyboard.press('Escape')
  await page.getByRole('tab', { name: /^Tempo:/ }).click()
  await setAction(page, 'Exportar a Spotify')
  await expect(page.getByRole('dialog')).toBeVisible()
  await settled(page)
  expect((await motions(page)).filter((m) => m.travels && m.duration > 1)).toEqual([])
})

test('dialog content enters 90ms after it opens', async ({ page }) => {
  await open(page)
  await forget(page)
  await setAction(page, 'Exportar a Spotify')
  await expect(page.getByRole('dialog')).toBeVisible()
  await settled(page)
  expect((await motions(page)).map((m) => m.delay)).toContain(90)
})

test('the export button: loader, check for about 1100ms and back, keeping name and focus', async ({ page }) => {
  desktopOnly()
  await open(page)
  const button = page.locator('[data-primary]')
  await expect(button).toHaveAccessibleName('Exportar a Spotify')
  await page.evaluate(() => {
    const states: State[] = []
    type State = { at: number; busy: boolean; check: boolean; name: string; width: number }
    ;(window as unknown as { states: unknown }).states = states
    const read = () => {
      const b = document.querySelector<HTMLElement>('[data-primary]')
      if (b) {
        const busy = !!b.querySelector('[data-spinner]')
        const check = !!b.querySelector('[data-check]')
        const last = states.at(-1)
        if (!last || last.busy !== busy || last.check !== check) states.push({ at: performance.now(), busy, check, name: b.textContent!.trim(), width: b.offsetWidth })
      }
      requestAnimationFrame(read)
    }
    read()
  })
  // Held, so that the loader is on screen.
  let release = () => {}
  const held = new Promise<void>((done) => (release = done))
  await page.route('**/api/sets/*/export', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    await held
    await route.continue()
  })
  await setAction(page, 'Exportar a Spotify')
  await page.getByRole('dialog').getByRole('button', { name: 'Crear lista' }).click()
  await expect(button.locator('[data-spinner]')).toBeVisible()
  await expect(button).toHaveAccessibleName('Exportar a Spotify')
  release()
  await expect(page.getByText('Lista creada en Spotify', { exact: true })).toBeVisible()
  const states = () => page.evaluate(() => (window as unknown as { states: { at: number; busy: boolean; check: boolean; name: string; width: number }[] }).states)
  await expect.poll(async () => (await states()).map((s) => (s.busy ? 'busy' : s.check ? 'check' : 'idle'))).toEqual(['idle', 'busy', 'check', 'idle'])
  const all = await states()
  expect(all[3]!.at - all[2]!.at).toBeGreaterThan(1000)
  expect(all[3]!.at - all[2]!.at).toBeLessThan(1500)
  await expect(button).toHaveAccessibleName('Abrir lista en Spotify')
  await expect.poll(() => button.evaluate((b) => (b as HTMLElement).offsetWidth)).toBe(all[0]!.width)
})

test('a failed export returns the button to idle, with no check', async ({ page }) => {
  desktopOnly()
  await open(page)
  await page.route('**/api/sets/*/export', (route) =>
    route.request().method() === 'POST' ? route.fulfill({ status: 500, json: {} }) : route.fallback(),
  )
  const button = page.locator('[data-primary]')
  await expect(button).toHaveAccessibleName('Exportar a Spotify')
  const width = await button.evaluate((b) => (b as HTMLElement).offsetWidth)
  await setAction(page, 'Exportar a Spotify')
  await page.getByRole('dialog').getByRole('button', { name: 'Crear lista' }).click()
  await expect(page.getByRole('alert').first()).toBeVisible()
  await expect(button.locator('[data-spinner], [data-check]')).toHaveCount(0)
  await expect(button).toBeEnabled()
  await expect.poll(() => button.evaluate((b) => (b as HTMLElement).offsetWidth)).toBe(width)
})

test('on a phone, opening a phase and a song leaves them in view, below what is fixed', async ({ page }) => {
  phoneOnly()
  await page.setViewportSize({ width: 375, height: 667 })
  const { t } = await open(page)
  const inView = async (selector: ReturnType<Page['locator']>) => {
    await settled(page)
    await expect
      .poll(() => selector.evaluate((el) => {
        const r = el.getBoundingClientRect()
        const at = document.elementFromPoint(r.x + r.width / 2, r.y + Math.min(r.height / 2, 20))
        return el.contains(at)
      }))
      .toBe(true)
  }
  for (const i of [2, 3, 1]) {
    await openCard(page.locator('[data-phase-card]').nth(i))
    await inView(head(page, i))
  }
  await page.screenshot({ path: `${SHOTS}/motion-phase-375.png` })
  const detail = await openDetail(page, t[t.length - 1]!)
  await inView(detail.getByRole('heading'))
  await page.screenshot({ path: `${SHOTS}/motion-detail-375.png` })
  // No morphing button on a phone.
  await expect(page.locator('[data-primary]').filter({ visible: true })).toHaveCount(0)
})

test('artist results enter 40ms apart, and only the new chip enters', async ({ page }) => {
  await record(page)
  await signIn(page.request)
  await page.goto('/crear')
  await openControl(page, 'artists')
  const panel = page.getByRole('group', { name: 'Artistas de referencia' })
  const removers = panel.getByRole('button', { name: /^Quitar a / })
  await expect(removers.first()).toBeVisible()
  await settled(page)
  await forget(page)
  await page.getByLabel(/Buscar en Spotify/).fill('uno')
  await expect(panel.getByText('3 resultados', { exact: true })).toBeVisible()
  await settled(page)
  const delays = (await entrances(page)).filter((m) => m.text.includes('uno')).map((m) => m.delay).sort((a, b) => a - b)
  expect(delays).toEqual([0, 40, 80])
  const chips = await removers.count()
  await forget(page)
  await panel.getByRole('button', { name: 'Añadir a uno 1', exact: true }).click()
  await expect(removers).toHaveCount(chips + 1)
  await settled(page)
  const entered = (await entrances(page)).filter((m) => m.on.startsWith('LI') || /Artista/.test(m.text))
  expect(entered.length, JSON.stringify(entered)).toBe(1)
  await closeControl(page)
})

test('the set in both themes', async ({ page }) => {
  await open(page)
  const width = test.info().project.name === 'mobile' ? 375 : 1280
  await page.setViewportSize({ width, height: 800 })
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await settled(page)
    await page.screenshot({ path: `${SHOTS}/motion-set-${colorScheme}-${width}.png` })
  }
})

// Acceptance criteria of the visual refresh, slice 18: «Crear» travels to the session.
import type { Page, Route } from '@playwright/test'
import { count, expect, setDots, signIn, sql, test } from './helpers'

const SHOTS = process.env.SHOTS_DIR ?? 'e2e/.screens'
const PHASES = ['warm', 'rise', 'known', 'peak', 'close']

interface Seen {
  from: string
  to: string
  ready: boolean | string
  finished: boolean
  animations: { pseudo: string; duration: number; blurs: boolean }[]
}
const seen = (page: Page) => page.evaluate(() => (window as unknown as { seen: Seen[] }).seen)

/** Notes every view transition the app asks for, and what the browser animates in it. */
async function watchTransitions(page: Page) {
  await page.addInitScript(() => {
    const list: Seen[] = []
    Object.assign(window, { seen: list })
    const original = document.startViewTransition?.bind(document)
    if (!original) return
    document.startViewTransition = ((update: () => unknown) => {
      const entry: Seen = { from: location.pathname, to: '', ready: false, finished: false, animations: [] }
      list.push(entry)
      const transition = original(async () => {
        await update()
        entry.to = location.pathname
      })
      transition.ready.then(
        () => {
          entry.animations = document.getAnimations().flatMap((a) => {
            const pseudo = (a.effect as KeyframeEffect | null)?.pseudoElement
            return pseudo?.startsWith('::view-transition')
              ? [{
                  pseudo,
                  duration: Number(a.effect!.getComputedTiming().duration),
                  blurs: (a.effect as KeyframeEffect).getKeyframes().some((k) => String(k.filter ?? '').includes('blur')),
                }]
              : []
          })
          entry.ready = true
        },
        (error) => (entry.ready = String(error)),
      )
      transition.finished.then(() => (entry.finished = true))
      return transition
    }) as typeof document.startViewTransition
  })
}

let problems: string[] = []
/** A request broken on purpose is logged by the browser itself: only those tests leave it out. */
let brokenOnPurpose = false
test.beforeEach(async ({ page }) => {
  await sql('delete from sets')
  problems = []
  brokenOnPurpose = false
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (m) => {
    if (brokenOnPurpose && m.text().startsWith('Failed to load resource')) return
    if (m.type() === 'error' || /Content Security Policy|view.?transition/i.test(m.text())) problems.push(m.text())
  })
  await watchTransitions(page)
})
test.afterEach(() => expect(problems).toEqual([]))

const submit = (page: Page) => page.getByRole('button', { name: /^(Crear sesión|Create set)$/ })
const isSetRead = (url: URL) => /^\/api\/sets\/[^/]+$/.test(url.pathname)
const wide = (page: Page) => page.viewportSize()!.width >= 1024

async function openCreate(page: Page) {
  await signIn(page.request)
  await page.goto('/crear')
  await expect(page.getByRole('button', { name: /^(Quitar a|Remove) /, includeHidden: true }).first()).toBeAttached()
}

/** The POSTs and the reads of a set, in the order they happen. */
function traffic(page: Page) {
  const log: string[] = []
  page.on('request', (r) => {
    const url = new URL(r.url())
    if (r.method() === 'POST' && url.pathname === '/api/sets') log.push('POST')
    if (r.method() === 'GET' && isSetRead(url)) log.push(`GET on ${new URL(page.url()).pathname}`)
  })
  return log
}

/** Keeps every read of a set waiting until released. */
async function holdReads(page: Page) {
  const held: Route[] = []
  let open = false
  await page.route(isSetRead, async (route) => {
    if (route.request().method() !== 'GET' || open) return route.fallback()
    held.push(route)
  })
  return {
    count: () => held.length,
    release: async () => {
      open = true
      for (const route of held.splice(0)) await route.fallback()
    },
  }
}

async function arrived(page: Page) {
  await expect(page).toHaveURL(/\/sesiones\/[0-9a-f-]+$/)
  await expect(setDots(page)).toBeVisible()
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0)
}

/** Names still on elements, which would stop the glass inside them from seeing the background. */
const namesLeft = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('body, body *')]
      .filter((e) => getComputedStyle(e).viewTransitionName !== 'none')
      .map((e) => `${e.tagName}.${e.className}`))

async function expectTravel(page: Page, transition: Seen) {
  expect(transition.from).toBe('/crear')
  expect(transition.to).toMatch(/^\/sesiones\//)
  expect(transition.ready).toBe(true)
  const pseudos = transition.animations.map((a) => a.pseudo)
  // Old and new under one name: the element travels instead of fading where it is.
  const travels = [...PHASES.map((p) => `ph-${p}`), 'title', ...(wide(page) ? ['panel', 'action'] : [])]
  for (const name of travels) {
    expect.soft(pseudos, name).toContain(`::view-transition-old(${name})`)
    expect.soft(pseudos, name).toContain(`::view-transition-new(${name})`)
    const group = transition.animations.find((a) => a.pseudo === `::view-transition-group(${name})`)
    expect.soft(group?.duration, `${name} duration`).toBe(520)
  }
}

for (const [width, height] of [[375, 667], [390, 844], [1280, 800], [1440, 900]] as const) {
  test(`at ${width}x${height} the phases, the title and the rest travel from «Crear» to the session`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await openCreate(page)
    const log = traffic(page)
    await submit(page).click()
    await arrived(page)
    await expect.poll(async () => (await seen(page)).map((t) => t.finished)).toEqual([true])
    await expectTravel(page, (await seen(page))[0]!)
    // The set is read while «Crear» is still on screen, and not asked for again.
    expect(log).toEqual(['POST', 'GET on /crear'])
    expect(await namesLeft(page)).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
    if (width === 375 || width === 1280) await page.screenshot({ path: `${SHOTS}/sesion-recien-creada-${width}.png`, fullPage: true })
  })
}

for (const scheme of ['light', 'dark'] as const) {
  test(`without transparencies, ${scheme}, the travel blurs nothing`, async ({ page }) => {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-color-scheme', value: scheme },
        { name: 'prefers-reduced-transparency', value: 'reduce' },
      ],
    })
    await openCreate(page)
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.glass)).toBe('off')
    await submit(page).click()
    await arrived(page)
    await expect.poll(async () => (await seen(page)).map((t) => t.finished)).toEqual([true])
    const [transition] = await seen(page)
    await expectTravel(page, transition!)
    expect(transition!.animations.filter((a) => a.blurs).map((a) => a.pseudo)).toEqual([])
  })
}

test('in English, with the keyboard and twice in a row: each creation travels once, and back returns to «Crear»', async ({ page }) => {
  await openCreate(page)
  await page.evaluate(() => localStorage.setItem('setcraft.locale', 'en'))
  await page.reload()
  for (let round = 1; round <= 2; round++) {
    await submit(page).focus()
    await page.keyboard.press('Enter')
    await arrived(page)
    await expect.poll(async () => (await seen(page)).map((t) => t.finished)).toEqual(Array(round).fill(true))
    await expectTravel(page, (await seen(page))[round - 1]!)
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => document.activeElement!.checkVisibility() && document.activeElement !== document.body)).toBe(true)
    await page.goBack()
    await expect(submit(page)).toBeVisible()
    expect(await namesLeft(page)).toEqual([])
  }
  expect((await seen(page)).length).toBe(2)
  expect(await count('sets')).toBe(2)
})

for (const when of ['before opening «Crear»', 'with «Crear» already open'] as const) {
  test(`reduced motion set ${when}: no view transition and nothing animates`, async ({ page }) => {
    if (when === 'before opening «Crear»') await page.emulateMedia({ reducedMotion: 'reduce' })
    await openCreate(page)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const log = traffic(page)
    await submit(page).click()
    await arrived(page)
    expect(await seen(page)).toEqual([])
    const moving = await page.evaluate(() =>
      document.getAnimations().filter((a) => Number(a.effect?.getComputedTiming().duration) > 10).length)
    expect(moving).toBe(0)
    expect(log[0]).toBe('POST')
    expect(await count('sets')).toBe(1)
  })
}

test('a browser without View Transitions goes straight to the session', async ({ page }) => {
  await page.addInitScript(() => {
    delete (Document.prototype as { startViewTransition?: unknown }).startViewTransition
    delete (document as { startViewTransition?: unknown }).startViewTransition
  })
  await openCreate(page)
  expect(await page.evaluate(() => 'startViewTransition' in document)).toBe(false)
  const log = traffic(page)
  await submit(page).click()
  await arrived(page)
  // The change is direct here: whether the set is read before or after leaving is not asked for.
  expect(log.map((l) => l.split(' ')[0])).toEqual(['POST', 'GET'])
  expect(await count('sets')).toBe(1)
  expect(await namesLeft(page)).toEqual([])
})

test('while the set is being read «Crear» stays, in progress, and pressing again creates nothing', async ({ page }) => {
  await openCreate(page)
  const log = traffic(page)
  const reads = await holdReads(page)
  // Its name changes while it works.
  const button = page.getByRole('main').getByRole('button', { name: /^(Crear sesión|Creando)/ })
  await button.click()
  await expect.poll(reads.count).toBe(1)
  await expect(page).toHaveURL(/\/crear$/)
  expect(await seen(page)).toEqual([])
  await expect(button).toHaveAttribute('aria-disabled', 'true')
  await button.click({ force: true })
  await button.press('Enter')
  expect(log).toEqual(['POST', 'GET on /crear'])
  await reads.release()
  await arrived(page)
  expect(await count('sets')).toBe(1)
})

for (const [name, fail] of [
  ['answers 500', (route: Route) => route.fulfill({ status: 500, json: { error: 'internal' } })],
  ['is cut off', (route: Route) => route.abort()],
] as const) {
  test(`the read after creating ${name}, once: the session still opens, created only once`, async ({ page }) => {
    brokenOnPurpose = true
    await openCreate(page)
    const log = traffic(page)
    let failed = 0
    await page.route(isSetRead, (route) => {
      if (route.request().method() !== 'GET' || failed) return route.fallback()
      failed++
      return fail(route)
    })
    await submit(page).click()
    await arrived(page)
    expect(failed).toBe(1)
    await expect(page.getByText('No sabemos si se ha creado')).toHaveCount(0)
    expect(log.filter((l) => l === 'POST')).toHaveLength(1)
    expect(await count('sets')).toBe(1)
  })

  test(`every read of the new set ${name}: it lands on its page, which says so and lets retry`, async ({ page }) => {
    brokenOnPurpose = true
    await openCreate(page)
    const log = traffic(page)
    let down = true
    await page.route(isSetRead, (route) => (route.request().method() === 'GET' && down ? fail(route) : route.fallback()))
    await submit(page).click()
    await expect(page).toHaveURL(/\/sesiones\/[0-9a-f-]+$/)
    const retry = page.getByRole('main').getByRole('button', { name: 'Volver a cargar' })
    await expect(retry).toBeVisible()
    await expect(page.getByText('No sabemos si se ha creado')).toHaveCount(0)
    down = false
    await retry.click()
    await arrived(page)
    expect(log.filter((l) => l === 'POST')).toHaveLength(1)
    expect(await count('sets')).toBe(1)
  })
}

test('leaving «Crear» while the set is being read is respected', async ({ page }) => {
  await openCreate(page)
  const reads = await holdReads(page)
  await submit(page).click()
  await expect.poll(reads.count).toBe(1)
  // The brand link goes home at any width.
  await page.getByRole('banner').getByRole('link').first().click()
  await expect(page).toHaveURL(/:\d+\/$/)
  const answered = page.waitForResponse((r) => isSetRead(new URL(r.url())))
  await reads.release()
  await (await answered).finished()
  // What the app does with the answer happens in the following frames.
  await page.evaluate(() => new Promise((done) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(done)), 300)))
  await expect(page).toHaveURL(/:\d+\/$/)
  expect(await seen(page)).toEqual([])
  expect(await count('sets')).toBe(1)
})

test('a read after creating that never answers does not leave «Crear» waiting forever', async ({ page }) => {
  brokenOnPurpose = true
  await openCreate(page)
  const log = traffic(page)
  let held = 0
  await page.route(isSetRead, (route) => {
    if (route.request().method() !== 'GET' || held) return route.fallback()
    held++
  })
  await submit(page).click()
  // The app gives a request 10 seconds.
  await expect(page).toHaveURL(/\/sesiones\/[0-9a-f-]+$/, { timeout: 15_000 })
  await arrived(page)
  expect(held).toBe(1)
  expect(log.filter((l) => l === 'POST')).toHaveLength(1)
  expect(await count('sets')).toBe(1)
})

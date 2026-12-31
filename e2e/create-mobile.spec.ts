// Acceptance criteria of the visual refresh, slice 9: «Crear» on a phone, with bottom sheets.
import type { Page } from '@playwright/test'
import { RECCOBEATS } from './env'
import { closeControl, count, expect, openControl, signIn, spotifyMode, sql, test } from './helpers'

const SHOTS = process.env.SHOTS_DIR ?? 'e2e/.screens'
const PHASES = ['warm', 'rise', 'known', 'peak', 'close']
const CONTROLS = ['duration', 'profile', 'bpm', 'artists', 'mustHaves', 'popularity']
const SIZES = [[375, 667], [390, 844], [1280, 800], [1440, 900]] as const

async function catalog(down: boolean) {
  expect((await fetch(`${RECCOBEATS}/_mode`, { method: 'POST', body: JSON.stringify({ down }) })).ok).toBe(true)
}

let problems: string[] = []
test.beforeEach(async ({ page }, info) => {
  // Sizes are set by each test: one project is enough.
  test.skip(info.project.name !== 'mobile', 'sets its own viewports')
  await sql('delete from sets')
  await catalog(false)
  problems = []
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (m) => /Content Security Policy/i.test(m.text()) && problems.push(m.text()))
  await page.exposeFunction('reportViolation', (what: string) => problems.push(what))
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      ;(window as unknown as { reportViolation(s: string): void }).reportViolation(`CSP ${e.violatedDirective} ${e.blockedURI}`)
    })
  })
  await page.setViewportSize({ width: 375, height: 667 })
})
test.afterEach(() => expect(problems).toEqual([]))
test.afterAll(async () => {
  await catalog(false)
  await spotifyMode()
})

const submit = (page: Page) => page.getByRole('button', { name: /^(Crear sesión|Create set)$/ })
const sheet = (page: Page) => page.locator('dialog[open]:has([data-sheet-close])')
const trigger = (page: Page, id: string) => page.locator(`[data-token="${id}"], [data-tape="${id}"]`)
const removers = (page: Page) => page.getByRole('button', { name: /^(Quitar a|Remove) /, includeHidden: true })
const search = (page: Page) => page.getByRole('searchbox')

async function openCreate(page: Page) {
  await signIn(page.request)
  await page.goto('/crear')
  await expect(removers(page).first()).toBeAttached()
}

function posts(page: Page) {
  const bodies: unknown[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/sets') bodies.push(r.postDataJSON())
  })
  return bodies
}

/** Every part of the screen that must be seen at once, whole and not covered. */
async function expectFits(page: Page, rows = 5, label = '') {
  const parts = page.locator('[data-token], [data-tape]')
  await expect(page.locator('[data-tape]:visible'), label).toHaveCount(rows)
  await expect(submit(page), label).toBeInViewport({ ratio: 1 })
  for (const part of [...(await parts.filter({ visible: true }).all()), submit(page)]) {
    await expect(part, label).toBeInViewport({ ratio: 1 })
    const covered = await part.evaluate((el) => {
      const r = el.getBoundingClientRect()
      return [r.top + 3, r.bottom - 3]
        .map((y) => document.elementFromPoint(r.left + r.width / 2, y))
        .filter((hit) => !hit || (!el.contains(hit) && !hit.contains(el) && !el.closest('li')?.contains(hit)))
        .map((hit) => `${el.textContent?.trim().slice(0, 30)} under ${hit?.tagName}`)
    })
    expect(covered, label).toEqual([])
  }
  const over = await page.evaluate(() => ({
    x: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    y: document.documentElement.scrollHeight - document.documentElement.clientHeight,
  }))
  expect(over, label).toEqual({ x: 0, y: 0 })
}

/** Nothing scrolls sideways, on the page or inside the open sheet, and no text is cut. */
async function noOverflow(page: Page, label = '') {
  const over = await page.evaluate(() => {
    const width = document.documentElement.clientWidth
    const all = [...document.querySelectorAll<HTMLElement>('main *, dialog[open] *')]
      .filter((el) => el.checkVisibility() && !el.closest('.sr-only'))
    return {
      page: document.documentElement.scrollWidth - width,
      outside: all.filter((el) => el.getBoundingClientRect().right > width + 1).map((el) => el.tagName).slice(0, 5),
      sideways: all
        .filter((el) => /(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.scrollWidth > el.clientWidth + 1)
        .map((el) => `${el.tagName} ${el.className}`),
      clipped: all
        .filter((el) => getComputedStyle(el).textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth)
        .map((el) => el.textContent),
    }
  })
  expect(over, label).toEqual({ page: 0, outside: [], sideways: [], clipped: [] })
}

/** Controls of the screen or of the open sheet smaller than 44px. */
const small = (page: Page) =>
  page.evaluate(() => {
    const root = document.querySelector('dialog[open]') ?? document.body
    return [...root.querySelectorAll<HTMLElement>('button, a[href], input:not([type=hidden]), summary')]
      .filter((el) => el.checkVisibility({ opacityProperty: false }) && !el.closest('.sr-only, [inert]'))
      .map((el) => {
        // A switch or a radio is pressed by its whole label.
        const hit = el.matches('input[type=checkbox], input[type=radio]') ? (el.closest('label') ?? el) : el
        const r = hit.getBoundingClientRect()
        return r.width < 43.5 || r.height < 43.5
          ? `${el.tagName} ${el.getAttribute('aria-label') ?? el.textContent?.trim()} ${r.width}x${r.height}`
          : ''
      })
      .filter(Boolean)
  })

// ---------- It all fits ----------

for (const [width, height] of [[375, 667], [390, 844]] as const) {
  for (const locale of ['es', 'en'] as const) {
    test(`sentence, five phases and button fit without scroll at ${width}x${height} (${locale})`, async ({ page }) => {
      await page.setViewportSize({ width, height })
      await openCreate(page)
      await page.evaluate((l) => localStorage.setItem('setcraft.locale', l), locale)
      await page.reload()
      await expect(removers(page).first()).toBeAttached()
      await expectFits(page, 5, 'default')
      expect(await small(page)).toEqual([])
      await openControl(page, 'duration')
      await page.locator('#duration').fill('180')
      await closeControl(page)
      await expectFits(page, 5, '180 min')
      // Techno has no «known» phase of its own: whatever it shows must fit.
      await openControl(page, 'profile')
      await page.getByRole('radio', { name: /Techno/ }).check()
      await closeControl(page)
      await expectFits(page, await page.locator('[data-tape]:visible').count(), 'techno')
    })
  }
}

// ---------- Sheets ----------

test('each token and row opens a modal sheet, closed in every way, giving the focus back', async ({ page }) => {
  await openCreate(page)
  for (const id of [...CONTROLS, ...PHASES]) {
    for (const way of ['x', 'Escape', 'scrim']) {
      const label = `${id} by ${way}`
      await trigger(page, id).focus()
      await page.keyboard.press('Enter')
      await expect(sheet(page), label).toHaveCount(1)
      await expect(sheet(page).locator(`[data-editor="${id}"]`), label).toBeVisible()
      await expect(sheet(page).locator('[data-editor]:visible'), label).toHaveCount(1)
      expect(await sheet(page).evaluate((d) => d.matches(':modal')), label).toBe(true)
      await expect(sheet(page).getByRole('heading').first(), label).toBeFocused()
      if (way === 'x') await sheet(page).locator('[data-sheet-close]').click()
      else if (way === 'Escape') await page.keyboard.press('Escape')
      else await page.mouse.click(187, 20)
      await expect(sheet(page), label).toHaveCount(0)
      await expect(trigger(page, id), label).toBeFocused()
    }
  }
})

test('in every sheet: 44px targets, no sideways scroll, focus stays inside and is visible', async ({ page }) => {
  // What enters starts smaller (scale .97): without motion the targets are measured at their size.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openCreate(page)
  for (const [width, height] of [[375, 667], [390, 844], [844, 390]] as const) {
    await page.setViewportSize({ width, height })
    for (const id of [...CONTROLS, ...PHASES]) {
      const label = `${id} ${width}x${height}`
      await openControl(page, id)
      await expect(sheet(page).locator('[data-sheet-close]'), label).toBeInViewport({ ratio: 1 })
      await noOverflow(page, label)
      expect.soft(await small(page), label).toEqual([])
      for (let i = 0; i < 6; i++) {
        await page.keyboard.press('Tab')
        const focus = await page.evaluate(() => {
          const el = document.activeElement as HTMLElement
          const shown = (node: Element | null) => !!node && getComputedStyle(node).outlineStyle !== 'none'
          return {
            inside: el === document.body || !!el.closest('dialog[open]'),
            visible: el === document.body || shown(el) || shown(el.closest('label')) || shown(el.parentElement),
            what: `${el.tagName} ${el.getAttribute('aria-label') ?? el.textContent?.slice(0, 20)}`,
          }
        })
        expect({ ...focus, what: '' }, `${label}: ${focus.what}`).toEqual({ inside: true, visible: true, what: '' })
      }
      await closeControl(page)
    }
    await noOverflow(page, `${width}`)
  }
})

test('no sideways scroll on the screen at the four sizes', async ({ page }) => {
  await openCreate(page)
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height })
    await noOverflow(page, `${width}x${height}`)
  }
})

// ---------- The reference line ----------

/** Top of the title and of the close button of the sheet, once it has stopped moving. */
async function line(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))))
  const title = (await sheet(page).getByRole('heading').first().boundingBox())!
  const close = (await sheet(page).locator('[data-sheet-close]').boundingBox())!
  return { title: Math.round(title.y), close: Math.round(close.y) }
}

test('the line of the search sheet stays put: searching, results, none, failure, emptied', async ({ page }) => {
  await openCreate(page)
  await openControl(page, 'artists')
  const before = await line(page)
  const field = async () => Math.round((await search(page).boundingBox())!.y)
  let release!: () => void
  const held = new Promise<void>((done) => (release = done))
  await page.route('**/api/artists?*', async (route) => {
    await held
    await route.continue()
  })
  await search(page).fill('tres')
  expect(await line(page), 'searching').toEqual(before)
  release()
  await expect(page.getByRole('button', { name: 'Añadir a tres 1' })).toBeInViewport({ ratio: 1 })
  expect(await line(page), 'results').toEqual(before)
  const atResults = await field()
  await search(page).fill('')
  await expect(page.getByRole('button', { name: 'Añadir a tres 1' })).toHaveCount(0)
  expect(await line(page), 'emptied').toEqual(before)
  await page.unroute('**/api/artists?*')
  await page.route('**/api/artists?*', (route) => route.fulfill({ status: 500, body: '' }))
  await search(page).fill('uno')
  await expect(page.getByRole('button', { name: 'Buscar otra vez' })).toBeInViewport()
  expect(await line(page), 'failure').toEqual(before)
  expect(await field(), 'field with a failure').toBe(atResults)
})

test('with only two chosen, the results are whole and can be added from the short sheet', async ({ page }) => {
  await openCreate(page)
  await openControl(page, 'artists')
  while ((await removers(page).count()) > 2) await removers(page).last().click()
  const before = await line(page)
  await search(page).fill('tres')
  const add = page.getByRole('button', { name: 'Añadir a tres 1' })
  await expect(add).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/crear-buscador-dos-elegidos-375x667.png` })
  expect(await line(page), 'results').toEqual(before)
  // By keyboard: from the field to the link and then to the button of the first result.
  await search(page).focus()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await expect(add).toBeFocused()
  await expect(add).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Enter')
  await expect(removers(page)).toHaveCount(3)
})

test('the line of each sheet stays put while its contents change and are restored', async ({ page }) => {
  await openCreate(page)
  const moved: string[] = []
  const check = async (before: object, label: string) => {
    const now = await line(page)
    if (JSON.stringify(now) !== JSON.stringify(before)) moved.push(`${label}: ${JSON.stringify(before)} -> ${JSON.stringify(now)}`)
  }
  for (const [id, input, bad, good] of [['duration', '#duration', '5', '60'], ['bpm', '[data-editor="bpm"] input[inputmode]', '5', '126']] as const) {
    await openControl(page, id)
    const field = sheet(page).locator(input)
    const before = await line(page)
    await field.fill(bad)
    await expect(field).toHaveAttribute('aria-invalid', 'true')
    await check(before, `${id} with an error`)
    await field.fill(good)
    await check(before, `${id} corrected`)
    await closeControl(page)
  }
  await openControl(page, 'artists')
  const before = await line(page)
  while ((await removers(page).count()) > 2) await removers(page).last().click()
  await check(before, 'artists with 2 chosen and their notice')
  await sheet(page).getByRole('button', { name: 'Restaurar los iniciales' }).click()
  await expect(removers(page)).toHaveCount(12)
  await check(before, 'artists restored')
  expect(moved).toEqual([])
})

// ---------- Fewer than 3 artists ----------

for (const chosen of [2, 0]) {
  test(`with ${chosen} artists, «Crear sesión» opens their sheet at the search and says so, sending nothing`, async ({ page }) => {
    await openCreate(page)
    const bodies = posts(page)
    await openControl(page, 'artists')
    while ((await removers(page).count()) > chosen) await removers(page).last().click()
    await closeControl(page)
    await expectFits(page, 5, 'few artists, closed')
    for (const attempt of [1, 2]) {
      await submit(page).click({ force: true })
      await expect(sheet(page).locator('[data-editor="artists"]'), `${attempt}`).toBeVisible()
      await expect(search(page), `${attempt}`).toBeFocused()
      const toast = page.locator('[data-toast]:not([inert])')
      await expect(toast).toHaveCount(1)
      await expect(toast.getByText('Elige al menos 3 artistas')).toBeInViewport({ ratio: 1 })
      const box = (await toast.boundingBox())!
      expect(box.y + box.height, 'on top, not over «Crear»').toBeLessThan((await submit(page).boundingBox())!.y)
      if (attempt === 1) await page.screenshot({ path: `${SHOTS}/crear-pocos-artistas-${chosen}-375x667.png` })
      await sheet(page).locator('[data-sheet-close]').click()
    }
    expect(bodies).toEqual([])
    // Once fixed, nothing stays locked.
    await openControl(page, 'artists')
    await sheet(page).getByRole('button', { name: 'Restaurar los iniciales' }).click()
    await closeControl(page)
    await submit(page).click()
    await expect(page).toHaveURL(/\/sesiones\/[0-9a-f-]{36}$/)
    expect(bodies).toHaveLength(1)
  })
}

test('an invalid value hidden in a closed sheet is shown when «Crear sesión» is pressed', async ({ page }) => {
  await openCreate(page)
  const bodies = posts(page)
  await openControl(page, 'duration')
  await page.locator('#duration').fill('5')
  await closeControl(page)
  await submit(page).click({ force: true })
  await expect(page.getByText('Entre 20 y 240 minutos.').filter({ visible: true }).first()).toBeInViewport()
  expect(bodies).toEqual([])
})

// ---------- Creating ----------

test('while creating the button spins and nothing moves; a failure gives it back', async ({ page }) => {
  await openCreate(page)
  const bodies = posts(page)
  const button = page.locator('button[type="submit"]')
  const spots = () =>
    page.locator('[data-token]').evaluateAll((all) =>
      all.map((el) => Math.round(el.getBoundingClientRect().top)))
  const before = await spots()
  let release!: () => void
  const held = new Promise<void>((done) => (release = done))
  await page.route('**/api/sets', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    await held
    await route.fulfill({ status: 500, body: '' })
  })
  await submit(page).click()
  await expect(page.getByRole('status').filter({ hasText: 'Creando tu sesión…' })).toHaveCount(1)
  await expect.poll(async () => Math.round((await button.boundingBox())!.width), 'closed into a circle').toBeLessThan(80)
  await expect(button).toBeInViewport({ ratio: 1 })
  expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  expect(await spots(), 'creating').toEqual(before)
  await expectFits(page, 5, 'creating')
  await button.click({ force: true })
  await page.screenshot({ path: `${SHOTS}/crear-creando-375x667.png` })
  release()
  await expect(page.getByText('Algo ha fallado. Tus ajustes siguen aquí.').filter({ visible: true }).first()).toBeInViewport()
  expect(bodies).toHaveLength(1)
  await closeControl(page)
  await expect.poll(async () => Math.round((await button.boundingBox())!.width), 'open again').toBeGreaterThan(300)
  await expect(submit(page)).not.toHaveAttribute('aria-disabled', 'true')
  await expect(submit(page)).toBeInViewport({ ratio: 1 })
  await noOverflow(page)
  await page.unroute('**/api/sets')
  await submit(page).click()
  await expect(page).toHaveURL(/\/sesiones\//)
  expect(bodies).toHaveLength(2)
  expect(bodies[1]).toEqual(bodies[0])
})

test('the answer is lost on a phone: told on screen, button reachable, resent only by pressing', async ({ page }) => {
  await openCreate(page)
  const bodies = posts(page)
  await page.route('**/api/sets', (route) => (route.request().method() === 'POST' ? route.abort() : route.fallback()))
  await submit(page).click()
  await expect(page.getByText('No sabemos si se ha creado')).toHaveCount(1)
  await expect(page.getByText('No sabemos si se ha creado')).toBeInViewport({ ratio: 1 })
  await expect(page.getByText('Mira en tus sesiones antes de repetir.')).toBeInViewport({ ratio: 1 })
  await expect(submit(page)).toBeInViewport({ ratio: 1 })
  await noOverflow(page)
  await page.screenshot({ path: `${SHOTS}/crear-sin-confirmar-375x667.png` })
  expect(bodies).toHaveLength(1)
  expect(await count('sets')).toBe(0)
  // Every row can still be reached and opens its sheet.
  for (const id of [...CONTROLS, ...PHASES]) {
    await openControl(page, id)
    await expect(sheet(page).locator(`[data-editor="${id}"]`)).toBeVisible()
  }
  await closeControl(page)
  await page.unroute('**/api/sets')
  await submit(page).click()
  await expect(page).toHaveURL(/\/sesiones\//)
  expect(bodies).toHaveLength(2)
})

// ---------- Breakpoint ----------

test('widening and narrowing with each sheet open leaves a screen that works, keeping the values', async ({ page }) => {
  await openCreate(page)
  const bodies = posts(page)
  await openControl(page, 'duration')
  await page.locator('#duration').fill('90')
  await closeControl(page)
  for (const id of [...CONTROLS, ...PHASES]) {
    await openControl(page, id)
    await page.setViewportSize({ width: 1280, height: 800 })
    await expect(page.locator('dialog:modal'), id).toHaveCount(0)
    await expect(page.locator(`[data-editor="${id}"]`), id).toBeVisible()
    await expect(page.locator('[data-editor]:visible'), id).toHaveCount(1)
    await noOverflow(page, id)
    expect(await page.evaluate(() => !!document.querySelector('main')?.closest('[inert]')), id).toBe(false)
    // The page answers: another control opens with a plain click.
    await trigger(page, id === 'bpm' ? 'duration' : 'bpm').click()
    await expect(page.locator(`[data-editor="${id === 'bpm' ? 'duration' : 'bpm'}"]`), id).toBeVisible()
    await page.setViewportSize({ width: 375, height: 667 })
    await closeControl(page)
    await expect(page.locator('dialog[open]'), id).toHaveCount(0)
    await expectFits(page, 5, `${id} narrowed`)
  }
  await page.setViewportSize({ width: 1280, height: 800 })
  await submit(page).click()
  await expect(page).toHaveURL(/\/sesiones\//)
  expect(bodies).toHaveLength(1)
  expect(bodies[0]).toMatchObject({ duration: 90, profile: 'house', bpm: 126 })
})

// ---------- Appearance ----------

test('without transparencies nothing blurs; with reduced motion nothing slides', async ({ page }) => {
  await openCreate(page)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }, { name: 'prefers-reduced-motion', value: 'reduce' }],
  })
  for (const id of [...CONTROLS, ...PHASES]) {
    await openControl(page, id)
    const found = await page.evaluate(() => ({
      blur: [...document.querySelectorAll('*')]
        .flatMap((el) => ['', '::before', '::after', '::backdrop'].map((p) => getComputedStyle(el, p || null).backdropFilter))
        .filter((v) => v && v !== 'none'),
      moving: document.getAnimations()
        .filter((a) => Number(a.effect?.getComputedTiming().duration) > 1)
        .flatMap((a) => (a.effect as KeyframeEffect).getKeyframes())
        .filter((k) => 'transform' in k || 'translate' in k || 'scale' in k).length,
    }))
    expect(found, id).toEqual({ blur: [], moving: 0 })
    await closeControl(page)
  }
})

for (const [width, height] of [[375, 667], [390, 844]] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`screenshots of every sheet, ${scheme} at ${width}x${height}`, async ({ page }) => {
      await openCreate(page)
      await page.setViewportSize({ width, height })
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
      const name = `${scheme}-${width}x${height}`
      await page.screenshot({ path: `${SHOTS}/crear-${name}.png` })
      for (const id of [...CONTROLS, ...PHASES]) {
        await openControl(page, id)
        await page.screenshot({ path: `${SHOTS}/crear-hoja-${id}-${name}.png` })
        await closeControl(page)
      }
      await openControl(page, 'artists')
      await search(page).fill('tres')
      await expect(page.getByRole('button', { name: 'Añadir a tres 1' })).toBeVisible()
      await page.screenshot({ path: `${SHOTS}/crear-buscador-resultados-${name}.png` })
    })
  }
}

test('the answer is lost with a sheet open: the sheet closes and the notice is focused', async ({ page }) => {
  await openCreate(page)
  let lose = () => {}
  const held = new Promise<void>((resolve) => (lose = resolve))
  await page.route('**/api/sets', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    await held
    await route.abort()
  })
  await submit(page).click()
  await openControl(page, 'duration')
  await expect(sheet(page)).toHaveCount(1)
  lose()
  await expect(sheet(page)).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: 'No sabemos si se ha creado' })).toBeFocused()
})

test('sending from a field of a sheet closes it before the answer', async ({ page }) => {
  await openCreate(page)
  let lose = () => {}
  const held = new Promise<void>((resolve) => (lose = resolve))
  await page.route('**/api/sets', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    await held
    await route.abort()
  })
  await openControl(page, 'duration')
  await page.locator('#duration').press('Enter')
  await expect(sheet(page)).toHaveCount(0)
  await expect(page.getByText('Creando tu sesión…')).toBeVisible()
  lose()
  await expect(page.getByRole('status').filter({ hasText: 'No sabemos si se ha creado' })).toBeFocused()
})

for (const [width, height, lost] of [[844, 390, false], [375, 667, true]] as const) {
  test(`the foot of ${width}x${height} never covers what has the focus`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await openCreate(page)
    if (lost) {
      await page.route('**/api/sets', (route) => (route.request().method() === 'POST' ? route.abort() : route.fallback()))
      await submit(page).click()
      await expect(page.getByText('No sabemos si se ha creado')).toBeVisible()
    }
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.locator('[data-token="duration"]').focus()
    let rows = 0
    for (let i = 0; i < 20; i++) {
      await page.keyboard.press('Tab')
      const seen = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement
        const foot = document.querySelector('[data-foot]')!
        if (!el.matches('[data-token], [data-tape]')) return null
        return { name: el.textContent!.trim().slice(0, 30), row: el.matches('[data-tape]'), over: el.getBoundingClientRect().bottom - foot.getBoundingClientRect().top }
      })
      if (!seen) continue
      if (seen.row) rows++
      expect(seen.over, seen.name).toBeLessThanOrEqual(1)
    }
    expect(rows).toBeGreaterThanOrEqual(5)
  })
}

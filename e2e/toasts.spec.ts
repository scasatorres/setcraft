// Acceptance criteria of the visual refresh, slice 4: notifications and fixed lines.
import type { Locator, Page } from '@playwright/test'
import { expect, live, menuButton, signIn, spotifyMode, sql, test, openControl, setAction, setDots } from './helpers'
import {
  createSet, fromMenu, moreActions, openButton, openMore, openSet, pinButton, removeSong, removeSongByKeyboard, titles,
} from './set-edit'
import { deleteInSpotify, tracker } from './set-export'

const SHOTS = process.env.SHOTS_DIR ?? 'e2e/.screens'
const SIZES = [
  { width: 375, height: 667 },
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
]
const PHONE = SIZES[0]!

let problems: string[] = []
test.beforeEach(async ({ page }) => {
  await sql('delete from sets')
  problems = []
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (m) => /Content Security Policy/i.test(m.text()) && problems.push(m.text()))
  await page.route('https://open.spotify.com/**', (route) => route.fulfill({ status: 204 }))
})
test.afterEach(() => expect(problems).toEqual([]))

const onlyDesktop = () => test.skip(test.info().project.name !== 'desktop', 'mouse and keyboard: once is enough')
const onlyMobile = () => test.skip(test.info().project.name !== 'mobile', 'touch: once is enough')

/** The notification on screen, leaving out the one on its way out. */
const toast = (page: Page) => page.locator('[data-toast]:not([inert])')
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const undo = (page: Page) => toast(page).getByRole('button', { name: 'Deshacer', exact: true })

/** Moves the clock of the page; time also runs by itself, so callers leave a second of margin. */
const run = (page: Page, ms: number) => page.clock.runFor(ms)

async function opened(page: Page) {
  await page.clock.install()
  const { id } = await openSet(page)
  await expect(setDots(page)).toBeVisible()
  await expect.poll(async () => (await titles(page)).length).toBeGreaterThan(5)
  return { id, t: await titles(page) }
}

test('5 s after removing with the mouse, although the app puts the focus on Deshacer', async ({ page }) => {
  onlyDesktop()
  const { t } = await opened(page)
  await removeSong(page, t[0]!)
  await expect(undo(page)).toBeFocused()
  await page.mouse.move(2, 700)
  await run(page, 3800)
  await expect(toast(page)).toBeVisible()
  await run(page, 1300)
  await expect(toast(page)).toHaveCount(0)
  // The focus does not fall to the body.
  await expect.poll(() => page.evaluate(() => document.activeElement!.tagName)).not.toBe('BODY')
})

test('5 s after removing with a tap', async ({ page }) => {
  onlyMobile()
  const { t } = await opened(page)
  await openButton(page, t[0]!).tap()
  await moreActions(page, t[0]!).tap()
  await button(page, 'Quitar de esta sesión').tap()
  await expect(toast(page)).toBeVisible()
  await run(page, 3800)
  await expect(toast(page)).toBeVisible()
  await run(page, 1300)
  await expect(toast(page)).toHaveCount(0)
})

test('the pointer stops the time, which goes on with what was left', async ({ page }) => {
  onlyDesktop()
  const { t } = await opened(page)
  await removeSong(page, t[0]!)
  await page.mouse.move(2, 700)
  await run(page, 3000)
  await toast(page).hover()
  await run(page, 20_000)
  await expect(toast(page)).toBeVisible()
  // Held down, also.
  await page.mouse.down()
  await run(page, 20_000)
  await expect(toast(page)).toBeVisible()
  await page.mouse.up()
  await page.mouse.move(2, 700)
  // About 2 s were left: less than a whole new turn.
  await run(page, 800)
  await expect(toast(page)).toBeVisible()
  await run(page, 1500)
  await expect(toast(page)).toHaveCount(0)
})

test('the focus of the keyboard stops the time, also the one the app places after removing with it', async ({ page }) => {
  onlyDesktop()
  const { t } = await opened(page)
  await removeSongByKeyboard(page, t[0]!)
  await expect(undo(page)).toBeFocused()
  await page.mouse.move(2, 700)
  await run(page, 20_000)
  await expect(toast(page)).toBeVisible()
  const ring = await undo(page).evaluate((e) => {
    const s = getComputedStyle(e)
    return `${s.outlineStyle} ${s.outlineWidth} ${s.boxShadow}`
  })
  expect(ring).not.toBe('none 0px none')
  await page.keyboard.press('Tab')
  await expect(undo(page)).not.toBeFocused()
  await run(page, 5100)
  await expect(toast(page)).toHaveCount(0)

  // Escape from inside it: the focus goes back to the page, not to the body.
  await removeSongByKeyboard(page, t[1]!)
  await expect(undo(page)).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(toast(page)).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => document.activeElement!.tagName)).not.toBe('BODY')
})

test('5 s after a failure and after a ban made with the mouse, which the app focuses', async ({ page }) => {
  onlyDesktop()
  const { id, t } = await opened(page)
  await page.route(`**/api/sets/${id}/entries/*`, (route) => route.abort('connectionfailed'))
  await (await pinButton(page, t[1]!)).click()
  await expect(toast(page)).toContainText('No se ha confirmado el cambio')
  await page.mouse.move(2, 700)
  await run(page, 5100)
  await expect(toast(page)).toHaveCount(0)
  await page.unroute(`**/api/sets/${id}/entries/*`)

  await fromMenu(page, t[2]!, button(page, 'Vetar canción o artista'))
  await page.getByRole('dialog').getByRole('button', { name: 'Vetar', exact: true }).click()
  await expect(toast(page)).toContainText(t[2]!)
  await page.mouse.move(2, 700)
  await run(page, 5100)
  await expect(toast(page)).toHaveCount(0)
})

test('pressing Deshacer and letting go outside does not leave the time stopped', async ({ page }) => {
  onlyDesktop()
  const { t } = await opened(page)
  await removeSong(page, t[0]!)
  await undo(page).hover()
  await page.mouse.down()
  await page.mouse.move(2, 700, { steps: 5 })
  await page.mouse.up()
  // Let go outside: nothing is undone, and nothing holds the notification any more.
  await expect(openButton(page, t[0]!)).toHaveCount(0)
  await run(page, 6000)
  await expect(toast(page)).toHaveCount(0)
})

test('one at a time, errors as alerts, no close button and Deshacer puts the song back', async ({ page }) => {
  onlyDesktop()
  const { id, t } = await opened(page)
  await removeSong(page, t[0]!)
  await expect(toast(page)).toHaveCount(1)
  await expect(toast(page)).toContainText(`«${t[0]}» quitada`)
  await expect(toast(page).getByRole('button')).toHaveCount(1)
  await expect(page.getByRole('alert')).toHaveCount(0)
  const box = (await undo(page).boundingBox())!
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(43.5)

  await page.route(`**/api/sets/${id}/entries/*`, (route) => route.abort('connectionfailed'))
  await (await pinButton(page, t[1]!)).click()
  await expect(toast(page)).toContainText('No se ha confirmado el cambio')
  await expect(toast(page)).toHaveCount(1)
  await expect(page.getByRole('alert')).toContainText('No se ha confirmado el cambio')
  // Deshacer was on screen before the failure, so it is still offered.
  await expect(undo(page)).toBeVisible()
  // The one that left goes away from the page.
  await run(page, 1000)
  await expect(page.locator('[data-toast]')).toHaveCount(1)
  await page.unroute(`**/api/sets/${id}/entries/*`)
  await undo(page).click()
  await expect(openButton(page, t[0]!)).toBeVisible()

  await removeSong(page, t[2]!)
  await expect(toast(page)).toHaveCount(1)
  await undo(page).click()
  await expect(openButton(page, t[2]!)).toBeVisible()
  await expect.poll(() => titles(page)).toEqual(t)
  await expect(page.getByText(`«${t[2]}» quitada`)).toHaveCount(0)
})

test('Escape takes it away, but a menu, a dialog and the sections go first', async ({ page }) => {
  onlyDesktop()
  const { t } = await opened(page)
  await removeSong(page, t[0]!)
  await expect(toast(page)).toBeVisible()
  // From here no time passes: only Escape can take the notification away.
  await page.clock.pauseAt(Date.now() + 2000)

  await (await openMore(page, t[1]!)).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(toast(page)).toBeVisible()

  await fromMenu(page, t[1]!, button(page, 'Vetar canción o artista'))
  await expect(page.getByRole('dialog')).toContainText('¿Qué quieres vetar?')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(toast(page)).toBeVisible()

  await page.setViewportSize(PHONE)
  // The open song gets its step of history: it closes a menu opened before it arrives.
  await page.waitForURL(/cancion=/)
  await menuButton(page).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(toast(page)).toBeVisible()

  await page.keyboard.press('Escape')
  await expect(toast(page)).toHaveCount(0)
})

test('Escape empties a search with text before it takes the notification away', async ({ page }) => {
  onlyDesktop()
  await signIn(page.request)
  await page.clock.install()
  await page.goto('/crear')
  await page.route('**/api/sets', (route) =>
    route.request().method() === 'POST' ? route.fulfill({ status: 500, body: 'no' }) : route.continue(),
  )
  await openControl(page, 'artists')
  const search = page.getByLabel('Buscar en Spotify')
  await expect(search).toBeVisible()
  await button(page, 'Crear sesión').click()
  await expect(page.getByRole('alert')).toContainText('No se ha podido crear la sesión')
  await page.clock.pauseAt(Date.now() + 2000)
  await search.fill('Artista')
  await page.keyboard.press('Escape')
  await expect(search).toHaveValue('')
  await expect(toast(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(toast(page)).toHaveCount(0)
})

test('a swipe up takes it away; a short one, one down or a tap do not, nor do they undo', async ({ page }) => {
  onlyMobile()
  const { t } = await opened(page)
  await openButton(page, t[0]!).tap()
  await moreActions(page, t[0]!).tap()
  await button(page, 'Quitar de esta sesión').tap()
  await expect(toast(page)).toBeVisible()
  await page.clock.pauseAt(Date.now() + 1000)
  // The entrance has its own movement.
  await expect.poll(() => toast(page).evaluate((e) => e.getAnimations().length)).toBe(0)
  const cdp = await page.context().newCDPSession(page)
  const swipe = async (from: { x: number; y: number }, by: number) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] })
    for (let i = 1; i <= 8; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x, y: from.y + (by * i) / 8 }] })
    }
    // The finger rests before lifting. Moves sent all at once are a fling, and Chromium takes the next tap to stop it.
    await new Promise((resolve) => setTimeout(resolve, 200))
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x, y: from.y + by }] })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  const centre = async (locator: Locator) => {
    const b = (await locator.boundingBox())!
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
  }
  const text = async () => {
    const b = (await toast(page).boundingBox())!
    return { x: b.x + b.width / 3, y: b.y + b.height / 2 }
  }
  const rest = (await toast(page).boundingBox())!
  // Opening the detail may have brought it into view: from here the page must not scroll.
  const scrolled = await page.evaluate(() => window.scrollY)

  await swipe(await text(), -6)
  await expect.poll(async () => (await toast(page).boundingBox())!.y).toBe(rest.y)
  await swipe(await text(), 80)
  await expect.poll(async () => (await toast(page).boundingBox())!.y).toBe(rest.y)
  await expect(toast(page)).toBeVisible()

  // Starting on the button: it goes away without undoing.
  await swipe(await centre(undo(page)), -80)
  await run(page, 1000)
  await expect(toast(page)).toHaveCount(0)
  await expect(openButton(page, t[0]!)).toHaveCount(0)
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled)

  // From the text, too; and after it the notification is the usual one.
  await page.clock.resume()
  await openButton(page, t[1]!).tap()
  await moreActions(page, t[1]!).tap()
  await button(page, 'Quitar de esta sesión').tap()
  await expect(toast(page)).toContainText(`«${t[1]}» quitada`)
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000)
  await expect.poll(() => toast(page).evaluate((e) => e.getAnimations().length)).toBe(0)
  await swipe(await text(), -80)
  await run(page, 1000)
  await expect(toast(page)).toHaveCount(0)

  // Deshacer by touch.
  await page.clock.resume()
  await openButton(page, t[2]!).tap()
  await moreActions(page, t[2]!).tap()
  await button(page, 'Quitar de esta sesión').tap()
  await undo(page).tap()
  await expect(openButton(page, t[2]!)).toBeVisible()
})

test('after a finger lifts from it, the time goes on', async ({ page }) => {
  onlyMobile()
  const { t } = await opened(page)
  await openButton(page, t[0]!).tap()
  await moreActions(page, t[0]!).tap()
  await button(page, 'Quitar de esta sesión').tap()
  await expect(toast(page)).toBeVisible()
  const b = (await toast(page).boundingBox())!
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: b.x + b.width / 3, y: b.y + b.height / 2 }] })
  await run(page, 20_000)
  await expect(toast(page)).toBeVisible()
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await run(page, 5100)
  await expect(toast(page)).toHaveCount(0)
})

/** What moves or fades in each notification, noted as it starts. */
async function watchMotion(page: Page) {
  await page.evaluate(() => {
    const seen: { properties: string; duration: number }[] = []
    Object.assign(window, { seen })
    const note = (event: Event) => {
      const element = event.target as Element
      if (!element.matches('[data-toast]')) return
      for (const a of element.getAnimations()) {
        const frames = (a.effect as KeyframeEffect).getKeyframes()
        const skip = ['offset', 'computedOffset', 'easing', 'composite']
        seen.push({
          properties: [...new Set(frames.flatMap((f) => Object.keys(f)))].filter((k) => !skip.includes(k)).sort().join(),
          duration: Number(a.effect!.getTiming().duration),
        })
      }
    }
    document.addEventListener('animationstart', note, true)
    document.addEventListener('transitionrun', note, true)
  })
}
const motion = (page: Page) =>
  page.evaluate(() => (window as unknown as { seen: { properties: string; duration: number }[] }).seen)

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  test(`in and out with ${reducedMotion === 'reduce' ? 'only a 160 ms fade' : 'movement'} (${reducedMotion})`, async ({ page }) => {
    onlyDesktop()
    await page.emulateMedia({ reducedMotion })
    const { t } = await opened(page)
    await watchMotion(page)
    await removeSong(page, t[0]!)
    await expect.poll(async () => (await motion(page)).length).toBeGreaterThan(0)
    await expect.poll(() => toast(page).evaluate((e) => e.getAnimations().length)).toBe(0)
    const entering = (await motion(page)).length
    await page.keyboard.press('Escape')
    await expect.poll(async () => (await motion(page)).length).toBeGreaterThan(entering)
    const all = await motion(page)
    if (reducedMotion === 'reduce') {
      expect([...new Set(all.map((a) => `${a.properties} ${a.duration}`))]).toEqual(['opacity 160'])
    } else {
      expect(all.some((a) => /translate|transform/.test(a.properties))).toBe(true)
      expect([...new Set(all.map((a) => a.duration))]).toEqual([320])
    }
  })
}

/** Sideways overflow of the page and of the notification, and what of it is cut or out of the screen. */
const layout = (page: Page) =>
  page.evaluate(() => {
    const root = document.documentElement
    const bad: string[] = []
    if (root.scrollWidth > root.clientWidth) bad.push(`page ${root.scrollWidth - root.clientWidth}px`)
    const shown = document.querySelector('[data-toast]:not([inert])')!
    const box = shown.getBoundingClientRect()
    if (box.left < 7.5 || box.right > root.clientWidth - 7.5) bad.push(`margin ${box.left} ${root.clientWidth - box.right}`)
    if (box.top < 0) bad.push(`top ${box.top}`)
    if (box.width > 512.5) bad.push(`width ${box.width}`)
    if (box.height < 51.5) bad.push(`height ${box.height}`)
    if (Math.abs(box.left + box.width / 2 - root.clientWidth / 2) > 1) bad.push('not centred')
    for (const e of [shown, ...shown.querySelectorAll('*')]) {
      if (e.closest('.sr-only, svg') || !e.checkVisibility()) continue
      const s = getComputedStyle(e)
      if (s.textOverflow === 'ellipsis') bad.push('ellipsis')
      if (e.scrollWidth > e.clientWidth + 1 && s.display !== 'inline') bad.push(`${e.tagName} wider`)
      const r = e.getBoundingClientRect()
      if (r.left < box.left - 0.5 || r.right > box.right + 0.5 || r.bottom > box.bottom + 0.5) bad.push(`${e.tagName} out`)
    }
    // The sections of the header stay free on a wide screen.
    if (root.clientWidth >= 1024) {
      for (const link of document.querySelectorAll('header nav a')) {
        const r = link.getBoundingClientRect()
        if (r.left < box.right && r.right > box.left && r.top < box.bottom) bad.push(`covers ${link.textContent!.trim()}`)
      }
    }
    return bad
  })

test('long names fit at every size, the sections stay free and a phone gets Menú back', async ({ page }) => {
  onlyDesktop()
  await signIn(page.request)
  await page.clock.install()
  const id = await createSet(page.request, { name: 'W'.repeat(60) })
  await sql("update tracks set title = repeat('Wm', 90)")
  await page.goto(`/sesiones/${id}`)
  const t = await titles(page).then(async () => {
    await expect.poll(async () => (await titles(page)).length).toBeGreaterThan(5)
    return titles(page)
  })
  // Every song is called the same here: the first one.
  const long = (await titles(page)).find((title) => title.startsWith('Wm'))!
  await openButton(page, long).first().click()
  await moreActions(page, long).click()
  await button(page, 'Quitar de esta sesión').click()
  await expect(toast(page)).toContainText(t[0]!)
  await expect(toast(page)).not.toHaveClass(/toast-enter/)
  await page.clock.pauseAt(Date.now() + 2000)
  for (const size of [...SIZES, { width: 1024, height: 768 }]) {
    await page.setViewportSize(size)
    await expect.poll(() => layout(page), `${size.width}`).toEqual([])
  }
  // On a phone it sits over the header, and Escape gives the header back.
  await page.setViewportSize(PHONE)
  await page.keyboard.press('Escape')
  await run(page, 1000)
  await expect(page.locator('[data-toast]')).toHaveCount(0)
  await menuButton(page).click()
  await expect(page.getByRole('dialog')).toBeVisible()
})

const palette = (page: Page) =>
  page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement('div'))
    const token = (name: string) => {
      probe.style.color = `var(${name})`
      return getComputedStyle(probe).color
    }
    const shown = document.querySelector('[data-toast]:not([inert])')!
    const style = getComputedStyle(shown)
    const out = {
      tokens: [token('--solid'), token('--on-solid')],
      toast: [style.backgroundColor, style.color],
      blurred: [shown, ...shown.querySelectorAll('*')].filter((e) => getComputedStyle(e).backdropFilter !== 'none').length,
    }
    probe.remove()
    return out
  })

for (const scheme of ['light', 'dark'] as const) {
  test(`${scheme}: notifications and the fixed line use the tokens; screenshots`, async ({ page }) => {
    onlyDesktop()
    await page.emulateMedia({ colorScheme: scheme })
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-color-scheme', value: scheme },
        { name: 'prefers-reduced-transparency', value: 'reduce' },
      ],
    })
    const { id, t } = await opened(page)
    const [missing] = await sql('select spotify_id as id, name from artists order by spotify_id limit 1')
    await sql(`update sets set missing_artist_ids = array['${missing!.id}'] where id = '${id}'`)
    await page.reload()
    await expect.poll(async () => (await titles(page)).length).toBeGreaterThan(5)
    const shoot = async (name: string) => {
      for (const size of [PHONE, SIZES[2]!]) {
        await page.setViewportSize(size)
        await expect.poll(() => (name.startsWith('toast') ? layout(page) : Promise.resolve([]))).toEqual([])
        await page.screenshot({ path: `${SHOTS}/${name}-${scheme}-${size.width}.png` })
      }
    }
    const checked = async (name: string) => {
      await expect(toast(page)).toBeVisible()
      await expect(toast(page)).not.toHaveClass(/toast-enter/)
      await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000)
      await expect.poll(() => toast(page).evaluate((e) => e.getAnimations().length)).toBe(0)
      const seen = await palette(page)
      expect(seen.toast).toEqual(seen.tokens)
      expect(seen.blurred).toBe(0)
      await shoot(name)
      await page.clock.resume()
    }
    await shoot('line-incomplete')
    await removeSong(page, t[0]!)
    await checked('toast-removed')
    await page.route(`**/api/sets/${id}/entries/*`, (route) => route.abort('connectionfailed'))
    await (await pinButton(page, t[1]!)).click()
    await expect(toast(page)).toContainText('No se ha confirmado el cambio')
    await checked('toast-error')
    await page.unroute(`**/api/sets/${id}/entries/*`)

    await page.setViewportSize(SIZES[2]!)
    await spotifyMode({ itemsStatus: 500 })
    await setAction(page, 'Exportar a Spotify')
    await page.getByRole('dialog').getByRole('button', { name: 'Crear lista', exact: true }).click()
    await expect(toast(page)).toContainText('Exportación a medias')
    await expect(toast(page)).toContainText('No se duplica.')
    await checked('toast-partial')
    await spotifyMode()
    await page.setViewportSize(SIZES[2]!)
    await setAction(page, 'Reintentar exportación')
    await expect(toast(page)).toContainText(/Lista (creada|actualizada) en Spotify/)
    await checked('toast-exported')
  })
}

test('regenerating says it in the place of the last notification, for as long as it takes', async ({ page }) => {
  onlyDesktop()
  const { id } = await opened(page)
  let release = () => {}
  let held = new Promise<void>((done) => (release = done))
  await page.route(`**/api/sets/${id}/regenerate`, async (route) => {
    await held
    await route.continue()
  })
  const regenerate = async () => {
    await setAction(page, 'Regenerar lo no fijado')
    await page.getByRole('dialog').getByRole('button', { name: 'Regenerar', exact: true }).click()
    await page.mouse.move(2, 700)
  }
  // With nothing else on screen.
  await regenerate()
  await run(page, 20_000)
  await expect(toast(page)).toContainText('Buscando canciones')
  await expect(toast(page)).toContainText('Las fijadas se quedan.')
  for (const size of [PHONE, SIZES[2]!]) {
    await page.setViewportSize(size)
    await expect.poll(() => layout(page)).toEqual([])
    await page.screenshot({ path: `${SHOTS}/toast-progress-light-${size.width}.png` })
  }
  release()
  await expect(toast(page)).toContainText('Canciones cambiadas. Transiciones recalculadas.')
  await run(page, 5100)
  await expect(page.locator('[data-toast]')).toHaveCount(0)

  held = new Promise<void>((done) => (release = done))
  await page.setViewportSize(SIZES[2]!)
  const after = await titles(page)
  await removeSong(page, after[0]!)
  await expect(toast(page)).toContainText('quitada')
  // Its own time stops here: only the progress can take it away.
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 500)
  await regenerate()
  // A new one takes the place of the one before.
  await expect(toast(page)).toContainText('Buscando canciones', { timeout: 1500 })
  release()
  await expect(toast(page)).toContainText('Canciones cambiadas. Transiciones recalculadas.')
})

/** A fixed line: said on the page, with its mark, with no buttons of its own and no time limit. */
async function fixed(page: Page, text: RegExp) {
  const line = page.getByRole('main').getByRole('status').filter({ hasText: text })
  await expect(line).toBeVisible()
  await expect(line).toContainText(text)
  await expect(line).toContainText('!')
  await expect(line.getByRole('button')).toHaveCount(0)
  await expect(line.getByRole('link')).toHaveCount(0)
  return line
}

test('the fixed lines of a session: in their place, lasting, and gone after exporting again', async ({ page }) => {
  onlyDesktop()
  const playlists = await tracker()
  const { id } = await opened(page)
  const [missing] = await sql('select spotify_id as id from artists order by spotify_id limit 1')
  await sql(`update sets set missing_artist_ids = array['${missing!.id}'] where id = '${id}'`)
  await page.reload()
  await setAction(page, 'Exportar a Spotify')
  await page.getByRole('dialog').getByRole('button', { name: 'Crear lista', exact: true }).click()
  await expect(toast(page)).toContainText('Lista creada en Spotify')
  await deleteInSpotify((await playlists())[0]!.id)
  await setAction(page, 'Actualizar en Spotify')
  await page.getByRole('dialog').getByRole('button', { name: 'Actualizar la lista', exact: true }).click()
  const gone = /La lista ya no está en Spotify\. Parece que la borraste\./
  await fixed(page, gone)
  await run(page, 20_000)

  const incomplete = /Catálogo incompleto\. Esta sesión se hizo sin canciones de: /
  for (const size of SIZES) {
    await page.setViewportSize(size)
    for (const text of [incomplete, gone]) {
      const line = await fixed(page, text)
      const box = (await line.boundingBox())!
      expect(box.x + box.width).toBeLessThanOrEqual(size.width)
      if (size.width < 1024) expect(await line.evaluate((e) => getComputedStyle(e).position)).not.toMatch(/fixed|sticky/)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
    // The catalogue line, between the heading and the graph.
    const box = (await (await fixed(page, incomplete)).boundingBox())!
    const figure = (await page.locator('figure').first().boundingBox())!
    expect(box.y + box.height, `above the graph at ${size.width}`).toBeLessThanOrEqual(figure.y + 1)
    if (size.width === 375 || size.width === 1280) {
      await page.screenshot({ path: `${SHOTS}/line-gone-light-${size.width}.png`, fullPage: true })
    }
  }
  await page.setViewportSize(PHONE)
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.screenshot({ path: `${SHOTS}/line-gone-dark-375.png`, fullPage: true })
  await page.setViewportSize(SIZES[2]!)
  await page.screenshot({ path: `${SHOTS}/line-gone-dark-1280.png`, fullPage: true })

  // Goes when the session is exported again.
  await setAction(page, 'Exportar a Spotify')
  await page.getByRole('dialog').getByRole('button', { name: 'Crear lista', exact: true }).click()
  await expect(toast(page)).toContainText('Lista creada en Spotify')
  await expect(page.getByRole('main').getByRole('status').filter({ hasText: gone })).toHaveCount(0)
})

test('not knowing whether the set was made stays on Crear until leaving or sending again', async ({ page }) => {
  onlyDesktop()
  await signIn(page.request)
  await page.clock.install()
  await page.goto('/crear')
  let answer: 'cut' | 'hold' = 'cut'
  await page.route('**/api/sets', (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    return answer === 'cut' ? route.abort('connectionfailed') : undefined
  })
  const submit = button(page, 'Crear sesión')
  await submit.click()
  const said = page.getByText(/No sabemos si se ha creado/)
  await expect(said).toBeVisible()
  await expect(page.getByText(/Mira (en )?tus sesiones antes de repetir/)).toBeVisible()
  const toList = page.getByRole('main').getByRole('link', { name: 'Ir a mis sesiones' })
  await expect(toList).toBeVisible()
  await run(page, 20_000)
  await expect(said).toBeVisible()
  await expect(toast(page)).toHaveCount(0)
  for (const size of SIZES) {
    await page.setViewportSize(size)
    expect((await said.boundingBox())!.y, `${size.width}`).toBeLessThan((await submit.boundingBox())!.y)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
    if (size.width === 375 || size.width === 1280) {
      for (const scheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: scheme })
        await said.scrollIntoViewIfNeeded()
        await page.screenshot({ path: `${SHOTS}/line-unconfirmed-${scheme}-${size.width}.png` })
      }
    }
  }
  await toList.click()
  await expect(page).not.toHaveURL(/\/crear/)
  await page.getByRole('navigation').getByRole('link', { name: 'Sesiones' }).first().waitFor()
  await page.goto('/crear')
  await expect(submit).toBeVisible()
  await expect(said).toHaveCount(0)

  await submit.click()
  await expect(said).toBeVisible()
  answer = 'hold'
  await submit.click()
  await expect(said).toHaveCount(0)
})

test('account messages are notifications, also in English, and the failures are alerts', async ({ page }) => {
  onlyDesktop()
  await signIn(page.request)
  await page.goto('/cuenta')
  await page.getByRole('radio', { name: 'English' }).check()
  await expect(toast(page)).toContainText('Language changed')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.route('**/api/auth/logout', (route) => route.abort('connectionfailed'))
  await button(page, 'Sign out on this device').click()
  await expect(page.getByRole('alert')).toContainText('You are still signed in')
  await expect(toast(page)).toHaveCount(1)
  await page.getByRole('radio', { name: 'Español' }).check()
  await expect(toast(page)).toContainText('Idioma cambiado')
  await expect(toast(page)).toHaveCount(1)
  await button(page, 'Salir en este dispositivo').click()
  await expect(live(page, page.getByRole('alert'))).toContainText('No has salido')

  await page.route('**/api/account', (route) =>
    route.request().method() === 'DELETE' ? route.abort('connectionfailed') : route.continue(),
  )
  await page.route('**/api/me', (route) =>
    route.request().method() === 'DELETE' ? route.abort('connectionfailed') : route.continue(),
  )
  await button(page, 'Desconectar y borrar mis datos').click()
  await page.getByRole('dialog').getByRole('checkbox').check()
  await page.getByRole('dialog').getByRole('button', { name: 'Borrar mis datos' }).click()
  await expect(page.getByText('No se ha confirmado el borrado')).toBeVisible()
  await expect(live(page, page.getByRole('alert'))).toContainText('Comprueba si tus datos siguen ahí')

  await page.route('**/api/invitations', (route) =>
    route.request().method() === 'POST' ? route.abort('connectionfailed') : route.continue(),
  )
  await page.goto('/invitaciones')
  await page.getByLabel('Apodo').fill('Lucía')
  await button(page, 'Crear enlace').click()
  await expect(live(page, page.getByRole('alert'))).toContainText('No se ha podido completar')
  await expect(toast(page)).toHaveCount(1)
})

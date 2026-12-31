// Acceptance criteria of the visual refresh, slice 3: menu, dialogs, long names, rings, segmented, skeletons, tooltips.
import type { Locator, Page } from '@playwright/test'
import { dismissNotification, expect, menuButton, openSetMenu, section, setAction, signIn, spotifyMode, sql, test } from './helpers'
import { enter, invite, ownerApi } from './invitations'
import { createSet } from './set-edit'

const PHONE = { width: 375, height: 667 }
const WIDE = { width: 1280, height: 800 }

let problems: string[] = []
test.beforeEach(async ({ page }) => {
  test.skip(test.info().project.name !== 'mobile', 'sizes are set by hand: once is enough')
  await sql('delete from sets')
  problems = []
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (m) => /Content Security Policy/i.test(m.text()) && problems.push(m.text()))
})
test.afterEach(() => expect(problems).toEqual([]))

const menu = (page: Page) => page.getByRole('dialog').filter({ has: page.getByRole('navigation') })
const closeMenu = (page: Page) => menu(page).getByRole('button', { name: 'Cerrar el menú' })

async function openMenu(page: Page) {
  await menuButton(page).click()
  await expect(menu(page)).toBeVisible()
}

async function closedOnButton(page: Page) {
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(menuButton(page)).toBeFocused()
}

/** Every Tab and Shift+Tab stop stays inside the open dialog. */
async function trapped(page: Page) {
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press(key)
      const where = await page.evaluate(() => {
        const e = document.activeElement!
        return e.closest('dialog[open]') ? 'dialog' : `${e.tagName} ${e.textContent!.trim().slice(0, 30)}`
      })
      expect(where, `${key} ${i}`).toBe('dialog')
    }
  }
}

/** Sideways overflow of the page and the open dialog, and controls of the dialog outside the screen. */
const overflow = (page: Page) =>
  page.evaluate(() => {
    const root = document.documentElement
    const bad: string[] = []
    if (root.scrollWidth > root.clientWidth) bad.push(`page ${root.scrollWidth - root.clientWidth}px`)
    const dialog = document.querySelector('dialog[open]')
    if (dialog) {
      for (const e of [dialog, ...dialog.querySelectorAll('*')]) {
        if (!e.checkVisibility() || e.closest('.sr-only')) continue
        const box = e.getBoundingClientRect()
        if (box.right > root.clientWidth + 0.5 || box.left < -0.5) bad.push(`${e.tagName} outside`)
        if (!e.matches('input') && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible') bad.push(`${e.tagName} scrolls or clips`)
      }
    }
    return bad
  })

const small = (scope: Locator) =>
  scope.locator('a[href], button').evaluateAll((all) =>
    all.flatMap((e) => {
      const { width, height } = e.getBoundingClientRect()
      return e.checkVisibility() && (width < 43.5 || height < 43.5) ? [`${e.textContent!.trim()} ${width}x${height}`] : []
    }),
  )

const blurred = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('*')].flatMap((e) =>
      ['', '::before', '::after', '::backdrop']
        .filter((p) => !['none', ''].includes(getComputedStyle(e, p || null).backdropFilter))
        .map((p) => `${e.tagName}${p}`),
    ),
  )

const moving = (page: Page) =>
  page.evaluate(() => [
    ...document.getAnimations().map((a) => `running ${(a as CSSAnimation).animationName ?? a.constructor.name}`),
    ...[...document.querySelectorAll('*')]
      .filter((e) => getComputedStyle(e).animationName !== 'none' || parseFloat(getComputedStyle(e).transitionDuration) > 0.001)
      .map((e) => `${e.tagName}.${e.getAttribute('class')}`),
  ])

/** Text under AA with the canvas, or with each of the three rings of the design guide, behind it. */
const lowOverRings = (page: Page) =>
  page.evaluate(() => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const rgba = (color: string) => {
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 1, 1)
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
      return [r!, g!, b!, a! / 255]
    }
    const over = (top: number[], under: number[]) => under.map((c, i) => top[i]! * top[3]! + c * (1 - top[3]!))
    const lum = (c: number[]) => {
      const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
    }
    const dark = document.documentElement.dataset.theme === 'dark'
    const rings = dark
      ? ['rgb(84 122 255/.32)', 'rgb(160 110 255/.27)', 'rgb(255 140 70/.25)']
      : ['rgb(50 89 214/.26)', 'rgb(122 69 209/.22)', 'rgb(214 100 40/.22)']
    const canvas = rgba(getComputedStyle(document.body).backgroundColor).slice(0, 3)
    const grounds = [canvas, ...rings.map((r) => over(rgba(r), canvas))]
    const scope = document.querySelector('dialog[open]') ?? document.body
    const found = new Set<string>()
    for (const element of scope.querySelectorAll('*')) {
      if (![...element.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())) continue
      if (element.closest(':disabled, [aria-disabled=true], option, .sr-only')) continue
      if (!element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue
      const style = getComputedStyle(element)
      const layers: number[][] = []
      for (let e: Element | null = element; e && e !== document.body; e = e.parentElement) {
        const color = rgba(getComputedStyle(e).backgroundColor)
        if (color[3]) layers.push(color)
        if (color[3] === 1 || e.matches('dialog')) break
      }
      const text = rgba(element instanceof SVGElement ? style.fill : style.color)
      const large = parseFloat(style.fontSize) >= 24 || (parseFloat(style.fontSize) >= 18.66 && +style.fontWeight >= 700)
      for (const [i, under] of grounds.entries()) {
        const ground = layers.reduceRight((below, layer) => over(layer, below), under)
        const [high, low] = [lum(over(text, ground)), lum(ground)].sort((a, b) => b - a)
        const ratio = (high! + 0.05) / (low! + 0.05)
        if (ratio < (large ? 3 : 4.5)) found.add(`"${element.textContent!.trim().slice(0, 40)}" ground ${i}: ${ratio.toFixed(2)}`)
      }
    }
    return [...found]
  })

test('menu: modal, focus on the current section and trapped, closes four ways and returns focus', async ({ page }) => {
  await signIn(page.request)
  await page.setViewportSize(PHONE)
  await page.goto('/cuenta')
  await expect(page.getByRole('banner').getByRole('navigation')).toHaveCount(0)
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false')

  await menuButton(page).focus()
  await page.keyboard.press('Enter')
  await expect(section(page, 'Cuenta')).toBeFocused()
  await expect(section(page, 'Cuenta')).toHaveAttribute('aria-current', 'page')
  await expect(menu(page).locator('[aria-current]')).toHaveCount(1)
  await expect(menu(page).getByRole('link')).toHaveText(['Sesiones', 'Invitaciones', 'Cuenta'])
  expect(await menu(page).evaluate((d) => d.matches(':modal'))).toBe(true)
  await trapped(page)
  await page.keyboard.press('Escape')
  await closedOnButton(page)

  // Twice: nothing stays locked after closing.
  await openMenu(page)
  await closeMenu(page).click()
  await closedOnButton(page)

  await openMenu(page)
  await page.mouse.click(8, 300)
  await closedOnButton(page)

  // The empty part of the panel is not outside.
  await openMenu(page)
  const box = (await menu(page).boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height - 8)
  await expect(menu(page)).toBeVisible()

  // Choosing the section already shown closes it too.
  await section(page, 'Cuenta').press('Enter')
  await closedOnButton(page)
  await openMenu(page)
  await section(page, 'Sesiones').press('Enter')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Mis sesiones')
  await closedOnButton(page)
})

test('menu: the browser back button does not leave it over the previous screen', async ({ page }) => {
  await signIn(page.request)
  await page.setViewportSize(PHONE)
  await page.goto('/')
  await openMenu(page)
  await section(page, 'Cuenta').click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cuenta')
  await openMenu(page)
  await page.goBack()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Mis sesiones')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('menu open while the window widens past 48rem does not leave the page inert', async ({ page }) => {
  await signIn(page.request)
  await page.setViewportSize(PHONE)
  await page.goto('/')
  await openMenu(page)
  await page.setViewportSize(WIDE)
  // If it stays open it has to be seen and closable: a hidden modal would leave the page inert.
  await expect(page.locator('dialog[open]:not(:visible)')).toHaveCount(0)
  await page.getByRole('banner').getByRole('link', { name: 'Cuenta' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cuenta')
  // Narrow again: the menu works as before.
  await page.setViewportSize(PHONE)
  await openMenu(page)
  await page.keyboard.press('Escape')
  await closedOnButton(page)
})

test('header: the breakpoint is 48rem', async ({ page }) => {
  await signIn(page.request)
  await page.setViewportSize({ width: 767, height: 800 })
  await page.goto('/')
  await expect(menuButton(page)).toBeVisible()
  await expect(page.getByRole('banner').getByRole('navigation')).toHaveCount(0)
  await page.setViewportSize({ width: 768, height: 800 })
  await expect(menuButton(page)).toBeHidden()
  await expect(page.getByRole('banner').getByRole('link', { name: 'Cuenta' })).toBeVisible()
})

test('roles: a guest has no Invitaciones in the menu or the header; signed out has neither', async ({ page }) => {
  const owner = await ownerApi()
  const { code } = await invite(owner, 'Marta')
  await spotifyMode({ user: 'one' })
  await enter(page.request, code)
  await page.setViewportSize(PHONE)
  await page.goto('/')
  await openMenu(page)
  await expect(menu(page).getByRole('link')).toHaveText(['Sesiones', 'Cuenta'])
  await page.keyboard.press('Escape')
  await page.setViewportSize(WIDE)
  await expect(page.getByRole('banner').getByRole('navigation').getByRole('link')).toHaveText(['Sesiones', 'Cuenta'])
  await expect(page.getByRole('banner').getByRole('button', { name: 'English' })).toHaveCount(0)

  await page.context().clearCookies()
  for (const size of [PHONE, WIDE]) {
    await page.setViewportSize(size)
    await page.goto('/entrar')
    await expect(page.getByRole('button', { name: 'Entrar con Spotify' })).toBeVisible()
    await expect(page.getByRole('navigation')).toHaveCount(0)
    await expect(menuButton(page)).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'English' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Español' })).toBeVisible()
  }
})

for (const scheme of ['light', 'dark'] as const) {
  test(`menu in ${scheme}: fits, 44px, AA, no blur, no motion, in both languages`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-color-scheme', value: scheme },
        { name: 'prefers-reduced-motion', value: 'reduce' },
        { name: 'prefers-reduced-transparency', value: 'reduce' },
      ],
    })
    await signIn(page.request)
    await page.goto('/cuenta')
    for (const [language, button, close] of [['Español', 'Menú', 'Cerrar el menú'], ['English', 'Menu', 'Close menu']]) {
      await page.setViewportSize(PHONE)
      await page.getByRole('radio', { name: language }).check()
      for (const size of [{ width: 320, height: 568 }, PHONE, { width: 390, height: 844 }]) {
        await page.setViewportSize(size)
        await dismissNotification(page)
        await page.getByRole('banner').getByRole('button', { name: button, exact: true }).click()
        const dialog = page.getByRole('dialog')
        await expect(dialog.getByRole('button', { name: close!, exact: true })).toBeVisible()
        expect(await overflow(page), `${language} ${size.width}`).toEqual([])
        expect(await small(dialog)).toEqual([])
        expect(await lowOverRings(page)).toEqual([])
        expect(await blurred(page)).toEqual([])
        expect(await moving(page)).toEqual([])
        await page.keyboard.press('Escape')
        await expect(dialog).toHaveCount(0)
      }
    }
  })

  test(`text over the rings meets AA in ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
    const failures: string[] = []
    const check = async (name: string) => {
      for (const size of [PHONE, WIDE]) {
        await page.setViewportSize(size)
        failures.push(...(await lowOverRings(page)).map((f) => `${name} ${size.width}: ${f}`))
      }
    }
    await page.goto('/entrar')
    await expect(page.getByRole('button', { name: 'Entrar con Spotify' })).toBeVisible()
    await check('access')
    await signIn(page.request)
    await page.goto('/')
    await expect(page.getByText('Todavía no tienes sesiones')).toBeVisible()
    await check('empty')
    const id = await createSet(page.request)
    for (const path of ['/', '/crear', `/sesiones/${id}`, '/cuenta', '/invitaciones', '/estado']) {
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      await expect(page.getByRole('status').filter({ hasText: /Cargando|Comprobando/ })).toHaveCount(0)
      await check(path.replace(id, 'id'))
    }
    expect(failures).toEqual([])
  })
}

/** The close button sits in the top right corner and nothing of the title is under it. */
async function cornerClose(dialog: Locator) {
  const box = (await dialog.boundingBox())!
  const close = (await dialog.getByRole('button', { name: 'Cerrar', exact: true }).boundingBox())!
  const title = await dialog.getByRole('heading').first().evaluate((h) => {
    const range = document.createRange()
    range.selectNodeContents(h)
    return [...range.getClientRects()].map((r) => ({ right: r.right, top: r.top, bottom: r.bottom }))
  })
  expect(box.x + box.width - (close.x + close.width)).toBeLessThanOrEqual(28)
  expect(close.y - box.y).toBeLessThanOrEqual(28)
  expect(title.filter((r) => r.right > close.x && r.top < close.y + close.height && r.bottom > close.y)).toEqual([])
}

test('dialog: closes with the X, Escape and outside, returns focus, and not by clicks inside', async ({ page }) => {
  // The content of a dialog comes in moved and smaller: without motion it is measured in place.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await signIn(page.request)
  await page.goto('/cuenta')
  const opener = page.getByRole('button', { name: 'Desconectar y borrar mis datos' })
  const dialog = page.getByRole('dialog')
  for (const size of [PHONE, WIDE]) {
    await page.setViewportSize(size)
    for (const way of ['x', 'Escape', 'outside', 'cancel']) {
      await opener.focus()
      await page.keyboard.press('Enter')
      await expect(dialog).toBeVisible()
      if (way === 'x') await dialog.getByRole('button', { name: 'Cerrar', exact: true }).click()
      if (way === 'Escape') await page.keyboard.press('Escape')
      if (way === 'outside') await page.mouse.click(8, 8)
      if (way === 'cancel') await dialog.getByRole('button', { name: 'Cancelar' }).click()
      await expect(dialog, `${way} ${size.width}`).toHaveCount(0)
      await expect(opener, `${way} ${size.width}`).toBeFocused()
    }
    await opener.click()
    await cornerClose(dialog)
    // Native modal: Tab may leave for the browser, never for a control behind the dialog.
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab')
      expect(await page.evaluate(() => document.activeElement === document.body || !!document.activeElement!.closest('dialog[open]'))).toBe(true)
    }
    const box = (await dialog.boundingBox())!
    // Padding of the dialog, and a drag that starts inside and ends outside.
    await page.mouse.click(box.x + 6, box.y + box.height / 2)
    await page.mouse.move(box.x + 30, box.y + 30)
    await page.mouse.down()
    await page.mouse.move(4, 4)
    await page.mouse.up()
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  }
})

/** Starts the deletion of the account and holds its answer until the returned function is called. */
async function busyDeletion(page: Page) {
  await signIn(page.request)
  await page.setViewportSize(PHONE)
  await page.goto('/cuenta')
  let fail!: () => void
  const held = new Promise<void>((resolve) => (fail = resolve))
  let sent = 0
  await page.route('**/api/**', async (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback()
    sent++
    await held
    await route.fulfill({ status: 500, json: {} })
  })
  await page.getByRole('button', { name: 'Desconectar y borrar mis datos' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('checkbox').check()
  await dialog.getByRole('button', { name: 'Borrar mis datos' }).click()
  await expect.poll(() => sent).toBe(1)
  return { dialog, fail }
}

test('dialog: the X, Escape and outside do nothing while busy, and work again after the failure', async ({ page }) => {
  const { dialog, fail } = await busyDeletion(page)
  await page.keyboard.press('Escape')
  await page.mouse.click(8, 8)
  await dialog.getByRole('button', { name: 'Cerrar', exact: true }).click({ force: true })
  await expect(dialog).toBeVisible()
  fail()
  // The failure is told on the screen, and the dialog opens and closes as before.
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('alert')).toBeVisible()
  await page.getByRole('button', { name: 'Desconectar y borrar mis datos' }).click()
  await dialog.getByRole('button', { name: 'Cerrar', exact: true }).click()
  await expect(dialog).toHaveCount(0)
})

test('dialog: insisting on Escape does not close it while busy', async ({ page }) => {
  const { dialog, fail } = await busyDeletion(page)
  // Chrome stops honouring a cancelled Escape when it is repeated.
  for (let i = 0; i < 3; i++) await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  fail()
})

test('long names written by people fit in the screens and their dialogs', async ({ page }) => {
  // The content of a dialog comes in moved and smaller: without motion it is measured in place.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const name = 'Sesionlarguisima'.repeat(4).slice(0, 60)
  const label = 'W'.repeat(40)
  const owner = await ownerApi()
  await spotifyMode({ user: 'one' })
  const guest = await page.context().browser()!.newContext()
  await enter(guest.request, (await invite(owner, label)).code)
  await guest.close()
  await spotifyMode()
  await signIn(page.request)
  const id = await createSet(page.request, { name })
  for (const size of [{ width: 320, height: 568 }, PHONE, WIDE]) {
    await page.setViewportSize(size)
    await page.goto('/')
    await expect(page.getByRole('heading', { name })).toBeVisible()
    expect(await overflow(page), `list ${size.width}`).toEqual([])
    await page.goto(`/sesiones/${id}`)
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
    expect(await overflow(page), `set ${size.width}`).toEqual([])
    await openSetMenu(page)
    expect(await overflow(page), `menu ${size.width}`).toEqual([])
    await cornerClose(page.getByRole('dialog'))
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    for (const open of ['Cambiar nombre', 'Borrar sesión']) {
      await setAction(page, open)
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      expect(await overflow(page), `${open} ${size.width}`).toEqual([])
      await cornerClose(dialog)
      await page.mouse.click(4, 4)
      await expect(dialog).toHaveCount(0)
    }
    await page.goto('/invitaciones')
    await page.getByRole('button', { name: `Retirar acceso a «${label}»` }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText(label)
    expect(await overflow(page), `withdraw ${size.width}`).toEqual([])
    await cornerClose(dialog)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  }
})

test('language: the segmented control works with the arrows and shows the focus', async ({ page }) => {
  await signIn(page.request)
  await page.setViewportSize(PHONE)
  await page.goto('/cuenta')
  const spanish = page.getByRole('radio', { name: 'Español' })
  const english = page.getByRole('radio', { name: 'English' })
  await menuButton(page).focus()
  await page.keyboard.press('Tab')
  await expect(spanish).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(english).toBeChecked()
  await expect(english).toBeFocused()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Account')
  // The visible segment carries the focus ring and is a 44px target.
  const segment = await english.evaluate((input) => {
    const label = input.closest('label') ?? (input as HTMLInputElement).labels![0]!
    const ring = [input, label, label.parentElement!, ...label.querySelectorAll('*'), input.nextElementSibling]
      .filter(Boolean)
      .map((e) => getComputedStyle(e!))
      .some((s) => s.outlineStyle === 'solid' && parseFloat(s.outlineWidth) >= 3)
    const { width, height } = label.getBoundingClientRect()
    return { ring, big: width >= 43.5 && height >= 43.5 }
  })
  expect(segment).toEqual({ ring: true, big: true })
  await page.keyboard.press('ArrowLeft')
  await expect(spanish).toBeChecked()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cuenta')
})

test('loading: a late list shows a named skeleton that does not move with reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await signIn(page.request)
  await createSet(page.request)
  let arrive!: () => void
  const held = new Promise<void>((resolve) => (arrive = resolve))
  await page.route('**/api/sets', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    await held
    await route.continue()
  })
  await page.setViewportSize(PHONE)
  await page.goto('/')
  const loading = page.getByRole('status').filter({ hasText: /Cargando/ })
  await expect(loading).toHaveCount(1)
  expect(await moving(page)).toEqual([])
  expect(await overflow(page)).toEqual([])
  await openMenu(page)
  arrive()
  await expect(loading).toHaveCount(0)
  // The data arriving under the open menu does not take the focus out of it.
  await expect(section(page, 'Sesiones')).toBeFocused()
  await page.keyboard.press('Escape')
  await closedOnButton(page)
  await expect(page.getByRole('heading', { name: 'Viernes en casa' })).toBeVisible()
})

test.describe('tooltips', () => {
  const tip = (page: Page) => page.locator('[popover]:popover-open')

  const more = (page: Page) => page.getByRole('button', { name: /^Más acciones para / })
  const opener = (page: Page) => page.getByRole('button', { name: /^Ver la ficha de / }).first()

  test('never on touch', async ({ page }) => {
    await signIn(page.request)
    const id = await createSet(page.request)
    await page.setViewportSize(PHONE)
    await page.goto(`/sesiones/${id}`)
    await opener(page).tap()
    await more(page).tap()
    await expect(page.getByRole('dialog')).toBeVisible()
    await expect(tip(page)).toHaveCount(0)
    await page.getByRole('dialog').getByRole('button', { name: 'Cerrar', exact: true }).tap()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(tip(page)).toHaveCount(0)
  })

  test.describe('with a mouse', () => {
    test.use({ hasTouch: false, isMobile: false })
    test('shows on hover and keyboard focus, inside the screen, and goes away', async ({ page }) => {
      await signIn(page.request)
      const id = await createSet(page.request)
      await page.setViewportSize(WIDE)
      await page.goto(`/sesiones/${id}`)
      await opener(page).click()
      await more(page).hover()
      await expect(tip(page)).toHaveText('Más acciones')
      await expect(tip(page)).toBeInViewport({ ratio: 1 })
      await page.mouse.move(2, 400)
      await expect(tip(page)).toHaveCount(0)
      // By keyboard.
      await more(page).focus()
      await page.keyboard.press('Shift+Tab')
      await page.keyboard.press('Tab')
      await expect(more(page)).toBeFocused()
      await expect(tip(page)).toHaveText('Más acciones')
      await page.keyboard.press('Enter')
      // The label of the button under the dialog is gone.
      await expect(page.getByRole('dialog')).toBeVisible()
      await expect(tip(page).filter({ hasText: 'Más acciones' })).toHaveCount(0)
      const close = page.getByRole('dialog').getByRole('button', { name: 'Cerrar', exact: true })
      await close.hover()
      await expect(tip(page)).toHaveText('Cerrar')
      await close.click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(tip(page).filter({ hasText: /^Cerrar$/ })).toHaveCount(0)
    })
  })
})

test('focus ring: not after a click, there again with the keyboard', async ({ page }) => {
  await signIn(page.request)
  await page.setViewportSize(PHONE)
  await page.goto('/cuenta')
  const ringed = () => page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle)
  await openMenu(page)
  expect(await ringed()).toBe('none')
  await page.keyboard.press('Shift')
  await page.keyboard.press('Control+a')
  expect(await ringed()).toBe('none')
  await page.keyboard.press('Tab')
  expect(await ringed()).toBe('solid')
})

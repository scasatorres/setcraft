// Acceptance criteria of the visual refresh, slice 2: theme, transparencies, contrast, sizes, focus.
import type { Page } from '@playwright/test'
import { WEB } from './env'
import { expect, origin, signIn, spotifyMode, sql, test, openSetMenu, setAction } from './helpers'
import { enter, invite, ownerApi } from './invitations'
import { ban } from './set-bans'
import { createSet, edit, flatten, makeGap, change, read, entries, openPhaseOf } from './set-edit'

const SCHEMES = ['light', 'dark'] as const
const SIZES = [
  { width: 375, height: 667 },
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
]

let problems: string[] = []
test.beforeEach(async ({ page }) => {
  test.skip(test.info().project.name !== 'desktop', 'sizes and schemes are set by hand: once is enough')
  await sql('delete from sets')
  problems = []
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (m) => /Content Security Policy/i.test(m.text()) && problems.push(m.text()))
  await page.exposeFunction('reportViolation', (what: string) => problems.push(what))
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      ;(window as unknown as { reportViolation(s: string): void }).reportViolation(`CSP ${e.violatedDirective} ${e.blockedURI}`)
    })
  })
})
test.afterEach(() => expect(problems).toEqual([]))

/** Visible text under AA, against the background painted behind it. Disabled controls are exempt. */
const lowContrast = (page: Page) =>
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
    const ratio = (a: number[], b: number[]) => {
      const [h, l] = [lum(a), lum(b)].sort((x, y) => y - x)
      return (h! + 0.05) / (l! + 0.05)
    }
    const backdrop = (element: Element) => {
      const layers: number[][] = []
      for (let e: Element | null = element; e; e = e.parentElement) {
        const color = rgba(getComputedStyle(e).backgroundColor)
        if (color[3]) layers.push(color)
        if (color[3] === 1 || e.matches('dialog')) break
      }
      const canvas = rgba(getComputedStyle(document.body).backgroundColor).slice(0, 3)
      return layers.reduceRight((under, layer) => over(layer, under), canvas)
    }
    const modal = document.querySelector('dialog[open]')
    const found = new Set<string>()
    for (const element of (modal ?? document.body).querySelectorAll('*')) {
      const field = element.matches('input:not([type=checkbox],[type=radio],[type=range]), textarea, select')
      const own = [...element.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())
      if (!own && !field) continue
      if (element.closest(':disabled, [aria-disabled=true], option, .sr-only')) continue
      if (!element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue
      const box = element.getBoundingClientRect()
      if (box.width < 2 || box.height < 2) continue
      const style = getComputedStyle(element)
      const color = rgba(element instanceof SVGElement ? style.fill : style.color)
      const ground = backdrop(element)
      const large = parseFloat(style.fontSize) >= 24 || (parseFloat(style.fontSize) >= 18.66 && +style.fontWeight >= 700)
      const got = ratio(over(color, ground), ground)
      const name = `${element.tagName} "${(element.textContent || (element as HTMLInputElement).value).trim().slice(0, 40)}"`
      if (got < (large ? 3 : 4.5)) found.add(`${name} ${got.toFixed(2)}`)
      if (field) {
        const border = ratio(over(rgba(style.borderTopColor), ground), backdrop(element.parentElement!))
        if (border < 3) found.add(`border of ${name} ${border.toFixed(2)}`)
      }
    }
    return [...found]
  })

const blurred = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('*')].flatMap((e) =>
      ['', '::before', '::after', '::backdrop']
        .filter((pseudo) => {
          const filter = getComputedStyle(e, pseudo || null).backdropFilter
          return filter && filter !== 'none'
        })
        .map((pseudo) => `${e.tagName}${pseudo}`),
    ),
  )

const moving = (page: Page) =>
  page.evaluate(() => [
    ...document.getAnimations().map((a) => `running ${(a as CSSAnimation).animationName ?? a.constructor.name}`),
    ...[...document.querySelectorAll('*')]
      .filter((e) => getComputedStyle(e).animationName !== 'none' || parseFloat(getComputedStyle(e).transitionDuration) > 0.001)
      .map((e) => `${e.tagName}.${e.getAttribute('class')}`),
  ])

/** Sideways scroll of the page or of the open dialog, in pixels. */
const overflow = (page: Page) =>
  page.evaluate(() => {
    const dialog = document.querySelector('dialog[open]')
    return Math.max(
      document.documentElement.scrollWidth - document.documentElement.clientWidth,
      dialog ? dialog.scrollWidth - dialog.clientWidth : 0,
    )
  })

/** Controls under 44 px. A checkbox or radio counts with its label; links inside a sentence are exempt. */
const smallTargets = (page: Page) =>
  page.evaluate(() => {
    const scope = document.querySelector('dialog[open]') ?? document.body
    return [...scope.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, summary')].flatMap((e) => {
      if (!e.checkVisibility({ checkVisibilityCSS: true }) || e.closest('.sr-only')) return []
      if (e.matches('a') && getComputedStyle(e).display === 'inline' && e.parentElement!.textContent!.trim() !== e.textContent!.trim()) return []
      const target = e.matches('[type=checkbox], [type=radio]') ? (e.closest('label') ?? e) : e
      const { width, height } = target.getBoundingClientRect()
      if (width >= 43.5 && height >= 43.5) return []
      const name = e.getAttribute('aria-label') || e.textContent!.trim() || e.id || e.getAttribute('type')
      return [`${e.tagName} "${name}" ${Math.round(width)}x${Math.round(height)}`]
    })
  })

/** Tabs through the screen: every stop has a solid 3 px outline of the ink colour. */
async function unseenFocus(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  const bad: string[] = []
  let stops = 0
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press('Tab')
    const seen = await page.evaluate(() => {
      const e = document.activeElement as HTMLElement
      if (e === document.body || e.matches('dialog')) return null
      const s = getComputedStyle(e)
      const ink = document.createElement('i')
      ink.style.color = 'var(--ink)'
      document.body.append(ink)
      const expected = getComputedStyle(ink).color
      ink.remove()
      return {
        name: `${e.tagName} "${e.getAttribute('aria-label') || e.textContent!.trim().slice(0, 30) || e.id}"`,
        ok: s.outlineStyle === 'solid' && parseFloat(s.outlineWidth) >= 3 && s.outlineColor === expected,
      }
    })
    if (!seen) continue
    stops++
    if (!seen.ok) bad.push(seen.name)
  }
  expect(stops, 'the keyboard reaches the controls').toBeGreaterThan(0)
  return [...new Set(bad)]
}

interface Screen {
  name: string
  open: () => Promise<unknown>
}

const heading = (page: Page, name: string | RegExp) => expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
const dialog = (page: Page) => expect(page.getByRole('dialog')).toBeVisible()
const press = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).first().click()

/** Every screen of the app with data in it, each reached on its own. */
async function screens(page: Page): Promise<Screen[]> {
  // People and pending links, for the invitations screen.
  const owner = await ownerApi()
  await spotifyMode({ user: 'one' })
  const guest = await page.context().browser()!.newContext()
  await enter(guest.request, (await invite(owner, 'Marta')).code)
  await guest.close()
  await invite(owner, 'Lucía')
  await spotifyMode()
  await signIn(page.request)
  // A set with a gap, a warning, a pinned song and one without BPM; a ban and a correction.
  const id = await createSet(page.request)
  await flatten(id)
  await makeGap(id, 1)
  await change(id, 3, "camelot = '2B', bpm = 140")
  await change(id, 4, 'bpm = null')
  const songAt = async (n: number) => entries(await read(page.request, id)).filter((e) => e.type === 'track')[n]!
  await edit(page.request, id, (await songAt(0)).id, { pinned: true })
  const corrected = (await songAt(3)).id
  const { revision } = await read(page.request, id)
  const put = await page.request.put(`${WEB}/api/sets/${id}/entries/${corrected}/correction`, {
    headers: origin,
    data: { revision, bpm: 127, camelot: null },
  })
  expect(put.ok(), await put.text()).toBe(true)
  await ban(page.request, id, (await songAt(5)).id)
  const title = (await songAt(2)).title!

  const account = async () => {
    await page.goto('/cuenta')
    await heading(page, /Cuenta|Account/)
    await expect(page.getByRole('button', { name: /^Volver al original/ }).first()).toBeVisible()
    await expect(page.getByRole('button', { name: /^Quitar veto/ }).first()).toBeVisible()
  }
  const set = async () => {
    await page.goto(`/sesiones/${id}`)
    await expect(page.getByRole('region', { name: 'Canciones por fase' })).toBeVisible()
  }
  const menu = async () => {
    await set()
    await openPhaseOf(page, title!); await press(page, `Ver la ficha de ${title}`)
    await press(page, `Más acciones para ${title}`)
    await dialog(page)
  }
  return [
    { name: 'sessions', open: async () => { await page.goto('/'); await heading(page, 'Mis sesiones'); await expect(page.locator(`a[href="/sesiones/${id}"]`)).toBeVisible() } },
    { name: 'create', open: async () => { await page.goto('/crear'); await heading(page, 'Crear sesión') } },
    { name: 'set', open: set },
    { name: 'set-menu', open: menu },
    { name: 'set-actions', open: async () => { await set(); await openSetMenu(page); await dialog(page) } },
    { name: 'set-ban', open: async () => { await menu(); await press(page, 'Vetar canción o artista'); await expect(page.getByRole('button', { name: 'Vetar', exact: true })).toBeVisible() } },
    { name: 'set-alternatives', open: async () => { await set(); await openPhaseOf(page, title!); await press(page, `Ver la ficha de ${title}`); await press(page, 'Alternativas'); await expect(page.getByRole('button', { name: /^Usar / }).first()).toBeVisible() } },
    { name: 'set-correct', open: async () => { await menu(); await press(page, 'Corregir BPM y tonalidad'); await expect(page.getByLabel('Tonalidad Camelot')).toBeVisible() } },
    { name: 'set-regenerate', open: async () => { await set(); await setAction(page, 'Regenerar lo no fijado'); await dialog(page) } },
    { name: 'set-delete', open: async () => { await set(); await setAction(page, 'Borrar sesión'); await dialog(page) } },
    { name: 'set-export', open: async () => { await set(); await setAction(page, 'Exportar a Spotify'); await dialog(page) } },
    { name: 'account', open: account },
    { name: 'account-delete', open: async () => { await account(); await press(page, 'Desconectar y borrar mis datos'); await dialog(page) } },
    { name: 'invitations', open: async () => { await page.goto('/invitaciones'); await expect(page.getByRole('button', { name: 'Retirar acceso a «Marta»' })).toBeVisible() } },
    { name: 'invitations-withdraw', open: async () => { await page.goto('/invitaciones'); await press(page, 'Retirar acceso a «Marta»'); await dialog(page) } },
    { name: 'status', open: async () => { await page.goto('/estado'); await expect(page.getByTestId('status-database')).toContainText('Operativa') } },
  ]
}

async function publicScreens(page: Page): Promise<Screen[]> {
  return [
    { name: 'access', open: async () => { await page.goto('/entrar'); await expect(page.getByRole('button', { name: 'Entrar con Spotify' })).toBeVisible() } },
    { name: 'access-invalid', open: async () => { await page.goto('/entrar?estado=invalido'); await expect(page.getByRole('heading', { level: 1 })).toBeVisible() } },
    { name: 'access-denied', open: async () => { await page.goto('/entrar?estado=denegado'); await expect(page.getByText('No diste permiso en Spotify')).toBeVisible() } },
    {
      name: 'status-down',
      open: async () => {
        await page.route('**/api/health', (route) => route.fulfill({ status: 503, json: { api: 'up', database: 'down' } }))
        await page.goto('/estado')
        await expect(page.getByRole('alert')).toBeVisible()
      },
    },
  ]
}

/** Runs a check on every screen and lists what each one got wrong. */
async function audit(list: Screen[], label: string, check: () => Promise<unknown[] | number>) {
  for (const screen of list) {
    await screen.open()
    const got = await check()
    const bad = typeof got === 'number' ? (got > 0 ? [`${got}px`] : []) : got
    // Soft: one run reports every screen.
    expect.soft(bad, `${screen.name} ${label}`).toEqual([])
  }
}

for (const kind of ['signed out', 'signed in'] as const) {
  const build = kind === 'signed out' ? publicScreens : screens

  for (const scheme of SCHEMES) {
    test(`${kind}: readable in ${scheme}`, async ({ page }) => {
      test.setTimeout(90_000)
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
      const list = await build(page)
      await audit(list, scheme, () => lowContrast(page))
    })

    test(`${kind}: visible keyboard focus in ${scheme}`, async ({ page }) => {
      test.setTimeout(90_000)
      await page.emulateMedia({ colorScheme: scheme })
      const list = await build(page)
      await audit(list, scheme, () => unseenFocus(page))
    })
  }

  test(`${kind}: no horizontal scroll at the four sizes`, async ({ page }) => {
    test.setTimeout(120_000)
    const list = await build(page)
    for (const size of SIZES) {
      await page.setViewportSize(size)
      await audit(list, `${size.width}x${size.height}`, () => overflow(page))
    }
  })

  test(`${kind}: 44 px targets at 375 and 1280`, async ({ page }) => {
    // What enters starts smaller (scale .97): without motion the targets are measured at their size.
    await page.emulateMedia({ reducedMotion: 'reduce' })
    test.setTimeout(90_000)
    const list = await build(page)
    for (const size of [SIZES[0]!, SIZES[2]!]) {
      await page.setViewportSize(size)
      await audit(list, `${size.width}`, () => smallTargets(page))
    }
  })

  test(`${kind}: no motion when the system asks for less`, async ({ page }) => {
    test.setTimeout(90_000)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const list = await build(page)
    await audit(list, 'motion', () => moving(page))
  })

  test(`${kind}: no backdrop-filter with reduced transparency`, async ({ page }) => {
    test.setTimeout(90_000)
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] })
    const list = await build(page)
    await audit(list, 'blur', () => blurred(page))
    await expect(page.locator('html')).toHaveAttribute('data-glass', 'off')
  })
}

test('the status screen does not pulse while checking with reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('**/api/health', () => {})
  await page.goto('/estado')
  await expect(page.getByTestId('status-api')).toContainText('Comprobando')
  expect(await moving(page)).toEqual([])
})

for (const scheme of SCHEMES) {
  test(`paints ${scheme} before the app has loaded`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    // The app never arrives: only what the head loads can paint.
    await page.route(/\/assets\/.*\.js$/, (route) => route.abort())
    await page.addInitScript(() => {
      new MutationObserver((_, observer) => {
        if (!document.body) return
        observer.disconnect()
        ;(window as unknown as { atBody?: string }).atBody = document.documentElement.dataset.theme
      }).observe(document, { childList: true, subtree: true })
    })
    await page.goto('/entrar')
    expect(await page.evaluate(() => (window as unknown as { atBody?: string }).atBody)).toBe(scheme)
    await expect(page.locator('body')).toHaveCSS('background-color', scheme === 'dark' ? 'rgb(10, 11, 16)' : 'rgb(230, 232, 238)')
  })
}

test('follows the system while the screen is open', async ({ page }) => {
  await signIn(page.request)
  await page.goto('/cuenta')
  const html = page.locator('html')
  const logout = page.getByRole('button', { name: 'Salir en este dispositivo' })
  await logout.focus()
  for (const scheme of ['dark', 'light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await expect(html).toHaveAttribute('data-theme', scheme)
    await expect(page.locator('body')).toHaveCSS('background-color', scheme === 'dark' ? 'rgb(10, 11, 16)' : 'rgb(230, 232, 238)')
    await expect(logout).toBeFocused()
  }
  const cdp = await page.context().newCDPSession(page)
  for (const [value, glass] of [['reduce', 'off'], ['no-preference', 'on']]) {
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: value! }] })
    await expect(html).toHaveAttribute('data-glass', glass!)
  }
})

test.describe('in English', () => {
  test.use({ locale: 'en-GB' })
  test('both themes keep the texts in English', async ({ page }) => {
    for (const scheme of SCHEMES) {
      await page.emulateMedia({ colorScheme: scheme })
      await page.goto('/entrar')
      await expect(page.locator('html')).toHaveAttribute('lang', 'en')
      await expect(page.getByRole('button', { name: 'Sign in with Spotify' })).toBeVisible()
      expect(await lowContrast(page)).toEqual([])
    }
  })
})

// Screenshots to compare with the approved mockup. Not published.
for (const scheme of SCHEMES) {
  test(`screenshots in ${scheme}`, async ({ page }) => {
    test.setTimeout(120_000)
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
    const shoot = async (screen: Screen) => {
      await screen.open()
      for (const width of [375, 1280]) {
        await page.setViewportSize({ width, height: 800 })
        await page.screenshot({ path: `e2e/.screens/${screen.name}-${scheme}-${width}.png`, fullPage: true })
      }
    }
    // Before signing in, or the access screen is never shown.
    await shoot((await publicScreens(page))[0]!)
    for (const screen of await screens(page)) await shoot(screen)
  })
}

test('the contrast audit reports text that cannot be read', async ({ page }) => {
  await page.goto('/entrar')
  await page.evaluate(() => {
    const faint = document.createElement('p')
    faint.textContent = 'faint'
    faint.style.color = 'var(--hair)'
    document.body.append(faint)
  })
  expect(await lowContrast(page)).toHaveLength(1)
})

// Placeholders are text too, and the audit of the screens cannot reach them.
for (const scheme of SCHEMES) {
  test(`placeholders are readable in ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await signIn(page.request)
    for (const [path, name] of [['/invitaciones', 'Apodo'], ['/crear', 'Buscar en Spotify']]) {
      await page.goto(path!)
      const field = page.getByLabel(name!)
      await expect(field).toHaveAttribute('placeholder', /./)
      const ratio = await field.evaluate((input) => {
        const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
        // Each colour painted over the ones behind it, as the browser does.
        const paint = (colors: string[]) => {
          ctx.clearRect(0, 0, 1, 1)
          for (const color of colors) {
            ctx.fillStyle = color
            ctx.fillRect(0, 0, 1, 1)
          }
          const [r, g, b] = [...ctx.getImageData(0, 0, 1, 1).data].map((v) => {
            const c = v / 255
            return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
          })
          return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
        }
        const behind: string[] = []
        for (let e: Element | null = input; e; e = e.parentElement) behind.unshift(getComputedStyle(e).backgroundColor)
        const [high, low] = [paint(behind), paint([...behind, getComputedStyle(input, '::placeholder').color])].sort((a, b) => b - a)
        return (high! + 0.05) / (low! + 0.05)
      })
      expect.soft(ratio, `${path} ${scheme}`).toBeGreaterThanOrEqual(4.5)
    }
  })
}

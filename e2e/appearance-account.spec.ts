// Acceptance criteria of the visual refresh, slice 5: the "Apariencia" card and the copy
// this browser keeps.
import type { Browser, Page } from '@playwright/test'
import { WEB } from './env'
import { expect, goTo, live, origin, signIn, spotifyMode, sql, test } from './helpers'
import { enter, invite, ownerApi } from './invitations'

const KEY = 'setcraft.appearance'
let problems: string[] = []
test.beforeEach(async ({ page }) => {
  test.skip(test.info().project.name !== 'desktop', 'sizes and schemes are set by hand: once is enough')
  problems = []
  watch(page)
})
test.afterEach(() => expect(problems).toEqual([]))

/** Script errors, and anything the console says about the CSP. */
function watch(page: Page) {
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (m) => /Content Security Policy/i.test(m.text()) && problems.push(m.text()))
}

const painted = (page: Page) => page.evaluate(() => `${document.documentElement.dataset.theme} ${document.documentElement.dataset.glass}`)
const expectPainted = (page: Page, value: string) => expect.poll(() => painted(page)).toBe(value)
const copy = (page: Page) => page.evaluate((key) => localStorage.getItem(key), KEY)
const card = (page: Page) => page.locator('section').filter({ has: page.getByRole('heading', { name: /^(Apariencia|Appearance)$/ }) })
const theme = (page: Page, name: string) => card(page).getByRole('radio', { name, exact: true })
const pick = (page: Page, name: string) => card(page).getByText(name, { exact: true }).click()
const glass = (page: Page) => card(page).getByRole('switch', { name: /^(Transparencias|Transparency)$/ })
const saved = () => sql('select theme, glass from users')
const failed = (page: Page) => live(page, page.locator('[data-toast]').filter({ hasText: 'No se ha guardado en tu cuenta' }))

async function account(page: Page) {
  await page.goto('/cuenta')
  await expect(card(page)).toBeVisible()
}

async function device(browser: Browser, colorScheme: 'light' | 'dark' = 'light') {
  const context = await browser.newContext({ colorScheme, locale: 'es-ES', baseURL: WEB })
  const page = await context.newPage()
  watch(page)
  return page
}

test('the choice follows the account to another device; without one, the system', async ({ page, browser }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await signIn(page.request)
  await account(page)
  await expect(theme(page, 'Sistema')).toBeChecked()
  await expectPainted(page, 'light on')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectPainted(page, 'dark on')
  await page.emulateMedia({ colorScheme: 'light' })

  await pick(page, 'Oscuro')
  await glass(page).click()
  await expectPainted(page, 'dark off')
  await expect.poll(saved).toEqual([{ theme: 'dark', glass: false }])

  const other = await device(browser)
  await signIn(other.request)
  await account(other)
  await expectPainted(other, 'dark off')
  await expect(theme(other, 'Oscuro')).toBeChecked()
  await expect(glass(other)).toHaveAttribute('aria-checked', 'false')

  // Back to the system from the second device; the first one learns it when it loads again.
  await pick(other, 'Sistema')
  await expectPainted(other, 'light off')
  await expect.poll(saved).toEqual([{ theme: null, glass: false }])
  await page.reload()
  await expectPainted(page, 'light off')
  await expect(theme(page, 'Sistema')).toBeChecked()
  await other.context().close()
})

test('a kept choice is painted before the app answers, on any screen', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await signIn(page.request)
  await account(page)
  await pick(page, 'Oscuro')
  await glass(page).click()
  await expect.poll(saved).toEqual([{ theme: 'dark', glass: false }])

  let release!: () => void
  const held = new Promise<void>((done) => (release = done))
  await page.route('**/api/me', async (route) => {
    await held
    await route.continue()
  })
  await page.addInitScript(() => {
    const seen: string[] = []
    ;(window as unknown as { seen: string[] }).seen = seen
    new MutationObserver(() => {
      const { theme, glass } = document.documentElement?.dataset ?? {}
      if (theme) seen.push(`${theme} ${glass}`)
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-theme', 'data-glass'] })
  })
  for (const path of ['/cuenta', '/', '/entrar']) {
    await page.goto(path, { waitUntil: 'commit' })
    await expectPainted(page, 'dark off')
  }
  release()
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen)
  expect([...new Set(seen)]).toEqual(['dark off'])
})

test('signing out, an ended session and deleting the account leave nothing to the next user', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  const owner = await ownerApi()
  const invitation = (await invite(owner, 'Marta')).code

  const choose = async () => {
    await signIn(page.request)
    await account(page)
    await pick(page, 'Oscuro')
    await expectPainted(page, 'dark on')
    await expect.poll(() => copy(page)).not.toBeNull()
  }
  const gone = async () => {
    await expect(page.getByRole('button', { name: 'Entrar con Spotify' })).toBeVisible()
    await expectPainted(page, 'light on')
    expect(await copy(page)).toBeNull()
  }

  await choose()
  await page.getByRole('button', { name: 'Salir en este dispositivo' }).click()
  await gone()

  // Somebody else on the same browser.
  await spotifyMode({ user: 'one' })
  expect(await enter(page.request, invitation)).not.toContain('estado=')
  await account(page)
  await expectPainted(page, 'light on')
  await expect(theme(page, 'Sistema')).toBeChecked()
  await spotifyMode()
  await page.context().clearCookies()

  // The session ends while the screen is open: the save is refused.
  await choose()
  await sql('delete from web_sessions')
  await pick(page, 'Claro')
  await gone()
  await expect.poll(saved).toContainEqual({ theme: 'dark', glass: null })

  await choose()
  await page.getByRole('button', { name: 'Desconectar y borrar mis datos' }).click()
  await page.getByRole('dialog').getByRole('checkbox').check()
  await page.getByRole('dialog').getByRole('button', { name: /^Borrar/ }).click()
  await gone()
  await owner.dispose()
})

test('a failed save says so and the next change sends it all again', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await signIn(page.request)
  await account(page)
  let mode: 'down' | 'cut' | 'up' = 'down'
  await page.route('**/api/me/appearance', (route) =>
    mode === 'up' ? route.continue() : mode === 'cut' ? route.abort() : route.fulfill({ status: 500, json: {} }),
  )

  await pick(page, 'Oscuro')
  await expect(failed(page)).toBeVisible()
  await expectPainted(page, 'dark on')
  await expect(theme(page, 'Oscuro')).toBeChecked()

  mode = 'cut'
  await glass(page).click()
  await expect(failed(page)).toBeVisible()
  await expectPainted(page, 'dark off')
  expect(await saved()).toEqual([{ theme: null, glass: null }])

  // Coming back to the screen does not undo what is still pending.
  await goTo(page, 'Sesiones')
  await goTo(page, 'Cuenta')
  await expectPainted(page, 'dark off')

  mode = 'up'
  await glass(page).click()
  await expect.poll(saved).toEqual([{ theme: 'dark', glass: true }])
  await expect(failed(page)).toHaveCount(0)
})

test('late answers never undo the last choice', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await signIn(page.request)
  await account(page)
  const sent: unknown[] = []
  let release!: () => void
  const held = new Promise<void>((done) => (release = done))
  await page.route('**/api/me/appearance', async (route) => {
    sent.push(route.request().postDataJSON())
    if (sent.length === 1) await held
    await route.continue()
  })

  await pick(page, 'Oscuro')
  await expect.poll(() => sent.length).toBe(1)
  await pick(page, 'Claro')
  await glass(page).click()
  await pick(page, 'Oscuro')
  await expectPainted(page, 'dark off')
  // An answer about who is there that still carries the old choice, while the save waits.
  const asked = page.waitForResponse((r) => r.url() === `${WEB}/api/me`)
  await goTo(page, 'Sesiones')
  await asked
  await expectPainted(page, 'dark off')
  release()

  await expect.poll(saved).toEqual([{ theme: 'dark', glass: false }])
  await expectPainted(page, 'dark off')
  await expect(failed(page)).toHaveCount(0)
})

test('a damaged copy is ignored', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/entrar')
  for (const value of ['{', 'null', '7', '"light"', '[]', '{"theme":"pink","glass":"no"}', '']) {
    await page.evaluate(([k, v]) => localStorage.setItem(k!, v!), [KEY, value])
    await page.reload()
    await expect(page.getByRole('button', { name: 'Entrar con Spotify' }), value).toBeVisible()
    await expectPainted(page, 'dark on')
  }
  // A damaged copy does not hide what the account says.
  await signIn(page.request)
  const patched = await page.request.patch(`${WEB}/api/me/appearance`, { headers: origin, data: { theme: 'light', glass: false } })
  expect(patched.status()).toBe(204)
  await page.evaluate((k) => localStorage.setItem(k, '{'), KEY)
  await account(page)
  await expectPainted(page, 'light off')
})

test('the card: sizes, keyboard, focus, motion, languages, and nothing lost in the account', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await signIn(page.request)
  await account(page)
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(['Apariencia', 'Tus votos', 'Vetos', 'Tus correcciones', 'Este dispositivo', 'Tus datos', 'Privacidad y condiciones'])
  await expect(page.getByRole('group', { name: 'Idioma' }).getByRole('radio')).toHaveCount(2)
  await expect(card(page).getByRole('radio')).toHaveCount(3)
  await expect(page.getByRole('banner').getByRole('radio')).toHaveCount(0)

  // Keyboard alone, starting on the chosen theme.
  await theme(page, 'Sistema').focus()
  await page.keyboard.press('ArrowLeft')
  await expect(theme(page, 'Oscuro')).toBeChecked()
  await expectPainted(page, 'dark on')
  const ring = () =>
    page.evaluate(() => {
      const e = document.activeElement!
      const s = getComputedStyle(e.matches('input') ? e.closest('label')! : e)
      return `${s.outlineStyle} ${parseFloat(s.outlineWidth) >= 3}`
    })
  expect(await ring()).toBe('solid true')
  await page.keyboard.press('Tab')
  await expect(glass(page)).toBeFocused()
  expect(await ring()).toBe('solid true')
  await page.keyboard.press('Space')
  await expectPainted(page, 'dark off')
  await page.keyboard.press('Enter')
  await expectPainted(page, 'dark on')
  await expect(glass(page)).toBeFocused()
  await expect(glass(page)).toHaveAccessibleDescription('Desactívalas si notas la app lenta.')
  await expect.poll(saved).toEqual([{ theme: 'dark', glass: true }])

  const dir = process.env.SHOTS_DIR ?? 'e2e/.screens'
  for (const [width, height] of [[375, 667], [390, 844], [1280, 800], [1440, 900]] as const) {
    await page.setViewportSize({ width, height })
    for (const scheme of ['Claro', 'Oscuro']) {
      await pick(page, scheme)
      for (const lang of ['Español', 'English']) {
        await page.getByRole('main').getByText(lang, { exact: true }).click()
        await expect(card(page).getByRole('heading')).toHaveText(lang === 'English' ? 'Appearance' : 'Apariencia')
        const at = `${width} ${scheme} ${lang}`
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0)
        const bad = await card(page).evaluate((section) =>
          [...section.querySelectorAll<HTMLElement>('label, button, p, h2')].flatMap((e) => {
            const box = e.getBoundingClientRect()
            const small = e.matches('label, button') && (box.width < 43.5 || box.height < 43.5)
            return small || e.scrollWidth > e.clientWidth + 1 ? [`${e.textContent!.trim()} ${box.width}x${box.height}`] : []
          }),
        )
        expect(bad, at).toEqual([])
      }
      await page.getByRole('main').getByText('Español', { exact: true }).click()
      if (width === 375 || width === 1280) {
        await page.evaluate(() => Promise.allSettled(document.getAnimations().map((a) => a.finished)))
        await page.mouse.move(0, 0)
        const name = `${dir}/card-${width}-${scheme === 'Claro' ? 'light' : 'dark'}`
        await card(page).screenshot({ path: `${name}.png` })
        await page.screenshot({ path: `${name}-page.png`, fullPage: true })
      }
    }
  }

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await pick(page, 'Claro')
  await glass(page).click()
  const moving = await card(page).evaluate((section) =>
    [...section.querySelectorAll('*')]
      .filter((e) => getComputedStyle(e).animationName !== 'none' || parseFloat(getComputedStyle(e).transitionDuration) > 0.001)
      .map((e) => e.tagName),
  )
  expect(moving).toEqual([])
})

test('the data notices name the appearance in both languages', async ({ page }) => {
  await signIn(page.request)
  await account(page)
  for (const [lang, word, open] of [
    ['Español', /apariencia/i, 'Desconectar y borrar mis datos'],
    ['English', /appearance/i, 'Disconnect and delete my data'],
  ] as const) {
    await page.getByRole('main').getByText(lang, { exact: true }).click()
    const data = page.locator('section').filter({ has: page.getByRole('button', { name: open }) })
    await expect.soft(data, `${lang} card`).toContainText(word)
    await page.getByRole('button', { name: open }).click()
    await expect.soft(page.getByRole('dialog'), `${lang} dialog`).toContainText(word)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  }
})

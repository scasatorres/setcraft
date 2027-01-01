// Legal pages (privacy and terms) and the line every sign-in entry shows about accepting them.
import type { Locator, Page } from '@playwright/test'
import { WEB, WEB_WITHOUT_SPOTIFY } from './env'
import { expect, openControl, setAction, signIn, spotifyMode, sql, test } from './helpers'
import { invite, ownerApi } from './invitations'
import { createSet } from './set-edit'

const title = (page: Page) => page.getByRole('heading', { level: 1 })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

const languages = {
  es: {
    privacy: 'Política de privacidad',
    terms: 'Condiciones de uso',
    inPrivacy: 'política de privacidad',
    inTerms: 'condiciones de uso',
    accept: /Al continuar aceptas/,
  },
  en: {
    privacy: 'Privacy policy',
    terms: /^Terms (of use|of service)$/,
    inPrivacy: /privacy policy/i,
    inTerms: /terms/i,
    accept: /By continuing.*accept/i,
  },
} as const

/** The line is shown once, and both of its links can be seen and point to the pages. */
async function acceptLine(scope: Page | Locator, language: 'es' | 'en' = 'es') {
  const words = languages[language]
  const line = scope.getByRole('paragraph').filter({ hasText: words.accept })
  await expect(line).toBeVisible()
  const terms = line.getByRole('link', { name: words.inTerms })
  const privacy = line.getByRole('link', { name: words.inPrivacy })
  await expect(terms).toHaveAttribute('href', '/condiciones')
  await expect(privacy).toHaveAttribute('href', '/privacidad')
  return { terms, privacy }
}

/** Follows a link, in this tab or a new one, reads the page and comes back to the first. */
async function visit(page: Page, link: Locator, heading: string) {
  let opened: Page | undefined
  page.context().once('page', (other) => (opened = other))
  const from = page.url()
  await link.click()
  await expect.poll(() => !!opened || page.url() !== from).toBe(true)
  const target = opened ?? page
  await expect(title(target)).toHaveText(heading)
  if (opened) await opened.close()
  else await page.goBack()
}

async function visitBoth(page: Page, scope: Page | Locator) {
  const { terms, privacy } = await acceptLine(scope)
  await visit(page, terms, 'Condiciones de uso')
  await visit(page, privacy, 'Política de privacidad')
}

async function layout(page: Page) {
  const found = await page.evaluate(() => {
    const width = document.documentElement.clientWidth
    return {
      page: document.documentElement.scrollWidth - width,
      outside: [...document.querySelectorAll('header *, main *')]
        .filter((el) => !el.closest('.sr-only') && el.getBoundingClientRect().right > width + 1)
        .map((el) => `${el.tagName} ${el.textContent?.slice(0, 30)}`),
      // Links and buttons that are not part of a sentence: DESIGN.md asks for 44px.
      small: [...document.querySelectorAll<HTMLElement>('header a, header button, main a, main button')]
        .filter((el) => {
          const sentence = el.parentElement!.textContent!.trim() !== el.textContent!.trim() && !!el.closest('p')
          const box = el.getBoundingClientRect()
          return !sentence && box.width > 0 && Math.round(box.height) < 44
        })
        .map((el) => `${el.textContent?.trim()} ${el.getBoundingClientRect().height}`),
    }
  })
  expect(found).toEqual({ page: 0, outside: [], small: [] })
}

for (const language of ['es', 'en'] as const) {
  const words = languages[language]
  test(`1: both pages are public, linked to each other and fit 375 and 1280 px (${language})`, async ({ page }, info) => {
    const calls: string[] = []
    page.on('pageerror', (error) => calls.push(error.message))
    await page.goto('/privacidad')
    if (language === 'en') await button(page, 'English').click()
    for (const width of [375, 1280]) {
      await page.setViewportSize({ width, height: 800 })
      await page.goto('/privacidad')
      await expect(title(page)).toHaveText(words.privacy)
      await expect(page).toHaveTitle(`${words.privacy} | setcraft`)
      await expect(page.locator('html')).toHaveAttribute('lang', language)
      await layout(page)
      await page.screenshot({ path: `e2e/.screens/privacy-${language}-${info.project.name}-${width}.png`, fullPage: true })

      await page.getByRole('main').getByRole('link', { name: words.terms }).click()
      await expect(page).toHaveURL(`${WEB}/condiciones`)
      await expect(title(page)).toHaveText(words.terms)
      await layout(page)
      await page.screenshot({ path: `e2e/.screens/terms-${language}-${info.project.name}-${width}.png`, fullPage: true })

      await page.getByRole('main').getByRole('link', { name: words.privacy }).click()
      await expect(page).toHaveURL(`${WEB}/privacidad`)
      await expect(title(page)).toHaveText(words.privacy)
    }
    expect(calls).toEqual([])
  })
}

test('1: the link at the end of a page opens the other one from its top', async ({ page }) => {
  for (const [from, name, heading] of [
    ['/privacidad', 'Condiciones de uso', 'Condiciones de uso'],
    ['/condiciones', 'Política de privacidad', 'Política de privacidad'],
  ] as const) {
    await page.goto(from)
    const link = page.getByRole('main').getByRole('link', { name })
    await link.scrollIntoViewIfNeeded()
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
    await link.click()
    await expect(title(page)).toHaveText(heading)
    await expect(title(page)).toBeInViewport()
  }
})

test('1: the pages are reached from Account, and stay readable signed in', async ({ page }) => {
  await signIn(page.request)
  for (const name of ['Política de privacidad', 'Condiciones de uso']) {
    await page.goto('/cuenta')
    const link = page.getByRole('main').getByRole('link', { name })
    await expect(link).toBeVisible()
    await layout(page)
    await visit(page, link, name)
  }
  await page.goto('/privacidad')
  await expect(title(page)).toHaveText('Política de privacidad')
})

test('1: the pages are reached with the keyboard, and back returns', async ({ page }) => {
  await page.goto('/privacidad')
  await expect(title(page)).toBeVisible()
  const link = page.getByRole('main').getByRole('link', { name: 'Condiciones de uso' })
  await link.focus()
  await page.keyboard.press('Enter')
  await expect(title(page)).toHaveText('Condiciones de uso')
  await page.goBack()
  await expect(title(page)).toHaveText('Política de privacidad')
})

test('2: the access screen shows the line, in both languages, and its links work', async ({ page }) => {
  await page.goto('/')
  await visitBoth(page, page)
  await button(page, 'English').click()
  await acceptLine(page, 'en')
})

test('2: the line stays after another account, a denial, an expiry and a failed start', async ({ page }) => {
  await spotifyMode({ user: 'stranger-id' })
  await page.goto('/')
  await button(page, 'Entrar con Spotify').click()
  await expect(button(page, 'Entrar con otra cuenta')).toBeVisible()
  await acceptLine(page)

  await spotifyMode({ deny: true })
  await page.goto('/')
  await button(page, 'Entrar con Spotify').click()
  await expect(button(page, 'Intentar otra vez')).toBeVisible()
  await acceptLine(page)

  await page.goto('/api/auth/callback?code=fake-code&state=altered')
  await expect(page.getByRole('alert')).toContainText('No se puede entrar ahora')
  await acceptLine(page)

  await spotifyMode()
  await signIn(page.request)
  await page.goto('/cuenta')
  await expect(title(page)).toHaveText('Cuenta')
  await sql("update web_sessions set expires_at = now() - interval '1 second'")
  await page.reload()
  await expect(page.getByText('Tu acceso ha caducado')).toBeVisible()
  await acceptLine(page)

  await page.route('**/api/auth/login', (route) =>
    route.fulfill({ status: 429, headers: { 'retry-after': '30' }, json: { error: 'too_many_attempts' } }))
  await button(page, 'Entrar con Spotify').click()
  await expect(page.getByRole('alert')).toContainText('Demasiados intentos')
  await acceptLine(page)
})

test('2: the line is there when the server fails and when Spotify is not set up', async ({ page }) => {
  await page.route('**/api/me', (route) => route.fulfill({ status: 503, json: {} }))
  await page.goto('/entrar')
  await expect(button(page, 'Intentar otra vez')).toBeVisible()
  await acceptLine(page)
  await page.unroute('**/api/me')

  await page.goto(`${WEB_WITHOUT_SPOTIFY}/`)
  await expect(page.getByRole('alert')).toBeVisible()
  await acceptLine(page)
})

test('2: an invitation shows the line, and opening the pages keeps the invitation', async ({ page }) => {
  const { link } = await invite(await ownerApi())
  await spotifyMode({ user: 'friend-id' })
  await page.goto(link)
  await expect(button(page, 'Entrar con Spotify')).toBeVisible()
  await visitBoth(page, page)
  await button(page, 'Entrar con Spotify').click()
  await expect(title(page)).toHaveText('Mis sesiones')
})

const expireToken = () => sql("update spotify_tokens set access_expires_at = now() - interval '1 hour'")

test('2: the prompt of the export shows the line and opening it keeps the screen', async ({ page }) => {
  await sql('delete from sets')
  await signIn(page.request)
  const id = await createSet(page.request)
  await page.goto(`/sesiones/${id}`)
  await expect(title(page)).toHaveText('Viernes en casa')
  await expireToken()
  await spotifyMode({ revoked: true })
  await setAction(page, 'Exportar a Spotify')
  await page.getByRole('dialog').getByRole('button', { name: 'Crear lista', exact: true }).click()
  const prompt = page.getByText('Tu sesión sigue guardada', { exact: false })
  await expect(prompt).toBeVisible()

  const { terms, privacy } = await acceptLine(page)
  for (const [link, heading] of [[terms, 'Condiciones de uso'], [privacy, 'Política de privacidad']] as const) {
    await visit(page, link, heading)
    await expect(page).toHaveURL(`${WEB}/sesiones/${id}`)
    await expect(prompt).toBeVisible()
  }
})

test('2: the prompt of the artists panel shows the line and opening it keeps the choices', async ({ page }) => {
  await signIn(page.request)
  await expireToken()
  await page.goto('/crear')
  await openControl(page, 'artists')
  const panel = page.getByRole('group', { name: /^Artistas/ })
  const removers = panel.getByRole('button', { name: /^Quitar a / })
  await expect(removers.first()).toBeVisible()
  const before = await removers.count()
  await removers.last().click()
  await expect(removers).toHaveCount(before - 1)
  await spotifyMode({ revoked: true })
  const search = panel.getByRole('searchbox')
  await search.fill('cinco')
  await expect(panel.getByText('Spotify ha retirado el permiso')).toBeVisible()

  const { terms, privacy } = await acceptLine(panel)
  for (const [link, heading] of [[terms, 'Condiciones de uso'], [privacy, 'Política de privacidad']] as const) {
    await visit(page, link, heading)
    await expect(search).toHaveValue('cinco')
    await expect(removers).toHaveCount(before - 1)
  }
})

test('2: the prompt of the must-have panel shows the line and opening it keeps the choices', async ({ page }) => {
  await signIn(page.request)
  await page.goto('/crear')
  await openControl(page, 'mustHaves')
  const panel = page.getByRole('group', { name: 'Imprescindibles' })
  const search = panel.getByRole('searchbox')
  await search.fill('faro')
  await panel.getByRole('button', { name: 'Añadir faro 1', exact: true }).click()
  const removers = panel.getByRole('button', { name: /^Quitar la imprescindible / })
  await expect(removers).toHaveCount(1)
  await expireToken()
  await spotifyMode({ revoked: true })
  await search.fill('otro')
  await expect(panel.getByText('Spotify ha retirado el permiso')).toBeVisible()

  const { terms, privacy } = await acceptLine(panel)
  for (const [link, heading] of [[terms, 'Condiciones de uso'], [privacy, 'Política de privacidad']] as const) {
    await visit(page, link, heading)
    await expect(search).toHaveValue('otro')
    await expect(removers).toHaveCount(1)
  }
})

test('2: the prompt of the must-have dialog of a set shows the line and opening it keeps the dialog', async ({ page }) => {
  await sql('delete from sets')
  await signIn(page.request)
  const id = await createSet(page.request)
  await page.goto(`/sesiones/${id}`)
  await expect(title(page)).toHaveText('Viernes en casa')
  await expireToken()
  await spotifyMode({ revoked: true })
  await setAction(page, 'Añadir imprescindible')
  const dialog = page.getByRole('dialog', { name: 'Añadir imprescindible' })
  const search = dialog.getByRole('searchbox')
  await search.fill('faro')
  await expect(dialog.getByText('Spotify ha retirado el permiso')).toBeVisible()

  const { terms, privacy } = await acceptLine(dialog)
  for (const [link, heading] of [[terms, 'Condiciones de uso'], [privacy, 'Política de privacidad']] as const) {
    await visit(page, link, heading)
    await expect(search).toHaveValue('faro')
  }
})

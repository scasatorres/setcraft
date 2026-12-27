// The owner is told whom to add in the Spotify dashboard: two browsers against the production build.
import { request as playwright, type Browser, type Locator, type Page } from '@playwright/test'
import { WEB } from './env'
import { count, expect, goTo, menuButton, openSections, section, signIn, spotifyMode, sql, test } from './helpers'
import { enter, invite, ownerApi } from './invitations'

const LONG = 'W'.repeat(40)
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const title = (page: Page) => page.getByRole('heading', { level: 1 })
const entry = (page: Page, label: string) =>
  page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: label, exact: true }) })
const done = (page: Page, label = 'Lucía') => button(page, `Ya la he añadido: «${label}»`)
const nav = (page: Page, name = 'Invitaciones') => section(page, name)
const listTitle = (page: Page) => page.getByRole('heading', { name: 'Personas e invitaciones' })
const notice = (page: Page, label = 'Lucía') => entry(page, label).getByText('Spotify no admite su cuenta')

/** The navigation link says how many there are, to the eye and to a screen reader; nothing if none. */
async function badge(page: Page, n: number) {
  const said = n === 1 ? '1 cuenta por añadir en Spotify' : `${n} cuentas por añadir en Spotify`
  if (await openSections(page)) {
    await linkSays(page, n, said)
    await page.keyboard.press('Escape')
    // Also on the button: its name, and a dot for the eye.
    await expect(menuButton(page)).toHaveAccessibleName(n ? `Menú, ${said}` : 'Menú')
    await expect(menuButton(page).locator('[data-dot]')).toHaveCount(n ? 1 : 0)
    return
  }
  await linkSays(page, n, said)
}

async function linkSays(page: Page, n: number, said: string) {
  if (n === 0) {
    await expect(nav(page)).toHaveAccessibleName('Invitaciones')
    await expect(nav(page)).toHaveText('Invitaciones')
    return
  }
  await expect(nav(page)).toHaveAccessibleName(new RegExp(`^Invitaciones\\D*${said}$`))
  await expect(nav(page).getByText(String(n), { exact: true })).toBeVisible()
  // The navigation is at the top of the page: the screen may have scrolled down to the list.
  await nav(page).scrollIntoViewIfNeeded()
  await expect(nav(page).getByText(String(n), { exact: true })).toBeInViewport({ ratio: 1 })
}

async function ownerAt(page: Page, path = '/invitaciones') {
  await spotifyMode()
  await signIn(page.request)
  await page.goto(path)
}

/** An invitation already refused by Spotify, without going through a browser. */
async function refused(label = 'Lucía', user = 'friend-id') {
  const owner = await ownerApi()
  const invitation = await invite(owner, label)
  await spotifyMode({ user, profileStatus: 403 })
  expect(await enter(await playwright.newContext(), invitation.code)).toBe('/entrar?estado=sin-alta')
  await spotifyMode()
  return invitation
}

async function visitor(browser: Browser) {
  const context = await browser.newContext({ baseURL: WEB, locale: 'es-ES' })
  return context.newPage()
}

async function tryToEnter(friend: Page, link: string, profileStatus: number) {
  await spotifyMode({ user: 'friend-id', profileStatus })
  await friend.goto('about:blank')
  await friend.goto(link)
  await button(friend, 'Entrar con Spotify').click()
  if (profileStatus === 403) {
    await expect(friend.getByText('Spotify todavía no admite tu cuenta')).toBeVisible()
    await expect(friend.getByText('Pide al propietario que añada tu cuenta')).toBeVisible()
  } else await expect(title(friend)).toHaveText('Mis sesiones')
  await spotifyMode()
}

async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
  const wrong = await page.locator('header *, nav *, main :is(h1, h2, h3, p, strong, a, button, span)').evaluateAll(
    (elements) => elements.filter((e) => {
      const box = e.getBoundingClientRect()
      const clipped = e.clientWidth > 1 && e.scrollWidth > e.clientWidth + 1
      return box.width > 1 && (clipped || box.right > window.innerWidth + 1 || box.left < -1)
    }).map((e) => `${e.tagName} ${e.textContent}`),
  )
  expect(wrong).toEqual([])
}

/** The navigation keeps its links on one line, with the number too; in the menu they are rows. */
async function oneRow(page: Page) {
  if (await menuButton(page).isVisible()) return
  const tops = await page
    .getByRole('navigation')
    .getByRole('link')
    .evaluateAll((links) => links.map((link) => link.getBoundingClientRect().top))
  expect(new Set(tops).size).toBe(1)
}

async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible()
  for (let i = 0; i < 40; i++) {
    if (await target.evaluate((element) => element === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error(`${target} cannot be reached with Tab`)
}

/** Day and short month of a moment, as the criteria ask for the date of the last attempt. */
function dayAndMonth(date: Date, locale: string) {
  const month = date.toLocaleDateString(locale, { month: 'short' }).replace('.', '')
  return new RegExp(`(\\b${date.getDate()}\\b\\D{0,6}${month})|(${month}\\D{0,3}\\b${date.getDate()}\\b)`, 'i')
}

test('1, 3, 4, 5: rejected, told to the owner, added, rejected again and finally in', async ({ page, browser }) => {
  await ownerAt(page, '/')
  await badge(page, 0)
  const { link } = await invite(page.request)
  const friend = await visitor(browser)
  await tryToEnter(friend, link, 403)

  await goTo(page, 'Invitaciones')
  await expect(notice(page)).toBeVisible()
  await expect(entry(page, 'Lucía')).toContainText('Intentó entrar el')
  await expect(entry(page, 'Lucía').getByText('Intentó entrar el')).toContainText(dayAndMonth(new Date(), 'es-ES'))
  await expect(entry(page, 'Lucía')).toContainText('Pendiente')
  await expect(entry(page, 'Lucía').getByRole('link', { name: 'Abrir el panel de Spotify' }))
    .toHaveAttribute('href', 'https://developer.spotify.com/dashboard')
  await expect(entry(page, 'Lucía').getByRole('button', { name: /Anular/ })).toBeVisible()
  await badge(page, 1)

  // The date is that of the last attempt, not of the first.
  const earlier = new Date(Date.now() - 3 * 86_400_000)
  earlier.setHours(12, 0, 0, 0)
  await sql(`update invitations set rejected_at = '${earlier.toISOString()}'`)
  await page.reload()
  await expect(entry(page, 'Lucía').getByText('Intentó entrar el')).toContainText(dayAndMonth(earlier, 'es-ES'))
  await tryToEnter(friend, link, 403)
  await page.reload()
  await expect(entry(page, 'Lucía').getByText('Intentó entrar el')).toContainText(dayAndMonth(new Date(), 'es-ES'))
  await badge(page, 1)

  await done(page).click()
  await expect(notice(page)).toHaveCount(0)
  await expect(done(page)).toHaveCount(0)
  await expect(listTitle(page)).toBeFocused()
  await badge(page, 0)
  await expect(entry(page, 'Lucía')).toContainText('Pendiente')
  await page.reload()
  await expect(entry(page, 'Lucía')).toBeVisible()
  await expect(notice(page)).toHaveCount(0)
  await badge(page, 0)

  await tryToEnter(friend, link, 403)
  await goTo(page, 'Sesiones')
  await goTo(page, 'Invitaciones')
  await expect(notice(page)).toBeVisible()
  await badge(page, 1)

  await tryToEnter(friend, link, 200)
  await page.reload()
  await expect(entry(page, 'Lucía')).toContainText('Usada')
  await expect(notice(page)).toHaveCount(0)
  await expect(done(page)).toHaveCount(0)
  await badge(page, 0)

  // 7: the invited person sees no number anywhere.
  await expect(friend.getByRole('link', { name: /Invitaciones/ })).toHaveCount(0)
  await expect(friend.getByText(/por añadir/)).toHaveCount(0)
  await friend.context().close()
})

test('2: the number shows on every screen of the owner, also with the list never opened', async ({ page }) => {
  await refused('Una', 'one-id')
  await ownerAt(page, '/')
  await badge(page, 1)
  for (const path of ['/cuenta', '/invitaciones', '/']) {
    await page.goto(path)
    await expect(title(page)).toBeVisible()
    await badge(page, 1)
  }
  await refused('Dos', 'two-id')
  await page.goto('/cuenta')
  await badge(page, 2)
  await page.goto('/')
  await goTo(page, 'Invitaciones')
  await done(page, 'Una').click()
  await badge(page, 1)
  await expect(notice(page, 'Una')).toHaveCount(0)
  await expect(notice(page, 'Dos')).toBeVisible()
  await goTo(page, 'Cuenta')
  await badge(page, 1)
})

test('2: a screen already open takes the number from each reading of the list', async ({ page }) => {
  await ownerAt(page, '/cuenta')
  await badge(page, 0)
  await refused()
  await goTo(page, 'Invitaciones')
  await badge(page, 1)
  await sql('update invitations set rejected_at = null')
  await goTo(page, 'Cuenta')
  await goTo(page, 'Invitaciones')
  await expect(entry(page, 'Lucía')).toBeVisible()
  await badge(page, 0)
})

test('4: revoking from the card removes the notice and the number at once', async ({ page }) => {
  await refused()
  await ownerAt(page)
  await badge(page, 1)

  await entry(page, 'Lucía').getByRole('button', { name: /Anular/ }).click()
  await button(page, 'Anular invitación').click()

  await expect(entry(page, 'Lucía')).toContainText('Anulada')
  await expect(notice(page)).toHaveCount(0)
  await expect(done(page)).toHaveCount(0)
  await badge(page, 0)
})

for (const [state, change] of [
  ['used', 'used_at = now()'],
  ['revoked', 'revoked_at = now()'],
  ['expired', "expires_at = now() - interval '1 second'"],
  ['already cleared', 'rejected_at = null'],
] as const) {
  test(`3, 4: pressing the button on a screen left behind, the invitation ${state}, brings it up to date`, async ({ page }) => {
    await refused()
    await ownerAt(page)
    await badge(page, 1)
    await sql(`update invitations set ${change}`)

    await done(page).click()

    await expect(done(page)).toHaveCount(0)
    await expect(notice(page)).toHaveCount(0)
    await badge(page, 0)
    await expect(listTitle(page)).toBeVisible()
  })
}

for (const failure of ['the request never arrives', 'the server fails', 'the answer is lost'] as const) {
  test(`3, 9: when ${failure} the owner is told and can end it`, async ({ page }) => {
    await refused()
    await refused('Otra', 'other-id')
    await ownerAt(page)
    await badge(page, 2)
    let sends = 0
    await page.route('**/registered', async (route) => {
      if (route.request().method() !== 'POST' || ++sends > 1) return route.continue()
      if (failure === 'the server fails') return route.fulfill({ status: 500, json: {} })
      if (failure === 'the answer is lost') await route.fetch()
      return route.abort()
    })

    await tabTo(page, done(page))
    await page.keyboard.press('Enter')

    await expect(page.getByRole('alert')).toContainText('No se ha podido completar')
    await expect(page.getByRole('alert')).toBeInViewport()
    // The focus is not dropped on the page.
    await expect.poll(() => page.evaluate(() => document.activeElement === document.body)).toBe(false)
    if (failure === 'the answer is lost') {
      // Either the screen already shows the truth or the button is still there to be pressed again.
      if (await done(page).isVisible()) await done(page).click()
    } else {
      await expect(notice(page)).toBeVisible()
      await badge(page, 2)
      await done(page).click()
    }

    await expect(notice(page)).toHaveCount(0)
    await expect(done(page)).toHaveCount(0)
    await expect(notice(page, 'Otra')).toBeVisible()
    await badge(page, 1)
    expect((await sql('select label from invitations where rejected_at is not null')).map((r) => r.label)).toEqual(['Otra'])
  })
}

test('3: a double click sends one request and ends without an error', async ({ page }) => {
  await refused()
  await ownerAt(page)
  let sends = 0
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/registered')) sends++
  })

  await done(page).dblclick()

  await expect(done(page)).toHaveCount(0)
  await badge(page, 0)
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(sends).toBe(1)
  expect(await count('invitations')).toBe(1)
})

for (const width of [320, 1280]) {
  test(`9: at ${width} px, with the longest label and every seat refused, all fits and works by keyboard`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    const labels = [LONG, 'p2', 'p3', 'p4', 'p5']
    for (const [index, label] of labels.entries()) await refused(label, `friend-${index}`)
    await ownerAt(page)
    await expect(notice(page, LONG)).toBeVisible()
    await badge(page, 5)
    await fits(page)
    await oneRow(page)

    if (await menuButton(page).isVisible()) {
      await tabTo(page, menuButton(page))
      await page.keyboard.press('Enter')
      await tabTo(page, nav(page))
      await page.keyboard.press('Escape')
      await expect(menuButton(page)).toBeFocused()
    } else await tabTo(page, nav(page))
    await tabTo(page, entry(page, LONG).getByRole('link', { name: 'Abrir el panel de Spotify' }))
    await tabTo(page, done(page, LONG))
    await expect(done(page, LONG)).toBeFocused()
    await page.keyboard.press('Space')

    await expect(listTitle(page)).toBeFocused()
    await expect(listTitle(page)).toBeInViewport()
    await badge(page, 4)
    await fits(page)
    for (const path of ['/', '/cuenta']) {
      await page.goto(path)
      await badge(page, 4)
      await fits(page)
    }
  })

  test(`9: at ${width} px, in English`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await refused(LONG)
    await ownerAt(page)
    await expect(notice(page, LONG)).toBeVisible()

    await goTo(page, 'Cuenta')
    await page.getByRole('radio', { name: 'English' }).check()
    await goTo(page, 'Invitations')

    const card = entry(page, LONG)
    await expect(card.getByText('Spotify does not')).toBeVisible()
    await expect(card.getByText('Spotify does not')).toContainText(dayAndMonth(new Date(), 'en'))
    await expect(card).not.toContainText(/Intentó|añadido|invitations\./)
    const opened = await openSections(page)
    await expect(nav(page, 'Invitations')).toHaveAccessibleName(/^Invitations\D*1 account to add (in|to|on) Spotify$/)
    await expect(nav(page, 'Invitations').getByText('1', { exact: true })).toBeInViewport({ ratio: 1 })
    if (opened) await page.keyboard.press('Escape')
    await fits(page)

    await card.getByRole('button', { name: new RegExp(`added.*«?.?${LONG}`, 'i') }).press('Enter')
    await expect(card.getByText('Spotify does not')).toHaveCount(0)
    await openSections(page)
    await expect(nav(page, 'Invitations')).toHaveAccessibleName('Invitations')
    if (await menuButton(page).isVisible()) await page.keyboard.press('Escape')
    await fits(page)
  })
}

test('3: when the list cannot be read again after the button, loading it later shows it done', async ({ page }) => {
  await refused()
  await ownerAt(page)
  await badge(page, 1)
  let broken = true
  await page.route('**/api/invitations', (route) =>
    route.request().method() === 'GET' && broken ? route.abort() : route.continue())

  await done(page).click()

  await expect.poll(async () => (await sql('select count(rejected_at)::int as n from invitations'))[0]!.n).toBe(0)
  await expect(page.getByRole('alert')).toBeVisible()
  broken = false
  await page.reload()
  await expect(entry(page, 'Lucía')).toBeVisible()
  await expect(notice(page)).toHaveCount(0)
  await badge(page, 0)
})

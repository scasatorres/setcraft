// Withdrawing an access, with the owner and the invited person in two browsers.
import type { Browser, Locator, Page } from '@playwright/test'
import { WEB } from './env'
import { count, expect, signIn, spotifyMode, test } from './helpers'
import { enter, invite, ownerApi } from './invitations'

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true })
const title = (page: Page) => page.getByRole('heading', { level: 1 })
const entry = (page: Page, label: string) =>
  page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: label, exact: true }) })
const opener = (page: Page, label: string) => entry(page, label).getByRole('button', { name: /Retirar acceso|Withdraw access/ })
const dialog = (page: Page) => page.getByRole('dialog')
const confirm = (page: Page) => dialog(page).getByRole('button', { name: /^(Retirar y borrar datos|Withdraw and delete data)$/ })
const notice = (page: Page, label: string) =>
  page.getByRole('status').filter({ hasText: new RegExp(`Acceso de «${label}» retirado|Access of “${label}” withdrawn`) })

async function friendJoins(browser: Browser, label = 'Lucía', user = 'friend-id') {
  const { code } = await invite(await ownerApi(), label)
  const context = await browser.newContext({ baseURL: WEB, locale: 'es-ES' })
  await spotifyMode({ user })
  expect(await enter(context.request, code)).not.toContain('estado=')
  const page = await context.newPage()
  await page.goto('/')
  await expect(title(page)).toHaveText('Mis sesiones')
  return page
}

async function ownerAt(page: Page, path = '/invitaciones') {
  await spotifyMode()
  await signIn(page.request)
  await page.goto(path)
}

function countWithdrawals(page: Page) {
  const sent: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/withdraw')) sent.push(r.url())
  })
  return sent
}

async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
  const wrong = await page.locator('main :is(h1, h2, h3, p, strong, a, button, span), dialog[open], dialog[open] :is(h2, p, button)').evaluateAll(
    (elements) => elements.filter((e) => {
      const box = e.getBoundingClientRect()
      const clipped = e.clientWidth > 1 && e.scrollWidth > e.clientWidth + 1
      return box.width > 1 && (clipped || box.right > window.innerWidth + 1 || box.left < -1)
    }).map((e) => `${e.tagName} ${e.textContent}`),
  )
  expect(wrong).toEqual([])
}

async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible()
  for (let i = 0; i < 40; i++) {
    if (await target.evaluate((element) => element === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error(`${target} cannot be reached with Tab`)
}

const focused = (page: Page) =>
  page.evaluate(() => (document.activeElement === document.body ? '' : (document.activeElement?.textContent ?? '')))

test('1, 2, 3: asks first, then the person is out in their own browser and needs another invitation', async ({ page, browser }) => {
  const friend = await friendJoins(browser)
  await friend.getByRole('link', { name: 'Cuenta' }).click()
  await expect(title(friend)).toHaveText('Cuenta')
  await ownerAt(page)
  const sent = countWithdrawals(page)
  await expect(page.getByText('1 de 5 plazas ocupadas')).toBeVisible()

  // Every way out of the dialog leaves everything as it was.
  for (const way of ['Cancelar', 'Cerrar', 'Escape']) {
    await opener(page, 'Lucía').click()
    await expect(page.getByRole('dialog', { name: '¿Retirar el acceso a «Lucía»?' })).toBeVisible()
    await expect(dialog(page)).toContainText('No se puede deshacer')
    if (way === 'Escape') await page.keyboard.press('Escape')
    else await dialog(page).getByRole('button', { name: way, exact: true }).click()
    await expect(dialog(page), way).toBeHidden()
    await expect(opener(page, 'Lucía'), way).toBeFocused()
  }
  expect(sent).toEqual([])
  expect(await count('users')).toBe(2)

  await opener(page, 'Lucía').click()
  await confirm(page).click()

  await expect(dialog(page)).toBeHidden()
  await expect(notice(page, 'Lucía')).toBeVisible()
  await expect(notice(page, 'Lucía')).toContainText('cuenta en el panel de Spotify')
  await expect(notice(page, 'Lucía').getByRole('link', { name: 'Abrir el panel de Spotify' }))
    .toHaveAttribute('href', 'https://developer.spotify.com/dashboard')
  await expect(entry(page, 'Lucía')).toHaveCount(0)
  await expect(page.getByText('0 de 5 plazas ocupadas')).toBeVisible()
  expect(sent).toHaveLength(1)
  expect([await count('users'), await count('spotify_tokens'), await count('web_sessions')]).toEqual([1, 1, expect.any(Number)])
  await page.reload()
  await expect(page.getByText('Aún no has invitado a nadie')).toBeVisible()

  // The screen the person had open: their next action takes them out.
  const answer = friend.waitForResponse((r) => new URL(r.url()).pathname === '/api/me')
  await friend.reload()
  expect((await answer).status()).toBe(401)
  await expect(button(friend, 'Entrar con Spotify')).toBeVisible()
  await spotifyMode({ user: 'friend-id' })
  await button(friend, 'Entrar con Spotify').click()
  await expect(friend.getByText('Necesitas una invitación')).toBeVisible()
  expect(await count('users')).toBe(1)
  await friend.context().close()
})

test('2: the open tab of the withdrawn person leaves at their next action, without reloading', async ({ page, browser }) => {
  const friend = await friendJoins(browser)
  await friend.getByRole('link', { name: 'Cuenta' }).click()
  await button(friend, 'Desconectar y borrar mis datos').click()
  await friend.getByRole('checkbox').check()
  await ownerAt(page)
  await opener(page, 'Lucía').click()
  await confirm(page).click()
  await expect(notice(page, 'Lucía')).toBeVisible()

  const answer = friend.waitForResponse((r) => new URL(r.url()).pathname === '/api/me')
  await button(friend, 'Borrar mis datos').click()

  expect((await answer).status()).toBe(401)
  await expect(button(friend, 'Entrar con Spotify')).toBeVisible()
  expect(await count('users')).toBe(1)
  await friend.context().close()
})

test('1, 3: with every seat taken by people, withdrawing one frees it, one at a time', async ({ page, browser }) => {
  for (const n of [1, 2, 3, 4, 5]) await (await friendJoins(browser, `p${n}`, `friend-${n}`)).context().close()
  await ownerAt(page)
  await expect(page.getByText('5 de 5 plazas ocupadas')).toBeVisible()
  await expect(page.getByText('retira un acceso')).toBeVisible()
  await expect(page.getByLabel('Apodo')).toHaveCount(0)

  await opener(page, 'p3').click()
  await confirm(page).click()

  await expect(notice(page, 'p3')).toBeVisible()
  await expect(page.getByText('4 de 5 plazas ocupadas')).toBeVisible()
  await expect(page.getByText('No quedan plazas')).toHaveCount(0)
  await expect(page.getByLabel('Apodo')).toBeVisible()
  await expect(page.getByRole('listitem')).toHaveCount(4)

  // A second one right after: its own notice, with the focus on it again.
  await opener(page, 'p1').click()
  await confirm(page).click()
  await expect(notice(page, 'p1')).toBeVisible()
  await expect(notice(page, 'p3')).toHaveCount(0)
  await expect.poll(() => focused(page)).toContain('«p1»')
  await expect(page.getByText('3 de 5 plazas ocupadas')).toBeVisible()
  expect(await count('users')).toBe(4)
})

for (const [name, failure] of [
  ['the request never arrives', 'abort'],
  ['the server fails', '500'],
  ['the answer is lost after deleting', 'lost'],
] as const) {
  test(`5: when ${name}, sending it again ends well and deletes only that person`, async ({ page, browser }) => {
    await (await friendJoins(browser)).context().close()
    await (await friendJoins(browser, 'Otra', 'other-id')).context().close()
    await ownerAt(page)
    let sends = 0
    await page.route('**/withdraw', async (route) => {
      if (route.request().method() !== 'POST' || ++sends > 1) return route.continue()
      if (failure === '500') return route.fulfill({ status: 500, json: {} })
      if (failure === 'lost') await route.fetch()
      return route.abort()
    })

    await opener(page, 'Lucía').click()
    await confirm(page).click()

    await expect(page.getByRole('alert')).toContainText('No se ha podido completar')
    await expect(page.getByRole('alert')).toBeInViewport()
    await expect(notice(page, 'Lucía')).toHaveCount(0)
    await expect.poll(() => focused(page)).not.toBe('')
    // The person retries from whatever the screen offers: the dialog still open, or the entry.
    if (await confirm(page).isVisible()) await confirm(page).click()
    else if (await opener(page, 'Lucía').isVisible()) {
      await opener(page, 'Lucía').click()
      await confirm(page).click()
    }

    await expect(entry(page, 'Lucía')).toHaveCount(0)
    await expect(entry(page, 'Otra')).toBeVisible()
    await expect(dialog(page)).toBeHidden()
    await expect(page.getByText('1 de 5 plazas ocupadas')).toBeVisible()
    if (failure !== 'lost') await expect(notice(page, 'Lucía')).toBeVisible()
    expect(await count('users')).toBe(2)
  })
}

test('5: a double click sends one request', async ({ page, browser }) => {
  await (await friendJoins(browser)).context().close()
  await ownerAt(page)
  const sent = countWithdrawals(page)
  await opener(page, 'Lucía').click()
  await confirm(page).dblclick()
  await expect(notice(page, 'Lucía')).toBeVisible()
  expect(sent).toHaveLength(1)
})

test('5: a second tab of the owner that still shows the person deletes nothing else', async ({ page, browser }) => {
  await (await friendJoins(browser)).context().close()
  await (await friendJoins(browser, 'Otra', 'other-id')).context().close()
  await ownerAt(page)
  const second = await page.context().newPage()
  await second.goto('/invitaciones')
  await opener(second, 'Lucía').click()
  await opener(page, 'Lucía').click()
  await confirm(page).click()
  await expect(notice(page, 'Lucía')).toBeVisible()

  const answer = second.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/withdraw'))
  await confirm(second).click()

  expect((await answer).status()).toBeLessThan(500)
  await expect(dialog(second)).toBeHidden()
  await expect(entry(second, 'Lucía')).toHaveCount(0)
  await expect(entry(second, 'Otra')).toBeVisible()
  await expect.poll(() => focused(second)).not.toBe('')
  expect(await count('users')).toBe(2)
})

test('1, 5: the person deletes their own data while the dialog is open', async ({ page, browser }) => {
  const friend = await friendJoins(browser)
  await ownerAt(page)
  await opener(page, 'Lucía').click()
  expect((await friend.request.delete(`${WEB}/api/me`, { headers: { origin: WEB } })).status()).toBe(204)

  await confirm(page).click()

  await expect(dialog(page)).toBeHidden()
  await expect(entry(page, 'Lucía')).toContainText('Se fue')
  await expect(opener(page, 'Lucía')).toHaveCount(0)
  await expect(notice(page, 'Lucía')).toHaveCount(0)
  await expect.poll(() => focused(page)).not.toBe('')
  await friend.context().close()
})

test('4: an invited person has no screen and no button to withdraw, and the owner has none for themselves', async ({ page, browser }) => {
  const friend = await friendJoins(browser)
  await friend.goto('/invitaciones')
  await expect(title(friend)).toHaveText('Mis sesiones')
  await expect(friend.getByRole('button', { name: /Retirar acceso/ })).toHaveCount(0)
  await friend.context().close()

  await ownerAt(page)
  await expect(page.getByRole('listitem')).toHaveCount(1)
  await expect(page.getByRole('button', { name: /Retirar acceso/ })).toHaveCount(1)
})

for (const [language, texts] of [
  ['es', {
    title: 'Invitaciones', open: 'Retirar acceso', dialog: '¿Retirar el acceso a «L»?', warning: 'No se puede deshacer',
    notice: 'cuenta en el panel de Spotify', link: 'Abrir el panel de Spotify', foreign: /Withdraw|cannot be undone|dashboard/i,
  }],
  ['en', {
    title: 'Invitations', open: 'Withdraw access', dialog: 'Withdraw access from “L”?', warning: 'This cannot be undone',
    notice: 'account in the Spotify dashboard', link: 'Open the Spotify dashboard', foreign: /Retirar|deshacer|plazas|panel de/i,
  }],
] as const) {
  test(`the whole withdrawal works with the keyboard and fits 320 px with a long label (${language})`, async ({ page, browser }) => {
    const long = 'W'.repeat(40)
    await (await friendJoins(browser, long)).context().close()
    await ownerAt(page, '/cuenta')
    if (language === 'en') await page.getByRole('radio', { name: 'English' }).check()
    await page.setViewportSize({ width: 320, height: 640 })
    await page.getByRole('link', { name: texts.title }).click()
    await expect(title(page)).toHaveText(texts.title)
    await expect(opener(page, long)).toContainText(texts.open)
    // The visible words are part of the accessible name, which also says whom.
    await expect(opener(page, long)).toHaveAccessibleName(new RegExp(`^${texts.open}.*${long}`))
    await fits(page)

    await tabTo(page, opener(page, long))
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: texts.dialog.replace('L', long) })).toBeVisible()
    await expect(dialog(page)).toContainText(texts.warning)
    await expect(dialog(page).locator(':focus')).toHaveCount(1)
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press(i < 4 ? 'Tab' : 'Shift+Tab')
      expect(await page.evaluate(() => {
        const active = document.activeElement
        return active === document.body || !!active?.closest('dialog')
      })).toBe(true)
    }
    await fits(page)
    expect(await dialog(page).innerText()).not.toMatch(texts.foreign)
    await page.keyboard.press('Escape')
    await expect(opener(page, long)).toBeFocused()
    await page.keyboard.press('Space')
    await tabTo(page, confirm(page))
    await expect(confirm(page)).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('Enter')

    await expect(notice(page, long)).toContainText(texts.notice)
    await expect(notice(page, long)).toBeInViewport()
    await expect.poll(() => focused(page)).toContain(long)
    expect(await page.locator('main').innerText()).not.toMatch(texts.foreign)
    await page.keyboard.press('Tab')
    await expect(page.getByRole('link', { name: texts.link })).toBeFocused()
    expect(await count('users')).toBe(1)
    // Last, so that an overflow does not hide what the keyboard does.
    await page.screenshot({ path: `e2e/.screens/invitaciones-retirada-apodo-largo-320-${language}-${test.info().project.name}.png`, fullPage: true })
    await fits(page)
  })
}

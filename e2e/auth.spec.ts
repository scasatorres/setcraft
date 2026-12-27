import type { Page } from '@playwright/test'
import { WEB_WITHOUT_SPOTIFY } from './env'
import { count, expect, goTo, menuButton, signIn, spotifyMode, sql, test } from './helpers'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const title = (page: Page) => page.getByRole('heading', { level: 1 })
const accessTitle = 'Prepara tu sesión por fases'

async function enterAsOwner(page: Page, path = '/') {
  await signIn(page.request)
  await page.goto(path)
}

async function openDeleteDialog(page: Page) {
  await button(page, 'Desconectar y borrar mis datos').click()
  return page.getByRole('dialog', { name: '¿Borrar todos tus datos?' })
}

/** Moves with Tab until the element has the focus, as a keyboard user would. */
async function tabTo(page: Page, name: string, role: 'button' | 'link' = 'button') {
  const target = page.getByRole(role, { name, exact: true })
  await expect(target).toBeVisible()
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press('Tab')
    if (await target.evaluate((element) => element === document.activeElement)) return target
  }
  throw new Error(`${name} cannot be reached with Tab`)
}

/** On a narrow screen the sections are behind the menu, opened here without the mouse. */
async function sectionsByKeyboard(page: Page) {
  await expect(page.getByRole('banner').getByRole('navigation').or(menuButton(page))).toBeVisible()
  if (!(await menuButton(page).isVisible())) return
  await tabTo(page, 'Menú')
  await page.keyboard.press('Enter')
}

test('1: the owner signs in with Spotify, reaches the sets and stays after reloading', async ({ page }) => {
  const problems: string[] = []
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (message) => message.text().includes('Content Security Policy') && problems.push(message.text()))
  await page.goto('/')
  await button(page, 'Entrar con Spotify').click()

  await expect(title(page)).toHaveText('Mis sesiones')
  await expect(page).toHaveTitle('Mis sesiones | setcraft')
  await page.reload()
  await expect(title(page)).toHaveText('Mis sesiones')
  await page.goto('/entrar')
  await expect(title(page)).toHaveText('Mis sesiones')
  expect(problems).toEqual([])
})

test('2: another account is told it needs an invitation', async ({ page }) => {
  await spotifyMode({ user: 'stranger-id' })
  await page.goto('/')
  await button(page, 'Entrar con Spotify').click()

  await expect(page.getByText('Necesitas una invitación')).toBeVisible()
  await expect(page).toHaveTitle('Entrar | setcraft')
  await expect(button(page, 'Entrar con otra cuenta')).toBeVisible()
  expect(await count('users')).toBe(0)

  await page.getByRole('button', { name: 'English' }).click()
  await expect(page.getByText('You need an invitation')).toBeVisible()
  await expect(page).toHaveTitle('Sign in | setcraft')
})

test('3: a denied permission shows a message and can be retried', async ({ page }) => {
  await spotifyMode({ deny: true })
  await page.goto('/')
  await button(page, 'Entrar con Spotify').click()

  await expect(page.getByText('No diste permiso en Spotify')).toBeVisible()
  await spotifyMode()
  await button(page, 'Intentar otra vez').click()
  await expect(title(page)).toHaveText('Mis sesiones')
})

test('3: an altered state shows a message and opens nothing', async ({ page }) => {
  await page.goto('/api/auth/callback?code=fake-code&state=altered')

  await expect(page.getByRole('alert')).toContainText('No se puede entrar ahora')
  await page.goto('/')
  await expect(title(page)).toHaveText(accessTitle)
})

test('4: the page can read no token', async ({ page }) => {
  const bodies: Promise<string>[] = []
  page.on('response', (response) => {
    if (response.url().includes(':4173')) {
      bodies.push(response.headersArray().then((headers) => JSON.stringify(headers)))
      bodies.push(response.text().catch(() => ''))
    }
  })
  await page.goto('/')
  await button(page, 'Entrar con Spotify').click()
  await expect(title(page)).toHaveText('Mis sesiones')

  const readable = await page.evaluate(() => document.cookie + JSON.stringify(localStorage) + JSON.stringify(sessionStorage))
  expect((await Promise.all(bodies)).join() + readable).not.toMatch(/fake-(access|refresh)-token/)
  expect(await page.evaluate(() => document.cookie)).toBe('')
})

test('5: signing out returns to the access screen and going back shows nothing private', async ({ page }) => {
  await enterAsOwner(page)
  await goTo(page, 'Cuenta')
  await button(page, 'Salir en este dispositivo').click()

  await expect(title(page)).toHaveText(accessTitle)
  await page.goBack()
  await expect(title(page)).toHaveText(accessTitle)
  await page.goto('/cuenta')
  await expect(title(page)).toHaveText(accessTitle)
})

test('5: deleting asks for confirmation, can be cancelled and then removes everything', async ({ page }) => {
  await enterAsOwner(page, '/cuenta')
  let dialog = await openDeleteDialog(page)
  const confirm = dialog.getByRole('button', { name: 'Borrar mis datos' })
  await expect(confirm).toBeDisabled()
  await dialog.getByRole('checkbox').check()
  await dialog.getByRole('button', { name: 'Cancelar' }).click()
  await expect(dialog).toBeHidden()
  expect(await count('users')).toBe(1)

  dialog = await openDeleteDialog(page)
  // The confirmation does not survive closing the dialog.
  await expect(dialog.getByRole('checkbox')).not.toBeChecked()
  await dialog.getByRole('checkbox').check()
  await confirm.click()

  await expect(page.getByText('Datos borrados')).toBeVisible()
  await expect(dialog).toBeHidden()
  for (const table of ['users', 'spotify_tokens', 'web_sessions']) expect(await count(table)).toBe(0)
  await page.goto('/cuenta')
  await expect(title(page)).toHaveText(accessTitle)
})

test('5: says that nothing was confirmed or closed when the connection fails', async ({ page }) => {
  await enterAsOwner(page, '/cuenta')
  await page.route('**/api/me', (route) =>
    route.request().method() === 'DELETE' ? route.abort() : route.continue(),
  )
  await page.route('**/api/auth/logout', (route) => route.abort())

  await button(page, 'Salir en este dispositivo').click()
  await expect(page.getByRole('alert')).toContainText('No has salido')

  const dialog = await openDeleteDialog(page)
  await dialog.getByRole('checkbox').check()
  await dialog.getByRole('button', { name: 'Borrar mis datos' }).click()
  await expect(page.getByText('No se ha confirmado el borrado')).toBeVisible()
  await expect(title(page)).toHaveText('Cuenta')
  expect(await count('users')).toBe(1)
})

test('5: shows that it is deleting while the answer is late, and sends it once', async ({ page }) => {
  await enterAsOwner(page, '/cuenta')
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  let sent = 0
  await page.route('**/api/me', async (route) => {
    if (route.request().method() !== 'DELETE') return route.continue()
    sent++
    await held
    await route.continue()
  })
  const dialog = await openDeleteDialog(page)
  await dialog.getByRole('checkbox').check()
  await dialog.getByRole('button', { name: 'Borrar mis datos' }).click()

  await expect(page.getByRole('status').filter({ hasText: 'Borrando tus datos' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Borrar mis datos' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  release()

  await expect(page.getByText('Datos borrados')).toBeVisible()
  expect(sent).toBe(1)
})

for (const action of ['reload', 'navigate', 'delete'] as const) {
  test(`6: an access that expired while open leads to the access screen on ${action}`, async ({ page }) => {
    await enterAsOwner(page, '/cuenta')
    await expect(title(page)).toHaveText('Cuenta')
    await sql("update web_sessions set expires_at = now() - interval '1 second'")

    if (action === 'reload') await page.reload()
    if (action === 'navigate') await goTo(page, 'Sesiones')
    if (action === 'delete') {
      const dialog = await openDeleteDialog(page)
      await dialog.getByRole('checkbox').check()
      await dialog.getByRole('button', { name: 'Borrar mis datos' }).click()
    }

    await expect(page.getByText('Tu acceso ha caducado')).toBeVisible()
    await expect(title(page)).toHaveText(accessTitle)
  })
}

test('8: retrying after a passing failure keeps the session, without going to Spotify', async ({ page }) => {
  await enterAsOwner(page, '/cuenta')
  await page.route('**/api/me', (route) => route.abort(), { times: 2 })
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('No se puede entrar ahora')
  let logins = 0
  page.on('request', (request) => request.url().endsWith('/api/auth/login') && logins++)

  await button(page, 'Intentar otra vez').click()

  await expect(title(page)).toHaveText('Mis sesiones')
  expect(logins).toBe(0)
})

test('7: the 11th attempt is explained on screen', async ({ page }) => {
  await page.goto('/')
  await expect(button(page, 'Entrar con Spotify')).toBeVisible()
  for (let attempt = 0; attempt < 10; attempt++) {
    await page.request.post('/api/auth/login', { headers: { origin: 'http://127.0.0.1:4173' } })
  }
  // The browser and the API client share the address, so this is the 11th.
  await button(page, 'Entrar con Spotify').click()

  await expect(page.getByRole('alert')).toContainText('Demasiados intentos')
  await page.getByRole('button', { name: 'English' }).click()
  await expect(page.getByRole('alert')).toContainText('Too many attempts')
})

test('7: the button works again once the server says the wait is over', async ({ page }) => {
  await page.clock.install()
  await page.route('**/api/auth/login', (route) =>
    route.fulfill({ status: 429, headers: { 'retry-after': '30' }, json: { error: 'too_many_attempts' } }),
  )
  await page.goto('/')
  await button(page, 'Entrar con Spotify').click()
  // The notice, not the disabled button: that one is also disabled while waiting.
  await expect(page.getByRole('alert')).toContainText('Demasiados intentos')
  await expect(button(page, 'Entrar con Spotify')).toHaveAttribute('aria-disabled', 'true')

  await page.clock.fastForward(31_000)

  await expect(button(page, 'Entrar con Spotify')).toHaveAttribute('aria-disabled', 'false')
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('8: the button stays usable when the retry is sent back to the access screen', async ({ page }) => {
  // Down, back for the retry, and down again when the guard checks.
  const answers = [503, 200, 503]
  await page.route('**/api/me', (route) =>
    route.fulfill({ status: answers.shift() ?? 503, json: { role: 'owner' } }),
  )
  await page.goto('/entrar')

  await button(page, 'Intentar otra vez').click()

  await expect.poll(() => answers.length).toBe(0)
  await expect(button(page, 'Intentar otra vez')).toHaveAttribute('aria-disabled', 'false')
})

test('8: without Spotify settings the access screen says it is not available', async ({ page }) => {
  await page.goto(`${WEB_WITHOUT_SPOTIFY}/`)

  await expect(page.getByRole('alert')).toContainText(/no se puede entrar|no disponible/i)
  await expect(title(page)).toHaveText(accessTitle)
  await page.getByRole('button', { name: 'English' }).click()
  await expect(page.getByRole('alert')).toContainText(/not possible|unavailable|not available/i)
  await page.goto(`${WEB_WITHOUT_SPOTIFY}/cuenta`)
  await expect(title(page)).not.toHaveText(/Cuenta|Account/)
})

test('9: the whole journey works with the keyboard', async ({ page }) => {
  await page.goto('/')
  await tabTo(page, 'Entrar con Spotify')
  await page.keyboard.press('Enter')
  await expect(title(page)).toHaveText('Mis sesiones')

  await sectionsByKeyboard(page)
  await tabTo(page, 'Cuenta', 'link')
  await page.keyboard.press('Enter')
  await expect(title(page)).toHaveText('Cuenta')

  const opener = await tabTo(page, 'Desconectar y borrar mis datos')
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.locator(':focus')).toHaveCount(1)
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab')
    // The page behind a modal dialog never gets the focus (the browser chrome may).
    expect(await page.evaluate(() => !document.activeElement?.closest('main > *:not(dialog) button, header a'))).toBe(true)
  }
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(opener).toBeFocused()

  await page.keyboard.press('Enter')
  await dialog.getByRole('checkbox').focus()
  await page.keyboard.press('Space')
  await tabTo(page, 'Borrar mis datos')
  await page.keyboard.press('Enter')
  await expect(page.getByText('Datos borrados')).toBeVisible()
})

test('9: signs out with the keyboard', async ({ page }) => {
  await enterAsOwner(page, '/cuenta')
  await tabTo(page, 'Salir en este dispositivo')
  await page.keyboard.press('Space')
  await expect(title(page)).toHaveText(accessTitle)
})

test('9: changes the language of the account screen with the keyboard and keeps it', async ({ page }) => {
  await enterAsOwner(page, '/cuenta')
  const spanish = page.getByRole('radio', { name: 'Español' })
  await spanish.focus()
  await page.keyboard.press('ArrowRight')

  await expect(title(page)).toHaveText('Account')
  await expect(page.getByRole('radio', { name: 'English' })).toBeChecked()
  await expect(page.getByRole('radio', { name: 'English' })).toBeFocused()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await page.reload()
  await expect(title(page)).toHaveText('Account')

  await button(page, 'Disconnect and delete my data').click()
  const dialog = page.getByRole('dialog', { name: 'Delete all your data?' })
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(dialog).toBeHidden()
  await goTo(page, 'Sets')
  await expect(title(page)).toHaveText('My sets')
  await expect(page.getByRole('heading', { level: 2 })).toHaveText('You have no sets yet')
})

test('9: fits a 320 px screen on every screen, in both languages', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  const fits = async () =>
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
  await page.goto('/')
  await expect(title(page)).toBeVisible()
  await fits()
  await enterAsOwner(page)
  await expect(title(page)).toHaveText('Mis sesiones')
  await fits()
  await page.goto('/cuenta')
  await openDeleteDialog(page)
  await fits()
  await page.keyboard.press('Escape')
  await page.getByRole('radio', { name: 'English' }).check()
  await fits()
})

import type { Browser, Locator, Page } from '@playwright/test'
import { WEB } from './env'
import { count, expect, goTo, menuButton, openSections, signIn, spotifyMode, sql, test } from './helpers'
import { enter, invite, ownerApi } from './invitations'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const title = (page: Page) => page.getByRole('heading', { level: 1 })
const entry = (page: Page, label: string) =>
  page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: label, exact: true }) })

async function ownerAt(page: Page, path = '/invitaciones') {
  await spotifyMode()
  await signIn(page.request)
  await page.goto(path)
}

async function createByForm(page: Page, label: string) {
  await page.getByLabel('Apodo').fill(label)
  await button(page, 'Crear enlace').click()
  return page.getByLabel('Enlace de invitación')
}

async function visitor(browser: Browser, user = 'friend-id') {
  const context = await browser.newContext({ baseURL: WEB, locale: 'es-ES' })
  await spotifyMode({ user })
  return context.newPage()
}

async function newLink(label = 'Lucía') {
  return invite(await ownerApi(), label)
}

async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
  const clipped = await page.locator('main h1, main h2, main h3, main p, main button, main span, dialog[open] h2').evaluateAll(
    (elements) => elements.filter((e) => e.clientWidth > 1 && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent),
  )
  expect(clipped).toEqual([])
}

async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible()
  for (let i = 0; i < 30; i++) {
    if (await target.evaluate((element) => element === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error(`${target} cannot be reached with Tab`)
}

test('1: the link is shown once, and not after leaving or reloading', async ({ page }) => {
  await ownerAt(page, '/')
  await goTo(page, 'Invitaciones')
  await expect(page.getByText('Aún no has invitado a nadie')).toBeVisible()
  await button(page, 'Crear enlace').click()
  await expect(page.getByText('Escribe un apodo.')).toBeVisible()
  expect(await count('invitations')).toBe(0)

  const field = await createByForm(page, 'Lucía')

  await expect(field).toHaveValue(/\/invitacion#[\w-]+$/)
  const link = await field.inputValue()
  await expect(entry(page, 'Lucía')).toContainText('Pendiente')
  await expect(page.getByText('1 de 5 plazas ocupadas')).toBeVisible()

  await goTo(page, 'Sesiones')
  await goTo(page, 'Invitaciones')
  await expect(entry(page, 'Lucía')).toBeVisible()
  await expect(field).toHaveCount(0)
  await page.reload()
  await expect(entry(page, 'Lucía')).toBeVisible()
  await expect(field).toHaveCount(0)
  expect(await page.content()).not.toContain(new URL(link).hash.slice(1))
})

test('1: creating fails without losing the label, can be resent and is sent once', async ({ page }) => {
  await ownerAt(page)
  // Counts only the sends: the list of the screen may or may not have been asked for already.
  let sends = 0
  await page.route('**/api/invitations', (route) =>
    route.request().method() === 'POST' && ++sends === 1 ? route.abort() : route.continue())
  const field = await createByForm(page, 'Lucía')
  await expect(page.getByRole('alert')).toContainText('No se ha podido completar')
  await expect(page.getByLabel('Apodo')).toHaveValue('Lucía')

  await button(page, 'Crear enlace').dblclick()

  await expect(field).toBeVisible()
  await expect(entry(page, 'Lucía')).toHaveCount(1)
  expect(await count('invitations')).toBe(1)
  expect(sends).toBe(2)
})

test('1: a list that fails to load can be loaded again', async ({ page }) => {
  await ownerAt(page, '/')
  await page.route('**/api/invitations', (route) => route.abort(), { times: 1 })
  await goTo(page, 'Invitaciones')
  await expect(page.getByRole('alert')).toContainText('No se han podido cargar las invitaciones')
  await button(page, 'Volver a cargar').click()
  await expect(page.getByText('Aún no has invitado a nadie')).toBeVisible()
})

test('2, 7, 11: opening the link and accepting it lets the person in, and the code is requested nowhere in a URL', async ({ page, browser }) => {
  const { link, code } = await newLink()
  const friend = await visitor(browser)
  const sent: string[] = []
  friend.context().on('request', (request) => sent.push(request.url() + (request.headers().referer ?? '')))

  await friend.goto(link)
  await expect(title(friend)).toHaveText('Te han invitado a setcraft')
  await expect(friend.getByText('Invitación válida')).toBeVisible()
  await expect(friend).not.toHaveURL(new RegExp(code))
  // The pending link survives a reload.
  await friend.reload()
  await expect(friend.getByText('Invitación válida')).toBeVisible()
  await button(friend, 'Entrar con Spotify').click()

  await expect(title(friend)).toHaveText('Mis sesiones')
  expect(sent.join()).not.toContain(code)
  await ownerAt(page)
  await expect(entry(page, 'Lucía')).toContainText('Usada')
  await expect(entry(page, 'Lucía')).toContainText('Entró el')
  await friend.context().close()
})

test('2: a second link opened on the access screen replaces the first', async ({ browser }) => {
  const owner = await ownerApi()
  const first = await invite(owner, 'Una')
  const second = await invite(owner, 'Dos')
  const friend = await visitor(browser)
  await friend.goto(first.link)
  await expect(friend.getByText('Invitación válida')).toBeVisible()
  await sql("update invitations set revoked_at = now() where label = 'Una'")

  await friend.goto(second.link)
  await expect(friend.getByText('Invitación válida')).toBeVisible()
  await button(friend, 'Entrar con Spotify').click()

  await expect(title(friend)).toHaveText('Mis sesiones')
  expect((await sql('select label from invitations where used_at is not null'))[0]!.label).toBe('Dos')
  await friend.context().close()
})

const messages = {
  usada: ['Esta invitación ya se usó', 'This invitation was already used'],
  caducada: ['Esta invitación ha caducado', ''],
  anulada: ['Esta invitación se anuló', ''],
  invalido: ['Este enlace no es válido', ''],
} as const
const spoil = {
  usada: 'update invitations set used_at = now()',
  caducada: "update invitations set expires_at = now() - interval '1 second'",
  anulada: 'update invitations set revoked_at = now()',
  invalido: 'delete from invitations',
}

for (const [state, [message]] of Object.entries(messages)) {
  const change = spoil[state as keyof typeof spoil]
  for (const when of ['before it is opened', 'while the screen is open']) {
    test(`4: a link that is ${state} ${when} says so and lets nobody in`, async ({ browser }) => {
      const { link } = await newLink()
      const friend = await visitor(browser)
      if (when === 'before it is opened') await sql(change)
      await friend.goto(link)
      if (when !== 'before it is opened') {
        await expect(friend.getByText('Invitación válida')).toBeVisible()
        await sql(change)
        await button(friend, 'Entrar con Spotify').click()
      }

      await expect(friend.getByText(message, { exact: true })).toBeVisible()
      await expect(friend.getByText('Invitación válida')).toHaveCount(0)
      expect(Number((await sql("select count(*) as n from users where role = 'member'"))[0]!.n)).toBe(0)
      await friend.context().close()
    })
  }
}

test('4: a link without code or with a broken one is told as invalid', async ({ page }) => {
  for (const path of ['/invitacion', '/invitacion#', '/invitacion#%20bad%20', '/invitacion#unknowncode', `/invitacion#${'x'.repeat(200)}`]) {
    await page.goto('about:blank')
    await page.goto(path)
    await expect(page.getByText('Este enlace no es válido'), path).toBeVisible()
  }
})

for (const [state, mode, message] of [
  ['a Spotify failure', { profileStatus: 500 }, 'No se puede entrar ahora'],
  ['an account not registered', { profileStatus: 403 }, 'Spotify todavía no admite tu cuenta'],
  ['a denied permission', { deny: true }, 'No diste permiso en Spotify'],
] as const) {
  test(`8: after ${state} the same tab can retry and gets in`, async ({ browser }) => {
    const { link } = await newLink()
    const friend = await visitor(browser)
    await friend.goto(link)
    await expect(friend.getByText('Invitación válida')).toBeVisible()
    await spotifyMode({ user: 'friend-id', ...mode })
    await button(friend, 'Entrar con Spotify').click()
    await expect(friend.getByText(message)).toBeVisible()
    expect(await count('users')).toBe(1)

    await spotifyMode({ user: 'friend-id' })
    await friend.getByRole('button', { name: /^(Entrar con Spotify|Intentar otra vez|Entrar con otra cuenta)$/ }).click()

    await expect(title(friend)).toHaveText('Mis sesiones')
    expect(await count('users')).toBe(2)
    await friend.context().close()
  })
}

test('8: a check of the link that fails leaves it usable', async ({ browser }) => {
  const { link } = await newLink()
  const friend = await visitor(browser)
  await friend.route('**/api/auth/invitation', (route) => route.abort(), { times: 1 })
  await friend.goto(link)
  await expect(friend.getByRole('alert')).toContainText('No se puede entrar ahora')
  await friend.getByRole('button', { name: /^(Entrar con Spotify|Intentar otra vez)$/ }).click()
  // Either straight to Spotify with the link, or checked again first.
  const accept = button(friend, 'Entrar con Spotify')
  await expect(accept.or(friend.getByRole('heading', { name: 'Mis sesiones' }))).toBeVisible()
  if (await accept.isVisible()) await accept.click()
  await expect(title(friend)).toHaveText('Mis sesiones')
  await friend.context().close()
})

test('9: an invited person sees no Invitaciones and cannot open the screen', async ({ page }) => {
  const { code } = await newLink()
  await spotifyMode({ user: 'friend-id' })
  await enter(page.request, code)
  await page.goto('/')
  await expect(title(page)).toHaveText('Mis sesiones')
  await openSections(page)
  await expect(page.getByRole('link', { name: 'Cuenta' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Invitaciones' })).toHaveCount(0)
  await page.goto('/invitaciones')
  await expect(title(page)).toHaveText('Mis sesiones')
})

test('10: deleting from Cuenta shows as Se fue with a free seat', async ({ page, browser }) => {
  const { link } = await newLink()
  const friend = await visitor(browser)
  await friend.goto(link)
  await button(friend, 'Entrar con Spotify').click()
  await expect(title(friend)).toHaveText('Mis sesiones')
  await ownerAt(page)
  await expect(page.getByText('1 de 5 plazas ocupadas')).toBeVisible()

  await goTo(friend, 'Cuenta')
  await button(friend, 'Desconectar y borrar mis datos').click()
  await expect(friend.getByRole('dialog')).toContainText('conserva el apodo')
  await friend.getByRole('checkbox').check()
  await button(friend, 'Borrar mis datos').click()
  await expect(friend.getByText('Datos borrados')).toBeVisible()
  // The owner comes back to the screen without reloading.
  await goTo(page, 'Sesiones')
  await goTo(page, 'Invitaciones')

  await expect(entry(page, 'Lucía')).toContainText('Se fue')
  await expect(entry(page, 'Lucía')).toContainText('panel de Spotify')
  await expect(page.getByText('0 de 5 plazas ocupadas')).toBeVisible()
  await friend.context().close()
})

test('6, 12: full seats, revoking with the dialog and long labels, in Spanish and English on a 320 px screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await ownerAt(page)
  const long = 'W'.repeat(40)
  await createByForm(page, long)
  await expect(entry(page, long)).toBeVisible()
  for (const label of ['b', 'c', 'd', 'e']) {
    await createByForm(page, label)
    await expect(entry(page, label)).toBeVisible()
  }
  await expect(page.getByText('5 de 5 plazas ocupadas')).toBeVisible()
  await expect(page.getByText('No quedan plazas')).toBeVisible()
  await expect(page.getByLabel('Apodo')).toHaveCount(0)
  await fits(page)

  await entry(page, long).getByRole('button', { name: /Anular/ }).click()
  const dialog = page.getByRole('dialog', { name: `¿Anular la invitación de «${long}»?` })
  await expect(dialog).toBeVisible()
  await fits(page)
  await dialog.getByRole('button', { name: 'Anular invitación' }).click()

  await expect(entry(page, long)).toContainText('Anulada')
  await expect(page.getByText('4 de 5 plazas ocupadas')).toBeVisible()
  await expect(page.getByLabel('Apodo')).toBeVisible()
  await expect(page.locator(':focus')).not.toHaveCount(0)

  await goTo(page, 'Cuenta')
  await page.getByRole('radio', { name: 'English' }).check()
  await goTo(page, 'Invitations')
  await expect(title(page)).toHaveText('Invitations')
  await expect(page.getByText('4 of 5 seats taken')).toBeVisible()
  await expect(entry(page, long)).toContainText('Revoked')
  await expect(entry(page, 'b')).toContainText('Pending')
  await fits(page)
  expect(await page.locator('main').innerText()).not.toMatch(/Anula|Caduca|plazas|Quitar|invitaci/i)
})

test('6: an expiry while the screen is open is shown on the next visit and removing it clears the list', async ({ page }) => {
  await ownerAt(page)
  await createByForm(page, 'Primo')
  await expect(page.getByText('1 de 5 plazas ocupadas')).toBeVisible()
  await sql("update invitations set expires_at = now() - interval '1 second'")
  await page.reload()
  await expect(entry(page, 'Primo')).toContainText('Caducada')
  await expect(page.getByText('0 de 5 plazas ocupadas')).toBeVisible()
  await entry(page, 'Primo').getByRole('button', { name: /Quitar de la lista/ }).click()
  await expect(entry(page, 'Primo')).toHaveCount(0)
  await expect(page.getByText('Aún no has invitado a nadie')).toBeVisible()
  await expect(page.locator(':focus')).not.toHaveCount(0)
})

test('12: the whole journey works with the keyboard, owner and invited', async ({ page, browser }) => {
  await page.goto('/')
  await tabTo(page, button(page, 'Entrar con Spotify'))
  await page.keyboard.press('Enter')
  await expect(title(page)).toHaveText('Mis sesiones')
  await expect(page.getByRole('banner').getByRole('navigation').or(menuButton(page))).toBeVisible()
  if (await menuButton(page).isVisible()) {
    await tabTo(page, menuButton(page))
    await page.keyboard.press('Enter')
  }
  await tabTo(page, page.getByRole('link', { name: 'Invitaciones' }))
  await page.keyboard.press('Enter')
  await tabTo(page, page.getByLabel('Apodo'))
  await page.keyboard.type('Uno')
  await page.keyboard.press('Enter')
  const field = page.getByLabel('Enlace de invitación')
  await expect(field).toBeVisible()
  const link = await field.inputValue()
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await tabTo(page, button(page, 'Copiar enlace'))
  await page.keyboard.press('Enter')
  await expect(page.getByText('Enlace copiado')).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link)

  const opener = entry(page, 'Uno').getByRole('button', { name: /Anular/ })
  await tabTo(page, opener)
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog')
  await expect(dialog.locator(':focus')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(opener).toBeFocused()

  const friend = await visitor(browser)
  await friend.goto(link)
  await expect(friend.getByText('Invitación válida')).toBeVisible()
  await tabTo(friend, button(friend, 'Entrar con Spotify'))
  await friend.keyboard.press('Enter')
  await expect(title(friend)).toHaveText('Mis sesiones')
  await friend.context().close()

  await page.reload()
  await createByForm(page, 'Dos')
  await tabTo(page, entry(page, 'Dos').getByRole('button', { name: /Anular/ }))
  await page.keyboard.press('Enter')
  await tabTo(page, dialog.getByRole('button', { name: 'Anular invitación' }))
  await page.keyboard.press('Enter')
  await expect(entry(page, 'Dos')).toContainText('Anulada')
  await expect(page.locator(':focus')).not.toHaveCount(0)
  await tabTo(page, entry(page, 'Dos').getByRole('button', { name: /Quitar de la lista/ }))
  await page.keyboard.press('Enter')
  await expect(entry(page, 'Dos')).toHaveCount(0)
})

test('12: the link states are translated and fit a 320 px screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  const { link } = await newLink()
  await page.goto(link)
  await page.getByRole('button', { name: 'English' }).click()
  await expect(title(page)).toHaveText('You have been invited to setcraft')
  await fits(page)
  for (const change of [spoil.anulada, spoil.invalido]) {
    await sql(change)
    await page.goto('about:blank')
    await page.goto(link)
    const main = page.getByRole('main')
    await expect(main.getByRole('alert').or(main.getByRole('status'))).toContainText(/invitation|link/i)
    await expect(page.locator('main')).not.toContainText(/invitación|enlace/i)
    await fits(page)
  }
})

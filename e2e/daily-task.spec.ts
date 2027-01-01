// The daily task as people see it: the account it deletes, the one it only marks, the privacy page.
import type { Page } from '@playwright/test'
import { accounts, marked, markedAgo, people, runDaily } from './daily-task'
import { expect, goTo, setAction, spotifyMode, sql, test } from './helpers'
import { createSet } from './set-edit'

test.afterEach(() => spotifyMode())

const title = (page: Page) => page.getByRole('heading', { level: 1 })
const enterButton = (page: Page) => page.getByRole('button', { name: 'Entrar con Spotify', exact: true })

/** Signs the fictitious invited person in on the browser, with a set of their own. */
async function asAna(page: Page) {
  const { members } = await people('ana-id')
  const ana = members['ana-id']!
  const id = await createSet(ana, { name: 'Sesión de Ana' })
  await page.context().addCookies((await ana.storageState()).cookies)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  return { id, errors }
}

async function deleteAna() {
  await markedAgo('ana-id', '3 days')
  await spotifyMode({ removed: ['ana-id'] })
  expect(await runDaily()).toMatchObject({ deleted: 1 })
  expect(await accounts()).toEqual(['owner-id'])
}

/** Signed out: the access screen, usable with the keyboard, with nothing of theirs left over it. */
async function expectSignedOut(page: Page, errors: string[]) {
  await expect(enterButton(page)).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByText('Sesión de Ana')).toHaveCount(0)
  await expect(page.getByRole('banner').getByRole('link', { name: /^(Mis sesiones|Cuenta)/ })).toHaveCount(0)
  let reached = false
  for (let i = 0; i < 15 && !reached; i++) {
    await page.keyboard.press('Tab')
    reached = await enterButton(page).evaluate((el) => el === document.activeElement)
  }
  expect(reached, 'the sign-in button is reached with Tab').toBe(true)
  expect(errors).toEqual([])
}

test('a deleted person who moves to another section is signed out', async ({ page }) => {
  const { errors } = await asAna(page)
  await page.goto('/')
  await expect(page.getByText('Sesión de Ana')).toBeVisible()
  await deleteAna()

  await goTo(page, 'Cuenta')

  await expectSignedOut(page, errors)
  await page.reload()
  await expect(enterButton(page)).toBeVisible()
})

test('a deleted person who acts on an open set is signed out', async ({ page }) => {
  const { id, errors } = await asAna(page)
  await page.goto(`/sesiones/${id}`)
  await expect(title(page)).toHaveText('Sesión de Ana')
  await deleteAna()

  await setAction(page, 'Borrar sesión')
  await page.getByRole('dialog').getByRole('button', { name: 'Borrar sesión', exact: true }).click()

  await expectSignedOut(page, errors)
})

test('a deleted person who reloads is signed out, and signing in again needs an invitation', async ({ page }) => {
  const { id, errors } = await asAna(page)
  await page.goto(`/sesiones/${id}`)
  await expect(title(page)).toHaveText('Sesión de Ana')
  await deleteAna()

  await page.reload()
  await expectSignedOut(page, errors)

  await spotifyMode({ user: 'ana-id' })
  await sql('delete from usage_counters')
  await enterButton(page).click()
  await expect(page.getByText('Necesitas una invitación')).toBeVisible()
  expect(await accounts()).toEqual(['owner-id'])
})

test('a marked person keeps using the app, and signing in again clears the mark', async ({ page }) => {
  const { id, errors } = await asAna(page)
  await page.goto('/')
  await expect(page.getByText('Sesión de Ana')).toBeVisible()
  await spotifyMode({ removed: ['ana-id'] })
  expect(await runDaily()).toMatchObject({ marked: 1, deleted: 0 })

  await page.goto(`/sesiones/${id}`)
  await expect(title(page)).toHaveText('Sesión de Ana')
  await setAction(page, 'Cambiar nombre')
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox').fill('Sigue siendo mía')
  await dialog.getByRole('textbox').press('Enter')
  await expect(title(page)).toHaveText('Sigue siendo mía')
  await page.goto('/crear')
  await page.getByRole('button', { name: 'Crear sesión', exact: true }).click()
  await expect(page).toHaveURL(/\/sesiones\/[0-9a-f-]{36}$/)
  await goTo(page, 'Cuenta')
  await expect(title(page)).toHaveText('Cuenta')
  expect(await marked()).toEqual(['ana-id'])
  expect(errors).toEqual([])

  await page.getByRole('button', { name: 'Salir en este dispositivo', exact: true }).click()
  await spotifyMode({ user: 'ana-id' })
  await sql('delete from usage_counters')
  await enterButton(page).click()
  await expect(title(page)).toHaveText('Mis sesiones')
  expect(await marked()).toEqual([])
})

for (const [language, words] of [
  ['es', { title: 'Política de privacidad', automatic: /se borran solos en un plazo de 5 días/, daily: /con una tarea diaria/, renewal: /una vez al día renueva tu permiso/ }],
  ['en', { title: 'Privacy policy', automatic: /deleted automatically within 5 days/, daily: /by a daily task/, renewal: /once a day it renews your permission/ }],
] as const) {
  test(`8: the privacy page states the automatic deletion and the daily cleanup (${language})`, async ({ page }) => {
    await page.goto('/privacidad')
    if (language === 'en') await page.getByRole('button', { name: 'English', exact: true }).click()
    await expect(title(page)).toHaveText(words.title)
    for (const width of [375, 1280]) {
      await page.setViewportSize({ width, height: 800 })
      for (const said of [words.automatic, words.daily, words.renewal]) await expect(page.getByRole('main').getByText(said)).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
    }
  })
}

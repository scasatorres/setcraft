import { createRequire } from 'node:module'
import { expect, test as base, type APIRequestContext, type Locator, type Page } from '@playwright/test'
import { SPOTIFY, testDatabaseUrl, WEB } from './env'

interface Client {
  connect(): Promise<void>
  query(text: string): Promise<{ rows: Record<string, unknown>[] }>
  end(): Promise<void>
}
const pg = createRequire(new URL('../apps/api/package.json', import.meta.url))('pg') as {
  Client: new (options: { connectionString: string }) => Client
}

export async function sql(text: string) {
  const client = new pg.Client({ connectionString: testDatabaseUrl() })
  await client.connect()
  try {
    return (await client.query(text)).rows
  } finally {
    await client.end()
  }
}

export const count = async (table: string) => Number((await sql(`select count(*) as n from ${table}`))[0]!.n)

export async function spotifyMode(mode: {
  user?: string
  deny?: boolean
  profileStatus?: number
  expiresIn?: number
  revoked?: boolean
  refreshStatus?: number
  searchStatus?: number
  scope?: string
  createStatus?: number
  itemsStatus?: number
  addStatus?: number
  limited?: { times: number; retryAfter?: number; quota?: boolean }
  removed?: string[]
  failing?: Record<string, number>
  hanging?: string[]
  slow?: number
  rotate?: boolean
} = {}) {
  const response = await fetch(`${SPOTIFY}/_mode`, { method: 'POST', body: JSON.stringify(mode) })
  expect(response.ok).toBe(true)
}

/**
 * «Crear» shows one control at a time, opened by its token in the sentence or by its phase: beside
 * them from 64rem, and narrower in a sheet, which is closed before opening another.
 */
export async function openControl(page: Page, id: string) {
  if ((page.viewportSize()?.width ?? 0) < 1024) {
    if (await page.locator(`dialog[open] [data-editor="${id}"]`).isVisible()) return
    await closeControl(page)
  }
  await page.locator(`[data-token="${id}"], [data-tape="${id}"]`).click()
}

/** Closes the sheet of a narrow screen, if there is one: it covers the rest of «Crear». */
export async function closeControl(page: Page) {
  const close = page.locator('dialog[open] [data-sheet-close]')
  if (await close.count()) await close.click()
}

/** Leaves out the notification on its way out, which stays drawn while it leaves. */
export const live = (page: Page, locator: Locator) => locator.and(page.locator(':not([inert], [inert] *)'))

/** Takes away the notification, which sits over the header of narrow screens. */
export async function dismissNotification(page: Page) {
  const notification = page.locator('[data-toast]')
  if (await notification.and(page.locator(':not([inert])')).count()) await page.keyboard.press('Escape')
  // Gone, not just leaving: it fades even with reduced motion.
  await expect(notification).toHaveCount(0)
}

/** The three dots of the name row of a set. */
export const setDots = (page: Page) => page.getByRole('button', { name: /^(Más acciones de la sesión|More set actions)$/ })

export async function openSetMenu(page: Page) {
  await setDots(page).click()
}

/**
 * An action of the set, wherever it is: the main one of Spotify in the name row from 64rem, the
 * rest behind the three dots.
 */
export async function setAction(page: Page, name: string) {
  await expect(setDots(page)).toBeVisible()
  const primary = page.locator('[data-primary]').filter({ hasText: name })
  if (await primary.count()) return primary.click()
  await openSetMenu(page)
  await page.getByRole('dialog').getByRole('button', { name, exact: true }).click()
}

/** The button of the menu, which only narrow screens show. */
export const menuButton = (page: Page) => page.getByRole('banner').getByRole('button', { name: /^Men[uú]/ })

/** Below 48rem the sections are behind the menu: opens it there, and says whether it did. */
export async function openSections(page: Page) {
  await expect(page.getByRole('banner').getByRole('navigation').or(menuButton(page))).toBeVisible()
  if (!(await menuButton(page).isVisible())) return false
  await dismissNotification(page)
  await menuButton(page).click()
  return true
}

/** The link of a section, by the start of its name: Invitaciones also says how many wait. */
export const section = (page: Page, name: string) =>
  page.getByRole('navigation').getByRole('link', { name: new RegExp(`^${name}`) })

export async function goTo(page: Page, name: string) {
  await openSections(page)
  const link = section(page, name)
  const to = await link.getAttribute('href')
  const from = new URL(page.url()).pathname
  await link.click()
  // The screen arrives after asking who is there, and closes a menu opened meanwhile: wait for it.
  // By leaving, not by arriving: an access that ended lands elsewhere.
  if (to !== from) await page.waitForURL((url) => url.pathname !== from)
}

export const origin = { origin: WEB }

/** Starts a login and returns the callback address Spotify would send the browser to. */
export async function startLogin(request: APIRequestContext) {
  const response = await request.post(`${WEB}/api/auth/login`, { headers: origin })
  expect(response.status()).toBe(200)
  const authorize = await request.get((await response.json()).url, { maxRedirects: 0 })
  return { response, callback: new URL(authorize.headers().location!) }
}

/** Signs the fictitious owner in, leaving the session cookie in the context of `request`. */
export async function signIn(request: APIRequestContext) {
  const { callback } = await startLogin(request)
  const response = await request.get(callback.href, { maxRedirects: 0 })
  expect(response.status()).toBe(303)
  return response
}

export const test = base.extend<{ clean: void }>({
  clean: [
    // Playwright reads the fixtures a test needs from this pattern, also when it needs none.
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      await sql('delete from invitations; delete from users; delete from usage_counters; delete from cron_runs')
      // The catalog outlives its users and is cached for 30 days: no test may find another's.
      await sql('delete from tracks; delete from artists')
      await spotifyMode()
      await use()
    },
    { auto: true },
  ],
})
export { expect }

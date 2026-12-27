// The firewall in front of /api also answers 429, with a body that is not the API's. It only runs
// in production, so its answer is simulated here, on the creation of a set.
import type { Page } from '@playwright/test'
import { WEB } from './env'
import { closeControl, count, expect, live, openControl, origin, signIn, sql, test } from './helpers'

const SHOTS = process.env.SHOTS_DIR ?? 'e2e/.screens'

test.beforeEach(async () => {
  await sql('delete from sets')
})

const submit = (page: Page) => page.getByRole('button', { name: 'Crear sesión', exact: true })
const duration = (page: Page) => page.getByLabel('Duración (min)')
const bpm = (page: Page) => page.getByLabel('BPM central', { exact: true }).and(page.locator('input'))
const limitNotice = (page: Page) => page.getByText(/Has llegado al límite de hoy|Puedes crear 20 sesiones/)
const failedText = (page: Page) => live(page, page.getByText('Algo ha fallado. Tus ajustes siguen aquí.'))

async function openCreate(page: Page) {
  await signIn(page.request)
  await page.goto('/crear')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Crear sesión')
}

/** Answers the POSTs that create a set with a 429 while `on`; counts every one of them. */
async function firewall(page: Page, answer: { contentType: string; body: string }) {
  const state = { on: true, posts: 0 }
  await page.route('**/api/sets', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    state.posts++
    if (!state.on) return route.fallback()
    await route.fulfill({ status: 429, ...answer })
  })
  return state
}

async function fillForm(page: Page) {
  await openControl(page, 'profile')
  await page.getByLabel('Techno').check()
  await openControl(page, 'duration')
  await duration(page).fill('90')
  await openControl(page, 'bpm')
  await bpm(page).fill('131')
}

async function expectKept(page: Page) {
  await expect(page).toHaveURL(/\/crear$/)
  await expect(page.getByLabel('Techno')).toBeChecked()
  await expect(duration(page)).toHaveValue('90')
  await expect(bpm(page)).toHaveValue('131')
}

const ANSWERS = {
  'plain text': { contentType: 'text/plain', body: 'Too Many Requests' },
  HTML: { contentType: 'text/html', body: '<!doctype html><html><body><h1>429 Too Many Requests</h1></body></html>' },
  'an empty body': { contentType: 'text/plain', body: '' },
  'foreign JSON': { contentType: 'application/json', body: '{"error":{"code":"429","message":"Too Many Requests"}}' },
  'JSON null': { contentType: 'application/json', body: 'null' },
}

for (const [kind, answer] of Object.entries(ANSWERS)) {
  test(`a 429 with ${kind} keeps the form and lets the person retry until it works`, async ({ page }) => {
    const problems: string[] = []
    page.on('pageerror', (error) => problems.push(error.message))
    await openCreate(page)
    const wall = await firewall(page, answer)
    await fillForm(page)

    // Twice in a row: nothing may stay locked after the first failure.
    for (const attempt of [1, 2]) {
      await closeControl(page)
      await submit(page).click()
      await expect.poll(() => wall.posts).toBe(attempt)
      await expect(failedText(page)).toBeVisible()
      // The wait is over. The notifications, outside `main`, keep their live region.
      await expect(page.getByRole('main').getByRole('status')).toHaveCount(0)
      await expect(limitNotice(page)).toHaveCount(0)
      await expect(submit(page)).toHaveAttribute('aria-disabled', 'false')
      await expectKept(page)
    }
    expect(await count('sets')).toBe(0)

    wall.on = false
    await closeControl(page)
    await submit(page).click()
    await expect(page).toHaveURL(/\/sesiones\/[0-9a-f-]{36}$/)
    await expect(page.locator('main')).toContainText('Techno, 90 min, 131 BPM')
    expect(wall.posts).toBe(3)
    expect(await count('sets')).toBe(1)
    expect(problems).toEqual([])
  })
}

test('the failure after a 429 is told, the focus stays on the button and the retry works with the keyboard', async ({ page }) => {
  await openCreate(page)
  const wall = await firewall(page, ANSWERS['plain text'])
  await fillForm(page)
  await closeControl(page)
  await submit(page).focus()
  await page.keyboard.press('Enter')

  await expect(failedText(page)).toBeVisible()
  await expect(page.getByRole('alert')).toContainText('No se ha podido crear la sesión')
  await expect(submit(page)).toBeFocused()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
  if (test.info().project.name === 'desktop') {
    const size = page.viewportSize()!
    for (const width of [375, 1280]) {
      await page.setViewportSize({ width, height: 800 })
      await page.screenshot({ path: `${SHOTS}/crear-429-firewall-${width}.png`, fullPage: true, animations: 'disabled' })
    }
    await page.setViewportSize(size)
  }

  wall.on = false
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/sesiones\//)
  expect(wall.posts).toBe(2)
})

test('too_many_sets after a firewall 429 still shows the daily limit and blocks the button', async ({ page }) => {
  await openCreate(page)
  for (let i = 0; i < 20; i++) {
    const made = await page.request.post(`${WEB}/api/sets`, {
      headers: origin,
      data: { profile: 'house', duration: 20, bpm: 126, name: `Set ${i}` },
    })
    expect(made.status(), await made.text()).toBe(201)
  }
  const wall = await firewall(page, ANSWERS.HTML)
  await fillForm(page)
  await closeControl(page)
  await submit(page).click()
  await expect(failedText(page)).toBeVisible()
  await expect(limitNotice(page)).toHaveCount(0)

  wall.on = false
  await closeControl(page)
  await submit(page).click()
  await expect(live(page, page.getByText('Has llegado al límite de hoy'))).toBeVisible()
  await expect(live(page, page.getByText('Puedes crear 20 sesiones al día. Vuelve mañana.'))).toBeVisible()
  await expect(failedText(page)).toHaveCount(0)
  await expect(submit(page)).toHaveAttribute('aria-disabled', 'true')
  await expectKept(page)

  await closeControl(page)
  await submit(page).click({ force: true })
  // Enter from inside the field: a hidden one would not get it.
  await openControl(page, 'bpm')
  await expect(bpm(page)).toBeVisible()
  await bpm(page).press('Enter')
  await expect(live(page, page.getByText('Has llegado al límite de hoy'))).toBeVisible()
  expect(wall.posts).toBe(2)
  expect(await count('sets')).toBe(20)
})

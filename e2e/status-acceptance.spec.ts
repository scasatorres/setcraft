import { expect, test, type Page, type Route } from '@playwright/test'

const up = { api: 'up', database: 'up' }
const databaseDown = { status: 503, json: { api: 'up', database: 'down' } }

const api = (page: Page) => page.getByTestId('status-api')
const database = (page: Page) => page.getByTestId('status-database')

test('recovers with the keyboard once the database is back, keeping the focus', async ({ page }) => {
  let down = true
  await page.route('**/api/health', (route) =>
    route.fulfill(down ? databaseDown : { json: up }),
  )
  await page.goto('/estado')
  await expect(database(page)).toContainText('Caída')

  down = false
  const retry = page.getByRole('button', { name: 'Comprobar de nuevo' })
  await retry.focus()
  await page.keyboard.press('Enter')

  await expect(database(page)).toContainText('Operativa')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.locator(':focus')).toHaveRole('button')
})

test('shows the failure when checking again after the API goes down', async ({ page }) => {
  let down = false
  await page.route('**/api/health', (route) => (down ? route.abort() : route.fulfill({ json: up })))
  await page.goto('/estado')
  await expect(api(page)).toContainText('Operativa')

  down = true
  await page.getByRole('button', { name: 'Comprobar de nuevo' }).click()

  await expect(api(page)).toContainText('Caída')
  await expect(database(page)).toContainText('Sin datos')
  await expect(page.getByRole('alert')).toBeVisible()
})

test('says it is checking while the answer is late, in the chosen language', async ({ page }) => {
  const pending: Route[] = []
  await page.route('**/api/health', (route) => {
    pending.push(route)
  })
  await page.goto('/estado')
  await expect(api(page)).toContainText('Comprobando')
  await expect(page.getByRole('alert')).toHaveCount(0)

  await page.getByRole('button', { name: 'English' }).click()
  await expect(api(page)).toContainText('Checking')

  await expect.poll(() => pending.length).toBe(1)
  await pending[0]!.fulfill({ json: up })
  await expect(api(page)).toContainText('Up')
})

test('shows an error when the API never answers', async ({ page }) => {
  test.setTimeout(45_000)
  await page.route('**/api/health', () => {})
  await page.goto('/estado')

  await expect(page.getByRole('alert')).toBeVisible({ timeout: 30_000 })
  await expect(api(page)).toContainText('Caída')
})

test('translates an error state that is already on screen', async ({ page }) => {
  await page.route('**/api/health', (route) => route.fulfill(databaseDown))
  await page.goto('/estado')
  await expect(page.getByRole('alert')).toContainText('Algo no responde')

  const english = page.getByRole('button', { name: 'English' })
  await english.focus()
  await page.keyboard.press('Space')

  await expect(page.getByRole('alert')).toContainText('Something is not responding')
  await expect(database(page)).toContainText('Down')
  await expect(english).toBeFocused()
  await expect(english).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'Español' })).toHaveAttribute('aria-pressed', 'false')
})

test.describe('browser in another language', () => {
  test.use({ locale: 'en-GB' })

  test('keeps Spanish after reloading when the user chose it', async ({ page }) => {
    await page.goto('/estado')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('System status')

    await page.getByRole('button', { name: 'Español' }).click()
    await page.reload()

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Estado del sistema')
    await expect(page.locator('html')).toHaveAttribute('lang', 'es')
  })
})

test('works and switches language with storage blocked', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('blocked', 'SecurityError')
      },
    })
  })
  await page.goto('/estado')
  await expect(api(page)).toContainText('Operativa')

  await page.getByRole('button', { name: 'English' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('System status')
})

for (const scheme of ['light', 'dark'] as const) {
  test(`follows the ${scheme} scheme and fits a 320 px screen, also in the error state`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await page.setViewportSize({ width: 320, height: 640 })
    await page.route('**/api/health', (route) => route.fulfill(databaseDown))
    await page.goto('/estado')
    await expect(page.getByRole('alert')).toBeVisible()

    const { overflow, luminance } = await page.evaluate(() => {
      const canvas = document.createElement('canvas').getContext('2d')!
      const background = [document.documentElement, document.body]
        .map((element) => getComputedStyle(element).backgroundColor)
        .find((color) => color !== 'rgba(0, 0, 0, 0)')
      canvas.fillStyle = background ?? '#fff'
      canvas.fillRect(0, 0, 1, 1)
      const [r = 255, g = 255, b = 255] = canvas.getImageData(0, 0, 1, 1).data
      return {
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        luminance: (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255,
      }
    })
    expect(overflow).toBeLessThanOrEqual(0)
    if (scheme === 'dark') expect(luminance).toBeLessThan(0.2)
    else expect(luminance).toBeGreaterThan(0.8)
  })
}

import { expect, test } from '@playwright/test'

test('shows the API and the database as up, without CSP errors', async ({ page }) => {
  const errors: string[] = []
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
  await page.goto('/estado')

  await expect(page.getByTestId('status-api')).toContainText('Operativa')
  await expect(page.getByTestId('status-database')).toContainText('Operativa')
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('shows an error when the database is down', async ({ page }) => {
  await page.route('**/api/health', (route) =>
    route.fulfill({ status: 503, json: { api: 'up', database: 'down' } }),
  )
  await page.goto('/estado')

  await expect(page.getByTestId('status-api')).toContainText('Operativa')
  await expect(page.getByTestId('status-database')).toContainText('Caída')
  await expect(page.getByRole('alert')).toBeVisible()
})

test('shows an error when the API is down', async ({ page }) => {
  await page.route('**/api/health', (route) => route.abort())
  await page.goto('/estado')

  await expect(page.getByTestId('status-api')).toContainText('Caída')
  await expect(page.getByTestId('status-database')).toContainText('Sin datos')
  await expect(page.getByRole('alert')).toBeVisible()
})

test('switches language and keeps it after reloading', async ({ page }) => {
  await page.goto('/estado')
  await page.getByRole('button', { name: 'English' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('System status')

  await page.reload()

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('System status')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')

  await page.getByRole('button', { name: 'Español' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Estado del sistema')
})

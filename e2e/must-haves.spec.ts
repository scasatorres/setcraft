// Must-have tracks: searched in «Crear», added, removed and kept in the set that is made.
// The screenshots are compared with the approved mockup: the project sets the width, 375 or 1280 px.
import { closeControl, expect, openControl, signIn, sql, test } from './helpers'
import { openDetail, toPage } from './set-edit'

test('searching, adding and removing a must-have, and making a set with it', async ({ page }, info) => {
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 375, height: 667 })
  await sql('delete from sets')
  await signIn(page.request)
  await page.goto('/crear')
  const token = page.locator('[data-token="mustHaves"]')
  await expect(token).toHaveText('sin imprescindibles')
  await openControl(page, 'mustHaves')
  const panel = page.getByRole('group', { name: 'Imprescindibles' })
  const search = panel.getByRole('searchbox', { name: 'Buscar una canción en Spotify' })
  const removers = panel.getByRole('button', { name: /^Quitar la imprescindible / })

  await search.fill('faro')
  await expect(panel.getByText('2 resultados', { exact: true })).toBeVisible()
  await panel.getByRole('button', { name: 'Añadir faro 1', exact: true }).click()
  await expect(removers).toHaveCount(1)
  // The name kept is that of the catalog, not the one Spotify answered.
  await removers.click()
  await expect(removers).toHaveCount(0)
  await expect(search).toBeFocused()
  await panel.getByRole('button', { name: 'Añadir faro 2', exact: true }).click()
  await expect(removers).toHaveCount(1)
  await expect(removers).toHaveAccessibleName(/^Quitar la imprescindible Pedida /)
  const title = (await removers.getAttribute('aria-label'))!.replace('Quitar la imprescindible ', '')
  await page.screenshot({ path: `e2e/.screens/must-haves-chosen-${page.viewportSize()!.width}.png`, fullPage: true })
  await closeControl(page)
  await expect(token).toHaveText('1 imprescindible')

  await page.getByRole('button', { name: 'Crear sesión' }).click()
  await expect(page).toHaveURL(/\/sesiones\/[0-9a-f-]{36}$/)
  await toPage(page, 'fases')
  const detail = await openDetail(page, title)
  await expect(detail).toBeVisible()
  await expect(page.getByText('Imprescindible', { exact: true }).filter({ visible: true }).first()).toBeVisible()
  await page.screenshot({ path: `e2e/.screens/must-haves-detail-${page.viewportSize()!.width}.png`, fullPage: true })
  await expect.poll(async () => (await sql('select count(*) as n from set_tracks where must_have'))[0]!.n).toBe('1')
})

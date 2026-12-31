// A must-have added from inside a saved set: searched, placed, marked and taken back.
import { expect, setAction, signIn, sql, test } from './helpers'
import { inRows, openDetail, openSet, toPage } from './set-edit'

const mustHaves = async (id: string) =>
  (await sql(`select count(*) as n from set_tracks where set_id = '${id}' and must_have`))[0]!.n
const length = async (id: string) =>
  (await sql(`select count(*) as n from set_tracks where set_id = '${id}'`))[0]!.n

test('adding a must-have from inside a set, and undoing it', async ({ page }, info) => {
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 375, height: 667 })
  await sql('delete from sets')
  await signIn(page.request)
  const { id } = await openSet(page)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  const before = await length(id)

  await setAction(page, 'Añadir imprescindible')
  const dialog = page.getByRole('dialog', { name: 'Añadir imprescindible' })
  await dialog.getByRole('searchbox', { name: 'Buscar una canción en Spotify' }).fill('faro')
  await expect(dialog.getByRole('button', { name: 'Añadir faro 1', exact: true })).toBeVisible()
  await page.screenshot({ path: `e2e/.screens/must-haves-add-dialog-${page.viewportSize()!.width}.png` })
  await dialog.getByRole('button', { name: 'Añadir faro 1', exact: true }).click()

  await expect(dialog).toBeHidden()
  await expect(page.getByText(/imprescindible, (añadida a|ha rellenado)/)).toBeVisible()
  await expect.poll(() => mustHaves(id)).toBe('1')
  await page.screenshot({ path: `e2e/.screens/must-haves-added-${page.viewportSize()!.width}.png` })
  // Without a gap in the set, it gets one track longer.
  expect(Number(await length(id))).toBe(Number(before) + 1)

  // The name shown is that of the catalog, not the one Spotify answered.
  await toPage(page, 'fases')
  const title = `Pedida ${(await sql(`select left(track_id, 4) as t from set_tracks where set_id = '${id}' and must_have`))[0]!.t}`
  await openDetail(page, title)
  await expect(page.getByText('Imprescindible', { exact: true }).filter({ visible: true }).first()).toBeVisible()

  await page.getByRole('button', { name: 'Deshacer', exact: true }).click()
  await expect.poll(() => mustHaves(id)).toBe('0')
  expect(await length(id)).toBe(before)
  await expect(inRows(page, 'Imprescindible')).toHaveCount(0)
})

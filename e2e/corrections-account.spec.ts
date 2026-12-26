// The list of corrections in Account: what undoes one when no set shows its track any more.
import { expect, signIn, sql, test } from './helpers'
import { createSet, entries, flatten, read } from './set-edit'

test('a correction is undone from Account, also with its set deleted', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'One size is enough: the narrow one')
  await sql('delete from sets')
  await sql('delete from track_overrides')
  await signIn(page.request)
  const id = await createSet(page.request)
  await flatten(id)
  const set = await read(page.request, id)
  const [first] = entries(set)
  const origin = new URL(info.project.use.baseURL!).origin
  const corrected = await page.request.put(`/api/sets/${id}/entries/${first!.id}/correction`, {
    headers: { origin },
    data: { revision: set.revision, bpm: 150, camelot: '2B' },
  })
  expect(corrected.status()).toBe(200)
  await sql('delete from sets')

  await page.goto('/cuenta')
  const section = page.locator('section', { has: page.getByRole('heading', { name: 'Tus correcciones' }) })
  await expect(section.getByText('150 BPM, 2B')).toBeVisible()
  await section.getByRole('button', { name: `Volver al original: ${first!.title}` }).click()

  await expect(section.getByText('No has corregido nada.')).toBeVisible()
  await expect(section.getByRole('heading', { name: 'Tus correcciones' })).toBeFocused()
  await page.reload()
  await expect(section.getByText('No has corregido nada.')).toBeVisible()
})

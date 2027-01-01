// The expiry of the catalog on the screen of a set.
import { expire, reccoMode } from './catalog-expiry'
import { expect, test } from './helpers'
import { marks, openSet, titles, titlesOf } from './set-edit'

test.afterEach(() => reccoMode())

test('3: an old set opens with fresh names, in its order, and also without ReccoBeats', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const { set } = await openSet(page)
  await expect.poll(() => titles(page)).toEqual(titlesOf(set))
  const curve = await marks(page)

  await expire()
  await reccoMode({ down: true })
  await page.reload()
  await expect.poll(() => titles(page)).toEqual(titlesOf(set))

  await expire()
  await reccoMode({ renamed: true })
  await page.reload()
  await expect.poll(async () => (await titles(page)).filter((t) => t.startsWith('Nuevo ')).length).toBe(titlesOf(set).length)
  expect(await marks(page)).toEqual(curve)
  expect(errors).toEqual([])
})

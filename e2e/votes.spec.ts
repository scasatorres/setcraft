// Acceptance criteria of voting songs, in the browser on mobile and desktop.
import type { Locator, Page } from '@playwright/test'
import { WEB } from './env'
import { expect, live, origin, signIn, sql, test } from './helpers'
import { songs } from './set-bans'
import { createSet, openButton, openDetail, openPhaseOf, openSet, read, titlesOf } from './set-edit'

let problems: string[] = []
test.beforeEach(({ page }) => {
  problems = []
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (m) => /Content Security Policy/i.test(m.text()) && problems.push(m.text()))
})
test.afterEach(() => {
  expect(problems).toEqual([])
})

const NAMES = { es: ['Me gusta', 'No me gusta'], en: ['Like', 'Dislike'] } as const
const button = (scope: Locator, name: string) => scope.getByRole('button', { name, exact: true })
const pressed = async (detail: Locator, like: boolean, dislike: boolean, locale: 'es' | 'en' = 'es') => {
  await expect(button(detail, NAMES[locale][0])).toHaveAttribute('aria-pressed', String(like))
  await expect(button(detail, NAMES[locale][1])).toHaveAttribute('aria-pressed', String(dislike))
}
const text = (page: Page, value: string) => live(page, page.getByText(value, { exact: true }))
const row = (page: Page, title: string) => page.locator('li').filter({ has: openButton(page, title) }).last()
const votes = async (page: Page) =>
  ((await (await page.request.get(`${WEB}/api/votes`)).json()) as { votes: { trackId: string; value: number }[] }).votes
const closeSong = async (page: Page) => {
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-detail]')).toHaveCount(0)
}
/** The mark of a row: its text for readers, and drawn with a size. */
async function marked(page: Page, title: string, mark: string | null) {
  await openPhaseOf(page, title)
  const marks = row(page, title).getByText(/^(Te gusta|No te gusta)$/)
  if (mark === null) return expect(marks).toHaveCount(0)
  await expect(marks).toHaveText(mark)
  const drawn = row(page, title).locator('svg').filter({ visible: true })
  await expect(marks.locator('xpath=..').locator('svg')).toBeVisible()
  expect(await drawn.count()).toBeGreaterThan(0)
}
const shot = async (page: Page, name: string) => {
  const size = page.viewportSize()!
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: width === 375 ? 812 : 800 })
    await page.screenshot({ path: `e2e/.screens/${name}-${width}.png`, fullPage: true })
  }
  await page.setViewportSize(size)
}

test('4: voting from the song card, changing and removing it, leaves the open set as it was and shows in every set', async ({ page }) => {
  const { id, set } = await openSet(page)
  const t = titlesOf(set)
  const track = (await songs(id))[1]!.track!
  const other = await createSet(page.request, { name: 'Otra' })
  await sql(`update set_tracks set track_id = '${track}' where id = '${(await songs(other))[0]!.entry}'`)
  const otherTitle = t[1]!
  const detail = await openDetail(page, t[1]!)
  await pressed(detail, false, false)
  await expect(detail.getByRole('group', { name: 'Tu voto' })).toBeVisible()
  const writes: string[] = []
  page.on('request', (r) => void (r.method() !== 'GET' && writes.push(`${r.method()} ${new URL(r.url()).pathname}`)))

  const [like, dislike] = [button(detail, 'Me gusta'), button(detail, 'No me gusta')]
  await like.focus()
  await page.keyboard.press('Enter')
  await pressed(detail, true, false)
  await expect(like).toBeFocused()
  await expect.poll(() => votes(page)).toMatchObject([{ trackId: track, value: 1 }])
  await dislike.focus()
  await page.keyboard.press('Space')
  await pressed(detail, false, true)
  await expect(dislike).toBeFocused()
  await expect.poll(() => votes(page)).toMatchObject([{ trackId: track, value: -1 }])
  await page.keyboard.press('Space')
  await pressed(detail, false, false)
  await expect.poll(() => votes(page)).toEqual([])
  await like.click()
  await pressed(detail, true, false)
  await expect.poll(() => votes(page)).toMatchObject([{ value: 1 }])
  expect(writes).toEqual([
    `PUT /api/votes/${track}`, `PUT /api/votes/${track}`, `DELETE /api/votes/${track}`, `PUT /api/votes/${track}`,
  ])
  expect((await read(page.request, id)).revision).toBe(set.revision)

  await closeSong(page)
  await marked(page, t[1]!, 'Te gusta')
  await marked(page, t[0]!, null)
  expect(titlesOf(await read(page.request, id))).toEqual(t)

  await page.goto(`/sesiones/${other}`)
  await pressed(await openDetail(page, otherTitle), true, false)
  await closeSong(page)
  await marked(page, otherTitle, 'Te gusta')

  await page.goto(`/sesiones/${id}`)
  const again = await openDetail(page, t[1]!)
  await pressed(again, true, false)
  await button(again, 'No me gusta').click()
  await expect.poll(() => votes(page)).toMatchObject([{ value: -1 }])
  await closeSong(page)
  await marked(page, t[1]!, 'No te gusta')
})

test('a vote that fails is said and not shown as cast; it works on the next try', async ({ page }) => {
  const { set } = await openSet(page)
  const t = titlesOf(set)
  let fail = true
  await page.route('**/api/votes/*', (route) => (fail ? route.fulfill({ status: 500, body: '' }) : route.fallback()))
  const detail = await openDetail(page, t[1]!)
  await button(detail, 'Me gusta').click()
  await expect(text(page, 'No se ha guardado el voto')).toBeVisible()
  await pressed(detail, false, false)
  await expect(button(detail, 'Me gusta')).toBeFocused()
  expect(await votes(page)).toEqual([])
  fail = false
  await page.keyboard.press('Enter')
  await pressed(detail, true, false)
  await expect.poll(() => votes(page)).toHaveLength(1)
})

test('while a vote is being saved it is sent once, and another song opened meanwhile is not marked', async ({ page }) => {
  const { set } = await openSet(page)
  const t = titlesOf(set)
  let release!: () => void
  const held = new Promise<void>((done) => (release = done))
  let sent = 0
  await page.route('**/api/votes/*', async (route) => {
    sent++
    await held
    await route.fallback()
  })
  let detail = await openDetail(page, t[1]!)
  await button(detail, 'Me gusta').click()
  await expect.poll(() => sent).toBe(1)
  await expect(button(detail, 'No me gusta')).toHaveAttribute('aria-disabled', 'true')
  await button(detail, 'No me gusta').click({ force: true })
  await button(detail, 'Me gusta').click({ force: true })
  detail = await openDetail(page, t[2]!)
  await pressed(detail, false, false)
  release()
  await expect.poll(async () => (await votes(page)).map((v) => v.value)).toEqual([1])
  await pressed(detail, false, false)
  await pressed(await openDetail(page, t[1]!), true, false)
  expect(sent).toBe(1)
  await page.reload()
  await pressed(await openDetail(page, t[1]!), true, false)
})

test('in English: the card and the row', async ({ page }) => {
  const { set } = await openSet(page)
  const t = titlesOf(set)
  await page.evaluate(() => localStorage.setItem('setcraft.locale', 'en'))
  await page.reload()
  const detail = await openDetail(page, t[1]!, 'en')
  await expect(detail.getByRole('group', { name: 'Your vote' })).toBeVisible()
  await expect(detail.getByText('Changes your next sets, not this one.')).toHaveCount(1)
  await button(detail, 'Dislike').click()
  await pressed(detail, false, true, 'en')
  await expect(detail.getByText('It will come up less, but it can. It is not a ban.')).toHaveCount(1)
  await expect(detail).not.toContainText(/Me gusta|voto|sets\./)
  await closeSong(page)
  await expect(page.locator('li').filter({ has: openButton(page, t[1]!, 'en') }).last().getByText('Disliked', { exact: true })).toHaveCount(1)
})

test('the card and its two buttons fit at 375, 1024x700 and 1280x720', async ({ page }) => {
  const { set } = await openSet(page)
  const t = titlesOf(set)
  for (const [width, height] of [[375, 667], [375, 812], [1024, 700], [1280, 720]] as const) {
    const size = `${width}x${height}`
    await page.setViewportSize({ width, height })
    await page.reload()
    const detail = await openDetail(page, t[1]!)
    for (const state of ['none', 'liked'] as const) {
      if (state === 'liked') await button(detail, 'Me gusta').click()
      await pressed(detail, state === 'liked', false)
      // Layout sizes, which the entrance animation of the card does not scale or move.
      const [a, b] = await detail.getByRole('group', { name: 'Tu voto' }).getByRole('button').evaluateAll((all) =>
        all.map((el) => ({ y: (el as HTMLElement).offsetTop, width: (el as HTMLElement).offsetWidth, height: (el as HTMLElement).offsetHeight })),
      )
      expect.soft(a!.y, `${size} same line`).toBe(b!.y)
      expect.soft(Math.abs(a!.width - b!.width), `${size} equal widths`).toBeLessThan(2)
      expect.soft(Math.min(a!.height, b!.height), `${size} target`).toBeGreaterThanOrEqual(44)
      const over = await detail.evaluate((el) => {
        const scrolled: string[] = []
        for (let at: Element | null = el; at && at !== document.body; at = at.parentElement)
          if (/(auto|scroll)/.test(getComputedStyle(at).overflowY) && at.scrollHeight > at.clientHeight + 1)
            scrolled.push(`${at.tagName}.${at.className} ${at.scrollHeight}>${at.clientHeight}`)
        return {
          scrolled,
          wide: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          cut: [...el.querySelectorAll('button')]
            .filter((x) => !x.closest('.sr-only') && (x.scrollWidth > x.clientWidth + 1 || x.scrollHeight > x.clientHeight + 1))
            .map((x) => x.textContent),
        }
      })
      expect.soft(over.wide, `${size} page overflow`).toBe(0)
      expect.soft(over.cut, `${size} cut buttons`).toEqual([])
      if (width >= 1024) expect.soft(over.scrolled, `${size} the card does not scroll`).toEqual([])
      // Below 52rem of height the desktop only reads the help line aloud.
      const help = detail.getByText(state === 'liked' ? 'Saldrá más en tus próximas sesiones.' : 'Cambia tus próximas sesiones, no esta.')
      await expect(help).toHaveCount(1)
      const box = (await help.boundingBox())!
      if (width >= 1024) expect.soft(box.height, `${size} help hidden`).toBeLessThan(2)
      else expect.soft(box.height, `${size} help shown`).toBeGreaterThan(10)
      await page.screenshot({ path: `e2e/.screens/votos-${state}-${size}.png` })
    }
    // The same press takes it back, ready for the next size.
    await button(detail, 'Me gusta').click()
    await expect.poll(() => votes(page)).toEqual([])
  }
})

test('screenshots of the mockup states of the card and the rows', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one set of screenshots')
  const { set } = await openSet(page)
  const t = titlesOf(set)
  for (const [width, height] of [[375, 812], [1280, 800]] as const) {
    await page.setViewportSize({ width, height })
    await page.reload()
    const detail = await openDetail(page, t[1]!)
    for (const [name, action] of [['sin-voto', null], ['me-gusta', 'Me gusta'], ['no-me-gusta', 'No me gusta']] as const) {
      if (action) await button(detail, action).click()
      if (action) await expect(button(detail, action)).toHaveAttribute('aria-pressed', 'true')
      await page.screenshot({ path: `e2e/.screens/votos-${name}-${width}.png` })
    }
    const liked = await openDetail(page, t[0]!)
    await button(liked, 'Me gusta').click()
    await closeSong(page)
    await page.screenshot({ path: `e2e/.screens/votos-filas-${width}.png` })
    await sql('delete from track_votes')
  }
})

/** A set with `total` of its songs voted, the latest last; liked and disliked in turn. */
async function voted(page: Page, total: number) {
  await signIn(page.request)
  const id = await createSet(page.request)
  const chosen = (await songs(id)).filter((s) => s.track).slice(0, total)
  expect(chosen).toHaveLength(total)
  for (const [i, s] of chosen.entries()) {
    const response = await page.request.put(`${WEB}/api/votes/${s.track}`, { headers: origin, data: { value: i % 2 ? -1 : 1 } })
    expect(response.status()).toBe(204)
    await sql(`update track_votes set created_at = now() - interval '${total - i} minutes' where track_id = '${s.track}'`)
  }
  const names = await sql(`select name, track_id from track_votes order by created_at desc`)
  return { id, names: names.map((r) => r.name as string) }
}
const card = (page: Page, name = 'Tus votos') =>
  page.locator('main section').filter({ has: page.getByRole('heading', { name, exact: true }) })
const removes = (page: Page) => card(page).getByRole('button', { name: /^Quitar voto a / })
const remove = (page: Page, name: string) => card(page).getByRole('button', { name: new RegExp(`^Quitar voto a ${name}, de `) })
async function fits(page: Page) {
  const over = await page.evaluate(() => ({
    page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    cut: [...document.querySelectorAll<HTMLElement>('main *')]
      .filter((el) => !el.closest('.sr-only') && getComputedStyle(el).textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth)
      .map((el) => el.textContent),
  }))
  expect(over).toEqual({ page: 0, cut: [] })
}

for (const total of [3, 4]) {
  test(`the account with ${total} votes shows three, and the rest on request`, async ({ page }) => {
    const { names } = await voted(page, total)
    await page.goto('/cuenta')
    await expect(removes(page)).toHaveCount(3)
    for (const name of names.slice(0, 3)) await expect(remove(page, name)).toBeVisible()
    const more = card(page).getByRole('button', { name: /^Ver \d+ más$/ })
    if (total === 3) return expect(more).toHaveCount(0)
    await expect(more).toHaveText('Ver 1 más')
    await more.focus()
    await page.keyboard.press('Enter')
    await expect(removes(page)).toHaveCount(4)
    await expect(more).toHaveCount(0)
    await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY')
  })
}

test('4: the account removes a vote, undoes it, and the set follows', async ({ page }) => {
  const { id, names } = await voted(page, 5)
  await page.goto('/cuenta')
  await expect(removes(page)).toHaveCount(3)
  await expect(card(page).getByRole('img', { name: 'Spotify' })).toBeVisible()
  await expect(card(page).locator('li').first()).toContainText('Te gusta')
  await expect(card(page).locator('li').nth(1)).toContainText('No te gusta')
  await fits(page)
  await shot(page, 'cuenta-votos')
  const before = await votes(page)

  await remove(page, names[0]!).focus()
  await page.keyboard.press('Enter')
  await expect(text(page, `Voto quitado: ${names[0]}`)).toBeVisible()
  await expect(remove(page, names[0]!)).toHaveCount(0)
  await expect(removes(page)).toHaveCount(3)
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY')
  expect(await votes(page)).toEqual(before.slice(1))
  await page.screenshot({ path: `e2e/.screens/cuenta-quitado-${page.viewportSize()!.width}.png`, fullPage: true })
  await page.getByRole('button', { name: 'Deshacer', exact: true }).click()
  await expect(text(page, `Voto recuperado: ${names[0]}`)).toBeVisible()
  await expect(remove(page, names[0]!)).toBeVisible()
  expect((await votes(page)).map((v) => [v.trackId, v.value]).sort()).toEqual(before.map((v) => [v.trackId, v.value]).sort())

  await page.goto(`/sesiones/${id}`)
  await pressed(await openDetail(page, names[0]!), true, false)
  await page.goto('/cuenta')
  await remove(page, names[0]!).click()
  await expect(remove(page, names[0]!)).toHaveCount(0)
  await page.goto(`/sesiones/${id}`)
  await pressed(await openDetail(page, names[0]!), false, false)
})

test('the account: loading, failure, retry and empty; no undo once no set has the song', async ({ page }) => {
  const EMPTY = /^Todavía no has votado nada/
  const { names } = await voted(page, 1)
  await sql('delete from sets')
  let mode: 'hold' | 'fail' | 'go' = 'hold'
  let release!: () => void
  const held = new Promise<void>((done) => (release = done))
  await page.route('**/api/votes', async (route) => {
    if (mode === 'hold') await held
    if (mode === 'go') return route.fallback()
    return route.fulfill({ status: 500, body: '' })
  })
  await page.goto('/cuenta')
  await expect(card(page).getByRole('status').filter({ hasText: 'Cargando tus votos' })).toHaveCount(1)
  await expect(card(page).getByText(EMPTY)).toHaveCount(0)
  mode = 'fail'
  release()
  await expect(card(page).getByText('No se han podido cargar tus votos')).toBeVisible()
  await expect(card(page).getByText(EMPTY)).toHaveCount(0)
  await fits(page)
  mode = 'go'
  await card(page).getByRole('button', { name: 'Volver a cargar' }).click()
  await expect(removes(page)).toHaveCount(1)
  await remove(page, names[0]!).click()
  await expect(text(page, `Voto quitado: ${names[0]}`)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Deshacer', exact: true })).toHaveCount(0)
  await expect(card(page).getByText(EMPTY)).toBeVisible()
  await shot(page, 'cuenta-vacio')
})

test('the account in English, with long names at 320 px', async ({ page }) => {
  await voted(page, 4)
  await sql(`update track_votes set name = repeat('Supercalifragilistico', 4), artists = array[repeat('Inconmensurable', 4)]`)
  await page.goto('/cuenta')
  await page.evaluate(() => localStorage.setItem('setcraft.locale', 'en'))
  await page.setViewportSize({ width: 320, height: 640 })
  await page.reload()
  const list = card(page, 'Your votes')
  await expect(list.getByRole('button', { name: /^Remove vote on / })).toHaveCount(3)
  await expect(list.getByRole('button', { name: 'Show 1 more' })).toBeVisible()
  await expect(list).not.toContainText(/voto|gusta|account\./i)
  await fits(page)
})

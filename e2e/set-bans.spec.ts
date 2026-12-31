// Acceptance criteria of slice 4c (bans), in the browser on mobile and desktop.
import type { Page } from '@playwright/test'
import { expect, signIn, sql, live, test } from './helpers'
import { addArtist, artistOf, ban, bans, lift, songs, tracksOf } from './set-bans'
import {
  createSet, edit, entries, fromMenu, makeGap, openMore, openSet, read, removeSong, titles, titlesOf,
} from './set-edit'

let problems: string[] = []
test.beforeEach(async ({ page }) => {
  await sql('delete from sets')
  problems = []
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (m) => /Content Security Policy/i.test(m.text()) && problems.push(m.text()))
})
test.afterEach(() => {
  expect(problems).toEqual([])
})

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const text = (page: Page, value: string) => live(page, page.getByText(value, { exact: true }))
const dialog = (page: Page) => page.getByRole('dialog')
const confirm = (page: Page) => dialog(page).getByRole('button', { name: 'Vetar', exact: true })
const radio = (page: Page, name: string) => dialog(page).getByRole('radio', { name, exact: true })
const lifts = (page: Page) => page.getByRole('button', { name: /^Quitar veto / })
const EMPTY = 'No tienes nada vetado.'
const shows = async (page: Page, expected: string[]) => expect.poll(() => titles(page)).toEqual(expected)
const focusKept = (page: Page) =>
  expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toMatch(/^(BODY|HTML)$/)

async function open(page: Page, prepare: (id: string) => Promise<unknown> = async () => {}) {
  const { id, set } = await openSet(page, prepare)
  await shows(page, titlesOf(set))
  return { id, set, t: titlesOf(set), at: await songs(id) }
}

async function askToBan(page: Page, title: string) {
  await fromMenu(page, title, button(page, 'Vetar canción o artista'))
  await expect(dialog(page).getByRole('heading', { name: '¿Qué quieres vetar?' })).toBeVisible()
}

async function noOverflow(page: Page) {
  const over = await page.evaluate(() => {
    const width = document.documentElement.clientWidth
    const all = [...document.querySelectorAll<HTMLElement>('main *, dialog[open], dialog[open] *')]
    return {
      page: document.documentElement.scrollWidth - width,
      outside: all
        // The neighbours of the deck of a phone peek from outside, clipped by it.
        .filter((el) => !el.closest('.sr-only, [data-deck-side]') && el.getBoundingClientRect().right > width + 1)
        .map((el) => `${el.tagName} ${el.textContent?.slice(0, 30)}`)
        .slice(0, 5),
      scrolls: [...document.querySelectorAll('dialog[open], dialog[open] *')]
        .filter((el) => getComputedStyle(el).overflowX !== 'visible' && el.scrollWidth > el.clientWidth + 1 && !el.closest('.sr-only'))
        .map((el) => el.tagName),
      clipped: all
        // The name and the summary of a set are cut with an ellipsis in its row (DESIGN.md).
        .filter((el) => !el.matches('[data-name-row] h1, [data-name-row] p'))
        .filter((el) => getComputedStyle(el).textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth)
        .map((el) => el.textContent?.slice(0, 30)),
    }
  })
  expect(over).toEqual({ page: 0, outside: [], scrolls: [], clipped: [] })
}

test('1: banning a song, by keyboard: cancelling does nothing, confirming takes only it out', async ({ page }) => {
  const { id, set, t } = await open(page)
  const posts: string[] = []
  page.on('request', (r) => void (r.method() === 'POST' && posts.push(r.url())))
  const opener = await openMore(page, t[2]!)
  for (const leave of ['Cancelar', 'Escape']) {
    await opener.focus()
    await page.keyboard.press('Enter')
    const item = button(page, 'Vetar canción o artista')
    await item.focus()
    await page.keyboard.press('Enter')
    await expect(radio(page, `Solo la canción «${t[2]}»`), leave).toBeChecked()
    await expect(dialog(page).getByRole('radio')).toHaveCount(2)
    await expect(dialog(page)).toHaveCount(1)
    if (leave === 'Escape') await page.keyboard.press('Escape')
    else await dialog(page).getByRole('button', { name: 'Cancelar' }).click()
    await expect(dialog(page)).toHaveCount(0)
    await expect(opener, leave).toBeFocused()
  }
  expect(posts).toEqual([])
  expect(await read(page.request, id)).toEqual(set)

  await askToBan(page, t[2]!)
  await noOverflow(page)
  await confirm(page).focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(text(page, `«${t[2]}» vetada`)).toBeVisible()
  await expect(text(page, 'Ha salido 1 canción de esta sesión.')).toBeVisible()
  const kept = t.filter((_, i) => i !== 2)
  await shows(page, kept)
  await expect(button(page, 'Deshacer')).toHaveCount(0)
  await focusKept(page)
  await noOverflow(page)
  expect(posts).toHaveLength(1)

  await page.getByRole('link', { name: 'Ver vetos' }).click()
  await expect(page.getByRole('heading', { name: 'Vetos', exact: true })).toBeVisible()
  await expect(lifts(page)).toHaveCount(1)
  await expect(page.getByRole('button', { name: new RegExp(`^Quitar veto a la canción ${t[2]}, de `) })).toBeVisible()
  await expect(text(page, EMPTY)).toHaveCount(0)
  await page.goto(`/sesiones/${id}`)
  await shows(page, kept)
  await expect(text(page, `«${t[2]}» vetada`)).toHaveCount(0)
})

test('1: banning one of the artists of a song takes all of theirs out, pinned too, and says how many', async ({ page }) => {
  let second = { id: '', name: '' }
  const { id, set, t, at } = await open(page, async (id) => {
    const now = await songs(id)
    second = await addArtist(now[2]!.track!)
    const spare = (await tracksOf(second.id)).filter((s) => !now.some((n) => n.track === s))
    await sql(`update set_tracks set track_id = '${spare[0]}' where id = '${now[5]!.entry}'`)
    await sql(`update set_tracks set track_id = '${spare[1]}', pinned = true where id = '${now[9]!.entry}'`)
  })
  const theirs = await tracksOf(second.id)
  const kept = t.filter((_, i) => !theirs.includes(at[i]!.track!))
  const gone = t.length - kept.length
  expect(gone).toBeGreaterThanOrEqual(3)
  const first = await artistOf(at[2]!.track!)
  // The second press of the double one lands on what the dialog uncovers, which may be a link to Spotify.
  await page.route('https://open.spotify.com/**', (route) => route.fulfill({ status: 204 }))

  await askToBan(page, t[2]!)
  await expect(dialog(page).getByRole('radio')).toHaveCount(3)
  await expect(radio(page, `Todo lo de ${first.name}`)).toBeVisible()
  await radio(page, `Todo lo de ${second.name}`).check()
  await noOverflow(page)
  let release!: () => void
  const held = new Promise<void>((done) => (release = done))
  let sent = 0
  await page.route(`**/api/sets/${id}/entries/*/ban`, async (route) => {
    sent++
    await held
    await route.fallback()
  })
  await confirm(page).dblclick()
  await expect.poll(() => sent).toBe(1)
  await focusKept(page)
  release()
  await expect(text(page, `Todo lo de ${second.name} vetado`)).toBeVisible()
  await expect(text(page, `Han salido ${gone} canciones de esta sesión.`)).toBeVisible()
  await shows(page, kept)
  await expect(dialog(page)).toHaveCount(0)
  expect(sent).toBe(1)
  expect((await read(page.request, id)).revision).toBe(set.revision + 1)
  await noOverflow(page)

  // The next dialog starts over for the song it is opened on.
  await askToBan(page, kept[0]!)
  await expect(radio(page, `Solo la canción «${kept[0]}»`)).toBeChecked()
})

test('1: after removing a song and banning its artist, it cannot be brought back', async ({ page }) => {
  let spare = ''
  const { t, at } = await open(page, async (id) => {
    const now = await songs(id)
    const artist = await artistOf(now[2]!.track!)
    spare = (await tracksOf(artist.id)).find((s) => !now.some((n) => n.track === s))!
    await sql(`update set_tracks set track_id = '${spare}' where id = '${now[5]!.entry}'`)
  })
  const artist = await artistOf(at[2]!.track!)
  const theirs = await tracksOf(artist.id)
  await removeSong(page, t[5]!)
  await expect(button(page, 'Deshacer')).toBeVisible()
  await askToBan(page, t[2]!)
  await radio(page, `Todo lo de ${artist.name}`).check()
  await confirm(page).click()
  await expect(text(page, `Todo lo de ${artist.name} vetado`)).toBeVisible()
  await expect(button(page, 'Deshacer')).toHaveCount(0)
  await shows(page, t.filter((_, i) => !theirs.includes(at[i]!.track!)))
})

test('a gap offers no ban', async ({ page }) => {
  await open(page, (id) => makeGap(id, 4))
  await page.getByRole('button', { name: /hueco/i }).first().waitFor()
  await expect(button(page, 'Vetar canción o artista')).toHaveCount(0)
})

test('a ban that fails is explained, changes nothing on screen and can be tried again', async ({ page }) => {
  const { id, set, t } = await open(page)
  let mode: 'cut' | 'error' | 'go' = 'cut'
  await page.route(`**/api/sets/${id}/entries/*/ban`, (route) => {
    if (mode === 'go') return route.fallback()
    return mode === 'cut' ? route.abort('connectionfailed') : route.fulfill({ status: 500, body: '' })
  })
  for (const failure of ['cut', 'error'] as const) {
    mode = failure
    await askToBan(page, t[2]!)
    await confirm(page).click()
    await expect(text(page, 'No se ha confirmado el cambio'), failure).toBeVisible()
    await expect(dialog(page), failure).toHaveCount(0)
    await expect(text(page, `«${t[2]}» vetada`), failure).toHaveCount(0)
    await shows(page, t)
    await focusKept(page)
    await noOverflow(page)
    expect(await read(page.request, id)).toEqual(set)
    expect(await bans(page.request)).toEqual([])
  }
  mode = 'go'
  await askToBan(page, t[2]!)
  await confirm(page).click()
  await expect(text(page, `«${t[2]}» vetada`)).toBeVisible()
  await expect(text(page, 'No se ha confirmado el cambio')).toHaveCount(0)
  await shows(page, t.filter((_, i) => i !== 2))
})

test('a ban whose answer is lost ends with the screen showing what was saved', async ({ page }) => {
  const { id, t } = await open(page)
  await page.route(`**/api/sets/${id}/entries/*/ban`, async (route) => {
    await route.fetch()
    await route.abort('connectionfailed')
  })
  await askToBan(page, t[2]!)
  await confirm(page).click()
  await expect(page.getByText(/No se ha confirmado el cambio|La sesión había cambiado/)).toBeVisible()
  const kept = t.filter((_, i) => i !== 2)
  // Whether it reloads at once or on the next try, it must not stay stale for good.
  await page.unroute(`**/api/sets/${id}/entries/*/ban`)
  await page.reload()
  await shows(page, kept)
  expect(await bans(page.request)).toHaveLength(1)
})

test('409: a set changed elsewhere is reloaded and nothing is banned', async ({ page }) => {
  const { id, set, t } = await open(page)
  await askToBan(page, t[2]!)
  const changed = await edit(page.request, id, entries(set)[0]!.id, { move: { phase: 1, index: 0 } })
  await confirm(page).click()
  await expect(text(page, 'La sesión había cambiado')).toBeVisible()
  await expect(dialog(page)).toHaveCount(0)
  await shows(page, titlesOf(changed))
  await focusKept(page)
  expect(await bans(page.request)).toEqual([])
  await askToBan(page, t[2]!)
  await confirm(page).click()
  await expect(text(page, `«${t[2]}» vetada`)).toBeVisible()
})

async function twoBans(page: Page) {
  await signIn(page.request)
  const id = await createSet(page.request)
  const now = await songs(id)
  const artist = await artistOf(now[0]!.track!)
  await ban(page.request, id, now[0]!.entry, artist.id)
  const next = (await songs(id)).find((s) => s.track)!
  await ban(page.request, id, next.entry)
  const made = await bans(page.request)
  expect(made).toHaveLength(2)
  // By kind: the list goes by the clock of the database, which can step back.
  const track = made.find((b) => b.kind === 'track')!
  const other = made.find((b) => b.kind === 'artist')!
  return {
    id,
    artist: other!,
    track: track!,
    liftArtist: button(page, `Quitar veto al artista ${other!.name}`),
    liftTrack: button(page, `Quitar veto a la canción ${track!.name}, de ${track!.artists.join(', ')}`),
  }
}

test('3: the account lists the bans and lifts them one by one, by keyboard', async ({ page }) => {
  const { liftArtist, liftTrack, artist, track } = await twoBans(page)
  await page.goto('/cuenta')
  await expect(lifts(page)).toHaveCount(2)
  await expect(liftArtist).toBeVisible()
  await expect(liftTrack).toBeVisible()
  await noOverflow(page)

  await liftTrack.focus()
  await page.keyboard.press('Enter')
  await expect(text(page, `Ya no está vetado: ${track.name}`)).toBeVisible()
  await expect(lifts(page)).toHaveCount(1)
  await focusKept(page)
  expect(await bans(page.request)).toEqual([artist])

  await liftArtist.focus()
  await page.keyboard.press('Enter')
  await expect(text(page, `Ya no está vetado: ${artist.name}`)).toBeVisible()
  await expect(lifts(page)).toHaveCount(0)
  await expect(text(page, EMPTY)).toBeVisible()
  await focusKept(page)
  await page.reload()
  await expect(text(page, EMPTY)).toBeVisible()
  await expect(lifts(page)).toHaveCount(0)
})

test('the list loads late or fails without passing for empty, and can be loaded again', async ({ page }) => {
  await twoBans(page)
  let mode: 'hold' | 'fail' | 'go' = 'hold'
  let release!: () => void
  const held = new Promise<void>((done) => (release = done))
  await page.route('**/api/bans', async (route) => {
    if (mode === 'hold') await held
    if (mode === 'go') return route.fallback()
    return route.fulfill({ status: 500, body: '' })
  })
  await page.goto('/cuenta')
  await expect(text(page, 'Cargando tus vetos…')).toBeVisible()
  await expect(text(page, EMPTY)).toHaveCount(0)
  mode = 'fail'
  release()
  await expect(text(page, 'No se han podido cargar tus vetos')).toBeVisible()
  await expect(text(page, EMPTY)).toHaveCount(0)
  await expect(lifts(page)).toHaveCount(0)
  await noOverflow(page)
  mode = 'go'
  await button(page, 'Volver a cargar').click()
  await expect(lifts(page)).toHaveCount(2)
  await expect(text(page, 'No se han podido cargar tus vetos')).toHaveCount(0)
  await focusKept(page)
})

test('a lifting that fails keeps the ban listed and works on the next try; a double click sends once', async ({ page }) => {
  const { liftTrack } = await twoBans(page)
  await page.goto('/cuenta')
  await expect(lifts(page)).toHaveCount(2)
  let mode: 'cut' | 'error' | 'hold' = 'cut'
  let release!: () => void
  const held = new Promise<void>((done) => (release = done))
  let sent = 0
  await page.route('**/api/bans/*', async (route) => {
    sent++
    if (mode === 'cut') return route.abort('connectionfailed')
    if (mode === 'error') return route.fulfill({ status: 500, body: '' })
    await held
    return route.fallback()
  })
  for (const failure of ['cut', 'error'] as const) {
    mode = failure
    await liftTrack.click()
    await expect(text(page, 'No se ha confirmado el cambio'), failure).toBeVisible()
    await expect(lifts(page), failure).toHaveCount(2)
    await expect(liftTrack, failure).toBeEnabled()
    await focusKept(page)
    await noOverflow(page)
    expect(await bans(page.request)).toHaveLength(2)
  }
  mode = 'hold'
  sent = 0
  await liftTrack.dblclick()
  await expect.poll(() => sent).toBe(1)
  release()
  await expect(lifts(page)).toHaveCount(1)
  await expect(text(page, 'No se ha confirmado el cambio')).toHaveCount(0)
  expect(sent).toBe(1)
})

test('the list follows changes made elsewhere: a ban already lifted, and a new one', async ({ page }) => {
  const { id, liftTrack, track } = await twoBans(page)
  await page.goto('/cuenta')
  await expect(lifts(page)).toHaveCount(2)
  expect((await lift(page.request, track.id)).status()).toBe(204)
  await liftTrack.click()
  await expect(lifts(page)).toHaveCount(1)
  await expect(liftTrack).toHaveCount(0)
  await focusKept(page)

  // A ban made in the set shows on coming back, without reloading the page.
  await page.goto(`/sesiones/${id}`)
  const title = titlesOf(await read(page.request, id))[0]!
  await askToBan(page, title)
  await confirm(page).click()
  await page.getByRole('link', { name: 'Ver vetos' }).click()
  await expect(lifts(page)).toHaveCount(2)
  await expect(page.getByRole('button', { name: new RegExp(`^Quitar veto a la canción ${title}, de `) })).toBeVisible()
})

test('long names and many bans fit at 320 px, in the dialog, the notice and the list', async ({ page }) => {
  const LONG = 'Supercalifragilisticoespialidosoextraordinariamentelargo'
  const { t, at } = await open(page, async (id) => {
    const now = await songs(id)
    const artist = await artistOf(now[2]!.track!)
    await sql(`update artists set name = '${LONG}Artista' where spotify_id = '${artist.id}'`)
    await sql(`update tracks set title = '${LONG}Cancion' where spotify_id = '${now[2]!.track}'`)
  })
  expect(t[2]).toBe(`${LONG}Cancion`)
  await page.setViewportSize({ width: 320, height: 640 })
  await askToBan(page, t[2]!)
  await expect(radio(page, `Todo lo de ${LONG}Artista`)).toBeVisible()
  await noOverflow(page)
  await confirm(page).scrollIntoViewIfNeeded()
  await expect(confirm(page)).toBeInViewport()
  await confirm(page).click()
  await expect(text(page, `«${t[2]}» vetada`)).toBeVisible()
  await noOverflow(page)
  // Cut on screen, the whole name and summary are still there for assistive technology.
  await expect(page.getByRole('heading', { level: 1, name: 'Viernes en casa', exact: true })).toBeVisible()
  await expect(page.locator('[data-name-row] p')).toMatchAriaSnapshot(
    `- paragraph: /^House, \\d+ min, \\d+ BPM\\. \\d+ canciones( y \\d+ huecos?)?\\.$/`,
  )

  await sql(`insert into bans (user_id, kind, spotify_id, name, artists)
    select u.id, 'track', 'fake' || n, '${LONG}' || n, array['${LONG}', 'Otra persona'] from users u, generate_series(1, 60) n`)
  await sql(`insert into bans (user_id, kind, spotify_id, name, artists)
    select u.id, 'artist', '${(await artistOf(at[2]!.track!)).id}', '${LONG}Artista', '{}' from users u`)
  await page.goto('/cuenta')
  await expect(lifts(page)).toHaveCount(62)
  await noOverflow(page)
})

test('in English: the dialog, the notice and the list', async ({ page }) => {
  const { t } = await open(page)
  await page.evaluate(() => localStorage.setItem('setcraft.locale', 'en'))
  await page.reload()
  await (await openMore(page, t[2]!, 'en')).click()
  await dialog(page).getByRole('button', { name: /^Ban / }).click()
  await expect(dialog(page).getByRole('radio')).toHaveCount(2)
  await noOverflow(page)
  await expect(dialog(page)).not.toContainText(/vetar|canción|sets\./i)
  await dialog(page).getByRole('button', { name: /^Ban$/ }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.getByText('1 track left this set.', { exact: false })).toBeVisible()
  await noOverflow(page)
  await page.goto('/cuenta')
  await expect(page.getByRole('button', { name: /ban .*track|lift/i })).toHaveCount(1)
  await noOverflow(page)
})

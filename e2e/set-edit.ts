// Steps shared by the set editing tests (slice 4a).
import type { APIRequestContext, Locator, Page } from '@playwright/test'
import { WEB } from './env'
import { expect, origin, signIn, sql } from './helpers'

export interface Entry {
  id: string
  type: 'track' | 'gap'
  title?: string
  pinned?: boolean
  bpm?: number | null
  transition?: { percent: number | null; warnings: string[] } | null
}
export interface SetDetail {
  duration: number
  askedDuration: number
  revision: number
  phases: { key: string; minutes: number; entries: Entry[] }[]
}

export async function createSet(request: APIRequestContext, over: object = {}) {
  const response = await request.post(`${WEB}/api/sets`, {
    headers: origin,
    data: { profile: 'house', duration: 60, bpm: 126, name: 'Viernes en casa', ...over },
  })
  expect(response.status(), await response.text()).toBe(201)
  return ((await response.json()) as { id: string }).id
}

export async function read(request: APIRequestContext, id: string) {
  const response = await request.get(`${WEB}/api/sets/${id}`)
  expect(response.status()).toBe(200)
  return (await response.json()) as SetDetail
}

export const patch = (request: APIRequestContext, id: string, entry: string, data: object) =>
  request.patch(`${WEB}/api/sets/${id}/entries/${entry}`, { headers: origin, data })

/** One change, over the current revision, that must be accepted. */
export async function edit(request: APIRequestContext, id: string, entry: string, change: object) {
  const { revision } = await read(request, id)
  const response = await patch(request, id, entry, { revision, ...change })
  expect(response.status(), await response.text()).toBe(200)
  return (await response.json()) as SetDetail
}

export const entries = (set: SetDetail) => set.phases.flatMap((p) => p.entries)
export const ids = (set: SetDetail) => set.phases.map((p) => p.entries.map((e) => e.id))
/** Positions (counted from 0) of the entries whose transition has a warning. */
export const warned = (set: SetDetail) =>
  entries(set).flatMap((e, i) => (e.transition?.warnings.length ? [i] : []))

const at = (id: string, index: number) =>
  `set_id = '${id}' and position = (select position from set_tracks where set_id = '${id}' order by position offset ${index} limit 1)`
export const change = (id: string, index: number, values: string) => sql(`update set_tracks set ${values} where ${at(id, index)}`)
/** Every track at 126 BPM and 8A: no warnings, so that each case is crafted on it. */
export const flatten = (id: string) =>
  sql(`update set_tracks set bpm = 126, camelot = '8A' where set_id = '${id}' and track_id is not null`)
export const makeGap = (id: string, index: number) =>
  change(id, index, "track_id = null, bpm = null, camelot = null, gap_reason = 'bpm', gap_bpm_from = 124, gap_bpm_to = 128")

// Steps on the set screen. Each one lives here so that a redesign changes it in one place.
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
/** Also in a closed phase, where it is hidden: to press or focus it, open its phase first. */
const rowButton = (page: Page, name: string) => page.getByRole('button', { name, exact: true, includeHidden: true })

/** Signs in, creates a set with no warnings, prepares it and opens it. The caller waits for what it needs. */
export async function openSet(page: Page, prepare: (id: string) => Promise<unknown> = async () => {}) {
  await signIn(page.request)
  const id = await createSet(page.request)
  await flatten(id)
  await prepare(id)
  const set = await read(page.request, id)
  await page.goto(`/sesiones/${id}`)
  return { id, set }
}

/** The titles on the screen, in order, gaps left out. */
export const titles = (page: Page) =>
  page
    .getByRole('region', { name: 'Canciones por fase' })
    .getByRole('button', { name: /^Mover /, includeHidden: true })
    .evaluateAll((all) => all.map((b) => b.getAttribute('aria-label')!.replace('Mover ', '')))
export const titlesOf = (set: SetDetail) => entries(set).flatMap((e) => (e.type === 'track' ? [e.title!] : []))
/** The marks under the curve, one per position. */
export const marks = (page: Page) =>
  page.locator('figure [data-curve="mark"]').allTextContents().then((all) => all.map((t) => t.trim()))

export const moveHandle = (page: Page, title: string) => rowButton(page, `Mover ${title}`)
type Locale = 'es' | 'en'
/** The control of a row that opens its detail: there is one for every song on the list. */
export const openButton = (page: Page, title: string, locale: Locale = 'es') => rowButton(page, openButtonName(title, locale))
const openButtonName = (title: string, locale: Locale) => `${locale === 'es' ? 'Ver la ficha de' : 'Show details of'} ${title}`
export const detailOf = (page: Page, title: string, locale: Locale = 'es') =>
  page.getByRole('article', { name: `${locale === 'es' ? 'Ficha de' : 'Details of'} ${title}`, exact: true })
/** Only in the detail of the song. */
export const moreActions = (page: Page, title: string, locale: Locale = 'es') =>
  button(page, `${locale === 'es' ? 'Más acciones para' : 'More actions for'} ${title}`)

/** Opens the phase of a song, unless it is the open one: the rows of the others are hidden. */
export async function openPhaseOf(page: Page, title: string, locale: Locale = 'es') {
  const card = page.locator('[data-phase-card]').filter({
    has: page.getByRole('button', { name: openButtonName(title, locale), exact: true, includeHidden: true }),
  })
  await openCard(card)
}

export async function focusHandle(page: Page, title: string) {
  await openPhaseOf(page, title)
  await moveHandle(page, title).focus()
}

/** Opens a phase card, unless it is the open one. */
export async function openCard(card: Locator) {
  const head = card.locator('[data-phase-head]')
  // On a phone, a phase with its song open has the head of the deck: it is open already.
  const deck = card.locator('[data-deck-head]')
  // The head may turn into that of the deck while being read, with the song still opening.
  await expect(async () => {
    await expect(head.or(deck)).toBeVisible({ timeout: 1000 })
    if (await deck.count()) return
    if ((await head.getAttribute('aria-expanded', { timeout: 1000 })) !== 'true') await head.click({ timeout: 1000 })
  }).toPass({ timeout: 10_000 })
}

/** How many match on screen, adding up what each phase shows once open. */
export async function countByPhase(page: Page, matches: Locator) {
  const cards = page.locator('[data-phase-card]')
  await expect(cards.first()).toBeVisible()
  let total = 0
  for (const card of await cards.all()) {
    await openCard(card)
    total += await matches.and(card.locator('*')).filter({ visible: true }).count()
  }
  return total
}

/** Opens the detail of a song, unless it is open already. */
export async function openDetail(page: Page, title: string, locale: Locale = 'es') {
  await openPhaseOf(page, title, locale)
  const opener = openButton(page, title, locale)
  // On a phone the open song takes the place of the rows of its phase: close it to reach another.
  const deck = page.locator('[data-phase-card]').filter({ has: opener }).locator('[data-deck-head]')
  if ((await deck.count()) && (await opener.getAttribute('aria-expanded')) !== 'true') await deck.locator('[data-action="close"]').click()
  if ((await opener.getAttribute('aria-expanded')) !== 'true') await opener.click()
  const detail = detailOf(page, title, locale)
  await expect(detail).toBeVisible()
  return detail
}

/** The switch that pins a song, with its detail opened. */
export async function pinButton(page: Page, title: string, locale: Locale = 'es') {
  const detail = await openDetail(page, title, locale)
  return detail.getByRole('switch', { name: locale === 'es' ? 'Fijar' : 'Pin', exact: true })
}

export async function openMore(page: Page, title: string, locale: Locale = 'es') {
  await openDetail(page, title, locale)
  return moreActions(page, title, locale)
}

/** Opens the actions of a song and presses one. */
export async function fromMenu(page: Page, title: string, item: Locator) {
  await (await openMore(page, title)).click()
  await item.click()
}

export const removeSong = (page: Page, title: string) => fromMenu(page, title, button(page, 'Quitar de esta sesión'))

/** The same without a pointer. */
export async function removeSongByKeyboard(page: Page, title: string) {
  await (await openMore(page, title)).focus()
  await page.keyboard.press('Enter')
  await button(page, 'Quitar de esta sesión').focus()
  await page.keyboard.press('Enter')
}

/** The marks of the rows, leaving out what the open detail repeats. */
export const inRows = (page: Page, text: string) =>
  page.getByText(text, { exact: true }).and(page.locator(':not([data-detail] *, [data-deck-side] *)'))

/**
 * Below 64rem a set has two pages, chosen in the bottom bar: these go to the one asked for. On wide
 * screens everything is on the same one, so there is nothing to press.
 */
export async function toPage(page: Page, which: 'fases' | 'analisis') {
  if ((page.viewportSize()?.width ?? 0) >= 1024) return
  const link = page.locator(`[data-bar] [data-go="${which}"]`)
  if ((await link.getAttribute('aria-current')) !== 'page') await link.click()
  await expect(link).toHaveAttribute('aria-current', 'page')
}

/** The song is open and so is its phase. On a phone its row gives way to the detail. */
export async function shownInItsPhase(page: Page, title: string) {
  const card = page.locator('[data-phase-card]').filter({ has: openButton(page, title).or(detailOf(page, title)) })
  // On a phone the deck has its own head, with the cross, where the button of the phase was.
  await expect(card.locator('[data-deck-head], [data-phase-head][aria-expanded="true"]')).toBeVisible()
  await expect(detailOf(page, title)).toBeVisible()
}

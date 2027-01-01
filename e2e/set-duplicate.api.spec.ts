// Acceptance criteria of duplicating a set, through the API of the production build.
import { request as playwright, type APIRequestContext } from '@playwright/test'
import { WEB } from './env'
import { expect, origin, signIn, spotifyMode, sql, test } from './helpers'
import { enter, invite } from './invitations'
import { generations, regenerate } from './set-alternatives'
import { createSet, edit, entries, flatten, makeGap, read, type SetDetail } from './set-edit'
import { askExport, tracker, uris } from './set-export'

const duplicate = (request: APIRequestContext, id: string, headers: Record<string, string> = origin) =>
  request.post(`${WEB}/api/sets/${id}/duplicate`, { headers })

async function copy(request: APIRequestContext, id: string) {
  const response = await duplicate(request, id)
  expect(response.status(), await response.text()).toBe(201)
  return ((await response.json()) as { id: string }).id
}

/** What the criteria compare: duration and phases with their songs in order, without the IDs. */
const content = (set: SetDetail) => ({
  duration: set.duration,
  phases: set.phases.map((p) => ({
    key: p.key,
    minutes: p.minutes,
    entries: p.entries.map((e) => ({ type: e.type, title: e.title, bpm: e.bpm, pinned: e.pinned })),
  })),
})

const list = async (request: APIRequestContext) =>
  ((await (await request.get(`${WEB}/api/sets`)).json()) as { sets: { id: string; name: string; duration: number }[] }).sets
const nameOf = async (request: APIRequestContext, id: string) => (await list(request)).find((s) => s.id === id)?.name

/** A set with a removed song, a moved one, a pinned one and a gap. */
async function edited(request: APIRequestContext) {
  await signIn(request)
  const id = await createSet(request)
  await flatten(id)
  await makeGap(id, 7)
  let set = await read(request, id)
  set = await edit(request, id, set.phases[0]!.entries[0]!.id, { pinned: true })
  set = await edit(request, id, set.phases[0]!.entries[2]!.id, { move: { phase: 3, index: 1 } })
  await edit(request, id, set.phases[1]!.entries[1]!.id, { removed: true })
  return id
}

test('1: the copy has the same songs, order, phases and visible duration, with a numbered name', async ({ request }) => {
  const id = await edited(request)
  const source = await read(request, id)
  expect(source.duration).toBe(56)
  expect(entries(source).filter((e) => e.type === 'gap')).toHaveLength(1)

  const made = await copy(request, id)
  expect(made).not.toBe(id)
  expect(content(await read(request, made))).toEqual(content(source))
  expect((await list(request)).map((s) => s.duration)).toEqual([56, 56])
  expect(await nameOf(request, made)).toBe('Viernes en casa (2)')
  expect(await nameOf(request, await copy(request, id))).toBe('Viernes en casa (3)')
  // A copy of a copy is still numbered and repeats no name.
  await copy(request, made)
  const names = (await list(request)).map((s) => s.name)
  expect(names).toHaveLength(4)
  expect(new Set(names).size).toBe(4)
  for (const name of names.filter((n) => n !== 'Viernes en casa')) expect(name).toMatch(/\(\d+\)$/)
})

test('1: with a name as long as allowed, the copies are still numbered, different and within the limit', async ({ request }) => {
  await signIn(request)
  const long = 'Una sesión con el nombre más largo que se puede escribir hoy'.padEnd(60, '!')
  expect(long).toHaveLength(60)
  const id = await createSet(request, { name: long })
  const made = [await copy(request, id), await copy(request, id)]
  for (const [i, set] of made.entries()) {
    const name = (await nameOf(request, set))!
    expect(name.endsWith(` (${i + 2})`), name).toBe(true)
    expect(name.length).toBeLessThanOrEqual(60)
    // Its own name must be accepted back by the app.
    const renamed = await request.patch(`${WEB}/api/sets/${set}`, { headers: origin, data: { name } })
    expect(renamed.ok(), await renamed.text()).toBe(true)
  }
})

test('2: editing, regenerating, renaming or deleting one does not change the other', async ({ request }) => {
  const id = await edited(request)
  const source = await read(request, id)
  const made = await copy(request, id)

  const copied = await read(request, made)
  await edit(request, made, copied.phases[0]!.entries[0]!.id, { removed: true })
  const again = await read(request, made)
  expect((await regenerate(request, made, { revision: again.revision })).status()).toBe(200)
  expect((await request.patch(`${WEB}/api/sets/${made}`, { headers: origin, data: { name: 'Otra cosa' } })).ok()).toBe(true)
  expect(await read(request, id)).toEqual(source)
  expect(await nameOf(request, id)).toBe('Viernes en casa')

  const before = await read(request, made)
  await edit(request, id, source.phases[0]!.entries[0]!.id, { pinned: false })
  await edit(request, id, source.phases[0]!.entries[0]!.id, { removed: true })
  expect(await read(request, made)).toEqual(before)

  expect((await request.delete(`${WEB}/api/sets/${id}`, { headers: origin })).status()).toBe(204)
  expect(await read(request, made)).toEqual(before)
  const second = await copy(request, made)
  expect((await request.delete(`${WEB}/api/sets/${second}`, { headers: origin })).status()).toBe(204)
  expect(await read(request, made)).toEqual(before)
})

test('2: the copy of an exported set has no playlist: exporting it makes a new one', async ({ request }) => {
  const playlists = await tracker()
  await signIn(request)
  const id = await createSet(request)
  expect((await askExport(request, id)).status()).toBe(200)
  const original = (await playlists())[0]!
  const made = await copy(request, id)
  expect(await playlists()).toHaveLength(1)
  expect(await sql(`select * from exports where set_id = '${made}'`)).toEqual([])
  // No confirmation of an update is asked: there is nothing to update.
  const response = await askExport(request, made)
  expect(response.status(), await response.text()).toBe(200)
  const all = await playlists()
  expect(all).toHaveLength(2)
  expect(all.find((p) => p.id === original.id)).toEqual(original)
  expect(all.find((p) => p.id !== original.id)!.uris).toEqual(await uris(made))
})

test('3: duplicating leaves the generation quota as it was, also when it is used up', async ({ request }) => {
  await signIn(request)
  const id = await createSet(request, { allowRepeated: true })
  expect(await generations()).toBe(1)
  await copy(request, id)
  expect(await generations()).toBe(1)
  // The other 19 generations of the day.
  for (let n = 2; n <= 20; n++) {
    const response = await regenerate(request, id, { revision: (await read(request, id)).revision })
    expect(response.status(), `generation ${n}: ${await response.text()}`).toBe(200)
  }
  const create = () =>
    request.post(`${WEB}/api/sets`, { headers: origin, data: { profile: 'house', duration: 60, bpm: 126, name: 'Una más' } })
  expect((await create()).status()).toBe(429)
  await copy(request, id)
  expect(await generations()).toBe(20)
  expect((await create()).status()).toBe(429)
})

test('4: another person, a set that is not there, no session and another origin get nothing', async ({ request }) => {
  await signIn(request)
  const id = await createSet(request)
  const friend = await playwright.newContext()
  const invitation = await invite(request)
  await spotifyMode({ user: 'guest-id' })
  await enter(friend, invitation.code)
  // The friend is signed in: the 404 is about whose the set is.
  expect((await friend.get(`${WEB}/api/sets`)).status()).toBe(200)

  expect((await duplicate(friend, id)).status()).toBe(404)
  expect((await duplicate(request, '00000000-0000-4000-8000-000000000000')).status()).toBe(404)
  expect((await duplicate(request, 'not-an-id')).status()).toBe(404)
  const nobody = await playwright.newContext()
  expect((await duplicate(nobody, id)).status()).toBe(401)
  expect((await duplicate(request, id, { origin: 'https://example.com' })).status()).toBe(403)
  expect(Number((await sql('select count(*) as n from sets'))[0]!.n)).toBe(1)
  expect((await (await friend.get(`${WEB}/api/sets`)).json()) as unknown).toEqual({ sets: [] })
  await friend.dispose()
  await nobody.dispose()
})

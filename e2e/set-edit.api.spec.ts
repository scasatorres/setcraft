// Acceptance criteria of slice 4a (pin, remove, move), through the API.
import { request as playwright, type APIRequestContext } from '@playwright/test'
import { WEB } from './env'
import { expect, origin, signIn, spotifyMode, sql, test } from './helpers'
import { enter, invite } from './invitations'
import { change, createSet, edit, entries, flatten, ids, makeGap, patch, read, warned } from './set-edit'

async function setUp(request: APIRequestContext) {
  await signIn(request)
  const id = await createSet(request)
  await flatten(id)
  const set = await read(request, id)
  expect(entries(set)).toHaveLength(15)
  return { id, set }
}
const shown = (set: object) => ({ ...set, revision: 0 })

test('1: pinning and unpinning last over new reads, and travel with the song when it moves', async ({ request }) => {
  const { id, set } = await setUp(request)
  const entry = set.phases[0]!.entries[1]!
  expect(entries(set).filter((e) => e.pinned)).toEqual([])
  await edit(request, id, entry.id, { pinned: true })
  expect(entries(await read(request, id)).filter((e) => e.pinned).map((e) => e.id)).toEqual([entry.id])
  await edit(request, id, entry.id, { move: { phase: 2, index: 0 } })
  const moved = await read(request, id)
  expect(moved.phases[2]!.entries[0]).toMatchObject({ id: entry.id, title: entry.title, pinned: true })
  await edit(request, id, entry.id, { pinned: false })
  expect(entries(await read(request, id)).filter((e) => e.pinned)).toEqual([])
})

test('2: removing shortens the set and recalculates, and undoing puts it back where it was', async ({ request }) => {
  const { id } = await setUp(request)
  await change(id, 1, 'bpm = 132')
  const before = await read(request, id)
  expect(warned(before)).toEqual([1, 2])
  expect(before.duration).toBe(60)
  const gone = entries(before)[1]!
  await edit(request, id, gone.id, { pinned: true })
  const pinned = await read(request, id)

  const after = await edit(request, id, gone.id, { removed: true })
  expect(entries(after)).toHaveLength(14)
  expect(entries(after).map((e) => e.id)).not.toContain(gone.id)
  expect(warned(after)).toEqual([])
  expect(entries(after)[1]!.transition?.percent).toBe(0)
  expect([after.duration, after.askedDuration]).toEqual([56, 60])
  expect(after.phases[0]!.minutes).toBe(before.phases[0]!.minutes - 4)
  expect(after.phases.slice(1).map((p) => p.minutes)).toEqual(before.phases.slice(1).map((p) => p.minutes))
  const list = (await (await request.get(`${WEB}/api/sets`)).json()) as { sets: { duration: number; phases: { minutes: number }[] }[] }
  expect(list.sets[0]!.duration).toBe(56)
  expect(list.sets[0]!.phases.map((p) => p.minutes)).toEqual(after.phases.map((p) => p.minutes))

  expect(shown(await edit(request, id, gone.id, { removed: false }))).toEqual(shown(pinned))
})

test('2: a gap can be removed and brought back, but not pinned', async ({ request }) => {
  const { id } = await setUp(request)
  await makeGap(id, 4)
  const before = await read(request, id)
  const gap = entries(before)[4]!
  expect(gap.type).toBe('gap')
  const refused = await patch(request, id, gap.id, { revision: before.revision, pinned: true })
  expect(refused.status()).toBe(400)
  expect(await read(request, id)).toEqual(before)
  const after = await edit(request, id, gap.id, { removed: true })
  expect([entries(after).length, after.duration]).toEqual([14, 56])
  expect(entries(after).filter((e) => e.type === 'gap')).toEqual([])
  expect(shown(await edit(request, id, gap.id, { removed: false }))).toEqual(shown(before))
})

test('2: a removed song comes back to its phase after others were moved', async ({ request }) => {
  const { id, set } = await setUp(request)
  const [a, b, c] = set.phases[0]!.entries.map((e) => e.id) as [string, string, string]
  await edit(request, id, b, { removed: true })
  await edit(request, id, c, { move: { phase: 0, index: 0 } })
  const back = await edit(request, id, b, { removed: false })
  // Which spot it takes among reordered neighbours is not settled by the criteria: phase and no loss are.
  expect(back.phases[0]!.entries.map((e) => e.id).sort()).toEqual([a, b, c].sort())
  expect(back.phases[0]!.entries).toHaveLength(3)
  expect(entries(back)).toHaveLength(15)
  expect(new Set(entries(back).map((e) => e.id)).size).toBe(15)
})

test('3: moving places it where asked, within a phase and across, and recalculates', async ({ request }) => {
  const { id } = await setUp(request)
  await change(id, 1, 'bpm = 132')
  const before = await read(request, id)
  const [p0, p1] = ids(before) as [string[], string[]]
  const moved = p0[1]!
  expect(warned(before)).toEqual([1, 2])

  const down = await edit(request, id, moved, { move: { phase: 0, index: 2 } })
  expect(ids(down)[0]).toEqual([p0[0], p0[2], moved])
  expect(warned(down)).toEqual([2, 3])

  const across = await edit(request, id, moved, { move: { phase: 1, index: 1 } })
  expect(ids(across)[0]).toEqual([p0[0], p0[2]])
  expect(ids(across)[1]).toEqual([p1[0], moved, ...p1.slice(1)])
  expect(warned(across)).toEqual([3, 4])
  expect(across.duration).toBe(60)
  expect(across.phases[0]!.minutes).toBe(before.phases[0]!.minutes - 4)
  expect(across.phases[1]!.minutes).toBe(before.phases[1]!.minutes + 4)
  expect(await read(request, id)).toEqual(across)

  // Back by hand it stays pinned; taking the move back, with the mark it had, is as before.
  const home = await edit(request, id, moved, { move: { phase: 0, index: 1 } })
  expect(entries(home).filter((e) => e.pinned).map((e) => e.id)).toEqual([moved])
  const undone = await edit(request, id, moved, { move: { phase: 0, index: 1, pinned: false } })
  expect(shown(undone)).toEqual(shown(before))
})

test('14: a move to the place it already has pins nothing and keeps the mark it had', async ({ request }) => {
  const { id, set } = await setUp(request)
  const [a, b] = set.phases[0]!.entries.map((e) => e.id) as [string, string]
  const same = await edit(request, id, b, { move: { phase: 0, index: 1 } })
  expect(entries(same).filter((e) => e.pinned)).toEqual([])
  await edit(request, id, a, { pinned: true })
  const kept = await edit(request, id, a, { move: { phase: 0, index: 0 } })
  expect(entries(kept).filter((e) => e.pinned).map((e) => e.id)).toEqual([a])
  for (const move of [{ phase: 1, index: 0, pinned: 'no' }, { phase: 1, index: 0, pinned: null }]) {
    expect((await patch(request, id, b, { revision: kept.revision, move })).status(), JSON.stringify(move)).toBe(400)
  }
  expect(await read(request, id)).toEqual(kept)
})

test('3: an emptied phase takes songs again, and every song can be removed and brought back', async ({ request }) => {
  const { id, set } = await setUp(request)
  const last = set.phases.at(-1)!
  const phase = set.phases.length - 1
  for (const e of last.entries) await edit(request, id, e.id, { removed: true })
  const empty = await read(request, id)
  expect(empty.phases[phase]).toMatchObject({ entries: [], minutes: 0 })
  const first = empty.phases[0]!.entries[0]!.id
  const filled = await edit(request, id, first, { move: { phase, index: 0 } })
  expect(ids(filled)[phase]).toEqual([first])

  for (const e of entries(filled)) await edit(request, id, e.id, { removed: true })
  const none = await read(request, id)
  expect(entries(none)).toEqual([])
  expect(none.duration).toBe(0)
  expect((await request.get(`${WEB}/api/sets`)).status()).toBe(200)
  const one = await edit(request, id, first, { removed: false })
  expect(entries(one).map((e) => e.id)).toEqual([first])
  expect(one.duration).toBe(4)
})

test('4: a stale revision is 409 and changes nothing, for every kind of change', async ({ request }) => {
  const { id, set } = await setUp(request)
  const [a, b] = set.phases[0]!.entries.map((e) => e.id) as [string, string]
  await edit(request, id, a, { pinned: true })
  const now = await read(request, id)
  for (const data of [{ pinned: false }, { removed: true }, { removed: false }, { move: { phase: 1, index: 0 } }]) {
    for (const revision of [set.revision, now.revision + 1]) {
      const response = await patch(request, id, b, { revision, ...data })
      expect(response.status(), JSON.stringify({ revision, ...data })).toBe(409)
    }
  }
  expect(await read(request, id)).toEqual(now)
})

test('4: of two edits made at once over the same revision only one is made', async ({ request }) => {
  const { id, set } = await setUp(request)
  const [a, b, c] = set.phases[0]!.entries.map((e) => e.id) as [string, string, string]
  const changes: [string, object][] = [[a, { removed: true }], [b, { move: { phase: 1, index: 0 } }], [c, { pinned: true }]]
  const answers = await Promise.all(changes.map(([e, data]) => patch(request, id, e, { revision: set.revision, ...data })))
  expect(answers.map((r) => r.status()).sort()).toEqual([200, 409, 409])
  expect((await read(request, id)).revision).toBe(set.revision + 1)
})

test("4: another person's set is 404 and stays as it was; their entries cannot be reached through one's own", async ({ request }) => {
  const { id, set } = await setUp(request)
  const entry = entries(set)[0]!.id
  const { code } = await invite(request)
  const other = await playwright.newContext()
  await spotifyMode({ user: 'guest-id' })
  await enter(other, code)
  expect((await other.get(`${WEB}/api/sets`)).status()).toBe(200)
  const theirs = await createSet(other)

  for (const data of [{ pinned: true }, { removed: true }, { removed: false }, { move: { phase: 1, index: 0 } }]) {
    for (const revision of [set.revision, 99]) {
      const response = await patch(other, id, entry, { revision, ...data })
      expect(response.status(), JSON.stringify({ revision, ...data })).toBe(404)
    }
    const crossed = await patch(other, theirs, entry, { revision: (await read(other, theirs)).revision, ...data })
    expect(crossed.status(), `through own set ${JSON.stringify(data)}`).toBe(404)
  }
  expect((await other.get(`${WEB}/api/sets/${id}`)).status()).toBe(404)
  expect(await read(request, id)).toEqual(set)
  expect((await read(other, theirs)).revision).toBe(0)
  await other.dispose()
})

test('4: unknown set or entry is 404, no session 401, another origin refused, and bad bodies 400', async ({ request }) => {
  const { id, set } = await setUp(request)
  const entry = entries(set)[0]!.id
  const unknown = '00000000-0000-4000-8000-000000000000'
  const ok = { revision: set.revision, pinned: true }
  for (const [s, e] of [[unknown, entry], [id, unknown], ['nope', entry], [id, 'nope']] as const) {
    expect((await patch(request, s, e, ok)).status(), `${s} ${e}`).toBe(404)
  }
  const anonymous = await playwright.newContext()
  expect((await patch(anonymous, id, entry, ok)).status()).toBe(401)
  await anonymous.dispose()
  const url = `${WEB}/api/sets/${id}/entries/${entry}`
  expect((await request.patch(url, { headers: { origin: 'https://evil.example.com' }, data: ok })).status()).toBe(403)

  const bad: object[] = [
    {},
    { pinned: true },
    { revision: set.revision },
    { revision: '0', pinned: true },
    { revision: -1, pinned: true },
    { revision: 0.5, pinned: true },
    { ...ok, pinned: 'true' },
    { ...ok, removed: true },
    { ...ok, extra: 1 },
    { revision: set.revision, move: { phase: 5, index: 0 } },
    { revision: set.revision, move: { phase: -1, index: 0 } },
    { revision: set.revision, move: { phase: 0, index: -1 } },
    { revision: set.revision, move: { phase: 0, index: 1.5 } },
    { revision: set.revision, move: { phase: 0 } },
  ]
  for (const data of bad) {
    expect((await request.patch(url, { headers: origin, data })).status(), JSON.stringify(data)).toBe(400)
  }
  for (const data of ['nope{', 'null', '[]']) {
    const response = await request.patch(url, { headers: { ...origin, 'content-type': 'application/json' }, data })
    expect(response.status(), data).toBe(400)
  }
  expect(await read(request, id)).toEqual(set)
  // An index past the end is never a server error, and never loses or repeats a song.
  const far = await patch(request, id, entry, { revision: set.revision, move: { phase: 0, index: 9999 } })
  expect(far.status()).toBeLessThan(500)
  expect(new Set(entries(await read(request, id)).map((e) => e.id)).size).toBe(15)
  expect(Number((await sql(`select count(*) as n from set_tracks where set_id = '${id}'`))[0]!.n)).toBe(15)
})

// Acceptance criteria of voting songs, through the API of the production build.
import { request as playwright } from '@playwright/test'
import { WEB } from './env'
import { count, expect, origin, signIn, spotifyMode, sql, test } from './helpers'
import { enter, invite, ownerApi } from './invitations'
import { songs } from './set-bans'
import { createSet, read, type SetDetail } from './set-edit'

const put = (request: Parameters<typeof read>[0], track: string, value: number, headers: Record<string, string> = origin) =>
  request.put(`${WEB}/api/votes/${track}`, { headers, data: { value } })
const listed = async (request: Parameters<typeof read>[0]) =>
  ((await (await request.get(`${WEB}/api/votes`)).json()) as { votes: { trackId: string; value: number }[] }).votes
const votesIn = (set: SetDetail) =>
  set.phases.flatMap((p) => p.entries).map((e) => (e as unknown as { vote?: number | null }).vote ?? null)

test('4 and 5: a vote is of one person, edits no set, and goes away with their account', async ({ request }) => {
  await signIn(request)
  const id = await createSet(request)
  const track = (await songs(id))[0]!.track!
  const before = await read(request, id)

  const owner = await ownerApi()
  const { code } = await invite(owner, 'Lucía')
  const friend = await playwright.newContext()
  await spotifyMode({ user: 'friend-id' })
  expect(await enter(friend, code)).not.toContain('estado=')
  const theirs = await createSet(friend)
  await sql(`update set_tracks set track_id = '${track}' where id = '${(await songs(theirs))[0]!.entry}'`)

  expect((await put(request, track, 1)).status()).toBe(204)
  expect((await put(request, track, 1, {})).status(), 'without Origin').toBe(403)
  const after = await read(request, id)
  expect(after.revision).toBe(before.revision)
  expect(votesIn(after)[0]).toBe(1)
  expect(votesIn(after).slice(1).every((v) => v === null)).toBe(true)
  expect(votesIn(await read(friend, theirs))[0]).toBeNull()
  expect(await listed(friend)).toEqual([])

  expect((await put(friend, track, -1)).status()).toBe(204)
  expect(await listed(request)).toMatchObject([{ trackId: track, value: 1 }])
  expect(await count('track_votes')).toBe(2)

  const gone = await friend.delete(`${WEB}/api/me`, { headers: origin })
  expect(gone.ok(), await gone.text()).toBe(true)
  expect(await count('track_votes')).toBe(1)
  expect(await listed(request)).toMatchObject([{ trackId: track, value: 1 }])
  const mine = await request.delete(`${WEB}/api/me`, { headers: origin })
  expect(mine.ok(), await mine.text()).toBe(true)
  expect(await count('track_votes')).toBe(0)
  await friend.dispose()
  await owner.dispose()
})

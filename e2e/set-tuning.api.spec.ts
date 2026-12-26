// Acceptance criteria of slice 3d (tuning a set), through the API.
import type { APIRequestContext } from '@playwright/test'
import { WEB } from './env'
import { count, expect, origin, signIn, sql, test } from './helpers'

test.beforeEach(async () => {
  await sql('delete from sets')
})

const post = (request: APIRequestContext, over: object = {}) =>
  request.post(`${WEB}/api/sets`, { headers: origin, data: { profile: 'house', duration: 60, bpm: 126, name: 'Prueba', ...over } })

interface Entry { type: 'track' | 'gap'; title?: string; url?: string; bpm?: number | null; transition?: { percent: number | null } | null }
interface Set { trackMinutes: number; phases: { key: string; minutes: number; bpmFrom: number; bpmTo: number; entries: Entry[] }[] }

async function make(request: APIRequestContext, over: object = {}) {
  const response = await post(request, over)
  expect(response.status(), await response.text()).toBe(201)
  const { id } = (await response.json()) as { id: string }
  return (await (await request.get(`${WEB}/api/sets/${id}`)).json()) as Set
}
const entries = (set: Set) => set.phases.flatMap((p) => p.entries)
const urls = (set: Set) => entries(set).flatMap((e) => (e.type === 'track' ? [e.url!] : []))
const counts = (set: Set) => Object.fromEntries(set.phases.map((p) => [p.key, p.entries.length]))

function keepsLimits(set: Set) {
  expect(new globalThis.Set(urls(set)).size, 'no song twice in a set').toBe(urls(set).length)
  for (const e of entries(set)) expect(Math.abs(e.transition?.percent ?? 0)).toBeLessThanOrEqual(6)
}

test('a client that sends none of the new fields gets the profile as it was', async ({ request }) => {
  await signIn(request)
  const set = await make(request)
  expect(set.trackMinutes).toBe(4)
  expect(set.phases.map((p) => p.key)).toEqual(['warm', 'rise', 'known', 'peak', 'close'])
  expect(set.phases.map((p) => [p.bpmFrom, p.bpmTo])).toEqual([[121, 123], [123, 126], [125, 127], [126, 129], [128, 122]])
  expect(entries(set)).toHaveLength(15)
  keepsLimits(set)
})

test('1: the time of a removed phase is spread in proportion, and one phase is enough', async ({ request }) => {
  await signIn(request)
  // 40 tracks, so that 25 / 25 / 37.5 / 12.5 % is 10 / 10 / 15 / 5.
  const set = await make(request, { duration: 160, phases: ['warm', 'rise', 'peak', 'close'].map((key) => ({ key })) })
  const n = counts(set)
  expect(Object.keys(n)).toEqual(['warm', 'rise', 'peak', 'close'])
  expect(entries(set)).toHaveLength(40)
  expect([n.warm, n.rise]).toEqual([10, 10])
  // Whole percents (38 / 12) move at most one track between these two.
  expect(n.peak! + n.close!).toBe(20)
  expect(Math.abs(n.peak! - 15)).toBeLessThanOrEqual(1)

  const only = await make(request, { phases: [{ key: 'peak' }] })
  expect(counts(only)).toEqual({ peak: 15 })
  expect((await post(request, { phases: [] })).status()).toBe(400)
})

test('2: minutes per song, shares and phase BPM are reflected', async ({ request }) => {
  await signIn(request)
  const set = await make(request, {
    trackMinutes: 5,
    phases: [
      { key: 'warm', share: 50, bpm: { from: 120, to: 122 } },
      { key: 'peak', share: 25, bpm: { from: 130, to: 132 } },
      { key: 'close', share: 25, bpm: { from: 70, to: 70 } },
    ],
  })
  expect(set.trackMinutes).toBe(5)
  expect(counts(set)).toEqual({ warm: 6, peak: 3, close: 3 })
  expect(set.phases.map((p) => [p.bpmFrom, p.bpmTo])).toEqual([[120, 122], [130, 132], [70, 70]])
  // No track of the catalog is near 70 BPM: only a gap, or a track without BPM data.
  for (const e of set.phases[2]!.entries) expect(e.type === 'gap' || e.bpm === null, JSON.stringify(e)).toBe(true)
  expect(set.phases[2]!.entries.some((e) => e.type === 'gap')).toBe(true)
  keepsLimits(set)

  // 7.5 minutes a song, 60 minutes: 8 songs.
  expect(entries(await make(request, { trackMinutes: 7.5 }))).toHaveLength(8)
})

test('2: global and phase popularity change which songs are chosen', async ({ request }) => {
  await signIn(request)
  await make(request)
  await sql('delete from sets; update tracks set popularity = least(100, popularity * 100 / 29)')
  const popularity = new Map(
    (await sql('select spotify_id, popularity from tracks')).map((r) => [String(r.spotify_id), Number(r.popularity)]),
  )
  const mean = (list: Entry[]) => {
    const values = list.flatMap((e) => (e.type === 'track' ? [popularity.get(e.url!.split('/').at(-1)!)!] : []))
    expect(values.length).toBeGreaterThan(2)
    return values.reduce((a, b) => a + b, 0) / values.length
  }
  const low = await make(request, { popularity: 0, allowRepeated: true })
  const high = await make(request, { popularity: 100, allowRepeated: true })
  expect(mean(entries(high)) - mean(entries(low))).toBeGreaterThan(20)

  const bpm = { from: 126, to: 126 }
  const two = await make(request, {
    allowRepeated: true,
    phases: [{ key: 'warm', share: 50, bpm, popularity: 0 }, { key: 'peak', share: 50, bpm, popularity: 100 }],
  })
  expect(mean(two.phases[1]!.entries) - mean(two.phases[0]!.entries)).toBeGreaterThan(20)
})

test('3: without repeats no song of another set comes again; with them it can', async ({ request }) => {
  await signIn(request)
  const first = await make(request)
  const used = urls(first)
  expect(used.length).toBeGreaterThan(5)
  // The catalog is left with the songs of the first set only.
  await sql(`delete from tracks where spotify_id not in (${used.map((u) => `'${u.split('/').at(-1)}'`).join(',')})`)

  for (const over of [{}, { allowRepeated: false }]) {
    const none = await make(request, over)
    expect(urls(none)).toEqual([])
    expect(entries(none)).toHaveLength(15)
  }
  const again = await make(request, { allowRepeated: true })
  expect(urls(again).length).toBeGreaterThan(5)
  for (const url of urls(again)) expect(used).toContain(url)
  keepsLimits(again)
})

const invalid: [string, object][] = [
  ['popularity -1', { popularity: -1 }],
  ['popularity 101', { popularity: 101 }],
  ['popularity 50.5', { popularity: 50.5 }],
  ['popularity as text', { popularity: '50' }],
  ['popularity null', { popularity: null }],
  ['trackMinutes 1.9', { trackMinutes: 1.9 }],
  ['trackMinutes 10.1', { trackMinutes: 10.1 }],
  ['trackMinutes 0', { trackMinutes: 0 }],
  ['phases as object', { phases: {} }],
  ['unknown phase', { phases: [{ key: 'drop' }] }],
  ['phase of another profile', { profile: 'techno', phases: [{ key: 'known' }] }],
  ['phase twice', { phases: [{ key: 'warm' }, { key: 'warm' }] }],
  ['some shares only', { phases: [{ key: 'warm', share: 100 }, { key: 'peak' }] }],
  ['shares adding 99', { phases: [{ key: 'warm', share: 49 }, { key: 'peak', share: 50 }] }],
  ['share 0', { phases: [{ key: 'warm', share: 0 }, { key: 'peak', share: 100 }] }],
  ['phase BPM 69', { phases: [{ key: 'warm', bpm: { from: 69, to: 120 } }] }],
  ['phase BPM 191', { phases: [{ key: 'warm', bpm: { from: 120, to: 191 } }] }],
  ['phase BPM half', { phases: [{ key: 'warm', bpm: { from: 120 } }] }],
  ['phase popularity 101', { phases: [{ key: 'warm', popularity: 101 }] }],
  ['allowRepeated as text', { allowRepeated: 'false' }],
  ['fewer songs than phases', { duration: 20, trackMinutes: 10 }],
]

test('2: invalid values are refused, with no set made and nothing counted', async ({ request }) => {
  await signIn(request)
  for (const [name, over] of invalid) {
    const response = await post(request, over)
    expect.soft(response.status(), name).toBe(400)
  }
  expect(await count('sets')).toBe(0)
  expect(await count("usage_counters where key like 'generation:%'")).toBe(0)
})

test('the limits themselves are accepted, and 20 sets a day still holds with the new settings', async ({ request }) => {
  await signIn(request)
  const edge = [
    { popularity: 0, trackMinutes: 2, allowRepeated: true },
    { popularity: 100, trackMinutes: 10, duration: 50 },
    { phases: [{ key: 'warm', share: 1, bpm: { from: 70, to: 190 }, popularity: 0 }, { key: 'peak', share: 99, popularity: 100 }] },
  ]
  for (const over of edge) keepsLimits(await make(request, over))
  // A share of 1 % still takes a song.
  expect(counts(await make(request, edge[2])).warm).toBe(1)
  for (let i = 4; i < 20; i++) expect((await post(request, { allowRepeated: true })).status()).toBe(201)
  expect((await post(request, { allowRepeated: true, trackMinutes: 6 })).status()).toBe(429)
  expect(await count('sets')).toBe(20)
})

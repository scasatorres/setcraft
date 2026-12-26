// Steps shared by the set editing tests (slice 4a).
import type { APIRequestContext } from '@playwright/test'
import { WEB } from './env'
import { expect, origin, sql } from './helpers'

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

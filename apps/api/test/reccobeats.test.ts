import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { loadConfig } from '../src/config'
import { reccoBeats } from '../src/modules/catalog'

let server: Server
let base: string
let received: string[]
let reply: (path: string) => { status?: number; body?: unknown; headers?: Record<string, string> }
let running = 0
let most = 0

beforeAll(async () => {
  server = createServer((request, response) => {
    received.push(request.url!)
    most = Math.max(most, ++running)
    const { status = 200, body = {}, headers = {} } = reply(request.url!)
    setTimeout(() => {
      running--
      response.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body))
    }, 10)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`
})
afterAll(() => {
  server.close()
})
beforeEach(() => {
  received = []
  most = 0
})

const within = (ms: number) => ({ signal: AbortSignal.timeout(ms), at: Date.now() + ms })
const signal = () => within(5000)
const artist = (spotifyId: string, name: string) => ({
  id: `uuid-${spotifyId}`,
  name,
  href: `https://open.spotify.com/artist/${spotifyId}`,
})
const link = (id: string) => `https://open.spotify.com/track/${id}`

describe('ReccoBeats adapter', () => {
  it('asks for artists by Spotify ID, in batches of 40', async () => {
    reply = () => ({ body: { content: [artist('abc', 'FISHER'), { id: 'x', name: 'No link' }] } })
    const ids = Array.from({ length: 41 }, (_, i) => `id${i}`)

    const found = await reccoBeats(base).artists(ids, signal())

    expect(received).toHaveLength(2)
    expect(received[1]).toBe('/v1/artist?ids=id40')
    expect(found[0]).toEqual({ spotifyId: 'abc', sourceId: 'uuid-abc', name: 'FISHER' })
    expect(found).toHaveLength(2)
  })

  it('reads two pages of tracks and leaves out the incomplete ones', async () => {
    reply = (path) => ({
      body: {
        totalPages: 7,
        content: [
          {
            trackTitle: `Song ${path.at(-1)}`,
            href: `${link(`t${path.at(-1)}`)}?si=abc`,
            artists: [artist('abc', 'One'), { name: 'No link' }],
            isrc: null,
            popularity: 20,
          },
          { trackTitle: 'No link', artists: [] },
        ],
      },
    })

    const tracks = await reccoBeats(base).tracks('uuid-abc', signal())

    expect(received).toEqual([
      '/v1/artist/uuid-abc/track?size=50&page=0',
      '/v1/artist/uuid-abc/track?size=50&page=1',
    ])
    expect(tracks.map((t) => t.spotifyId)).toEqual(['t0', 't1'])
    expect(tracks[0]).toEqual({
      spotifyId: 't0',
      title: 'Song 0',
      isrc: null,
      durationMs: null,
      popularity: 20,
      artists: [{ spotifyId: 'abc', name: 'One' }],
    })
  })

  it('reads a null tempo and an unknown key as no data', async () => {
    reply = () => ({
      body: {
        content: [
          { href: link('a'), tempo: null, key: -1, mode: 0, energy: 0.5 },
          { href: link('b'), tempo: 126.02, key: 9, mode: 0 },
          { tempo: 120 },
        ],
      },
    })

    const features = await reccoBeats(base).features(['a', 'b', 'c'], signal())

    expect(features.get('a')).toEqual({ bpm: null, key: null, mode: 0, energy: 0.5 })
    expect(features.get('b')).toEqual({ bpm: 126.02, key: 9, mode: 0, energy: null })
    expect(features.has('c')).toBe(false)
  })

  it.each([
    ['a full batch comes back empty', 41, 'id40'],
    ['every batch comes back empty', 2, undefined],
  ])('fails when %s', async (_, count, onlyWith) => {
    reply = (path) => ({
      body: { content: onlyWith && path.includes(onlyWith) ? [{ href: link('id40'), tempo: 120 }] : [] },
    })
    const ids = Array.from({ length: count }, (_, i) => `id${i}`)

    await expect(reccoBeats(base).features(ids, signal())).rejects.toThrow('came back empty')
  })

  it('keeps the rest when only the last, shorter batch has no data', async () => {
    reply = (path) => ({
      body: { content: path.includes('id40') ? [] : [{ href: link('id0'), tempo: 120 }] },
    })
    const ids = Array.from({ length: 41 }, (_, i) => `id${i}`)

    const features = await reccoBeats(base).features(ids, signal())

    expect([...features.keys()]).toEqual(['id0'])
  })

  it('waits what a 429 asks for and tries again', async () => {
    let calls = 0
    reply = () =>
      ++calls === 1 ? { status: 429, headers: { 'retry-after': '1' } } : { body: { content: [] } }
    const started = Date.now()

    await reccoBeats(base).artists(['a'], signal())

    expect(calls).toBe(2)
    expect(Date.now() - started).toBeGreaterThanOrEqual(950)
  })

  it('gives up at once when a 429 asks to wait past the deadline', async () => {
    reply = () => ({ status: 429, headers: { 'retry-after': '20' } })
    const source = reccoBeats(base)
    const started = Date.now()

    await expect(source.artists(['a'], within(10_000))).rejects.toThrow('past the deadline')
    // Nor is it asked again while it wants quiet.
    await expect(source.artists(['b'], within(10_000))).rejects.toThrow('past the deadline')

    expect(Date.now() - started).toBeLessThan(2000)
    expect(received).toHaveLength(1)
  })

  it.each([
    ['an error', { status: 500 }],
    ['an answer without content', { body: { error: 'x' } }],
  ])('fails on %s', async (_name, answer) => {
    reply = () => answer

    await expect(reccoBeats(base).artists(['a'], signal())).rejects.toThrow()
  })

  it('makes at most two requests at once', async () => {
    reply = () => ({ body: { content: [] } })
    const source = reccoBeats(base)

    await Promise.all(Array.from({ length: 6 }, () => source.artists(['a'], signal())))

    expect(most).toBe(2)
  })
})

describe('ReccoBeats address', () => {
  const load = (url: string) =>
    loadConfig({ DATABASE_URL: 'postgres://x@127.0.0.1/x', RECCOBEATS_URL: url }).RECCOBEATS_URL

  it('can only be replaced by a local one', () => {
    // Unset: the app then calls the real one.
    expect(load('')).toBeUndefined()
    expect(load('http://127.0.0.1:4181/v1/')).toBe('http://127.0.0.1:4181/v1')
    expect(() => load('https://evil.example/v1')).toThrow('RECCOBEATS_URL')
  })
})

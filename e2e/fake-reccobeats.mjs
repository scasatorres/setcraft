// Fake ReccoBeats for the browser tests: any artist exists, with 30 tracks, but for
// those whose ID starts with `Empty`, which have none.
// POST /_mode with {"down":true} makes it fail; any other body brings it back. Only for
// the lookup of tracks by ID: `renamed` gives them new titles and another tempo, `lost` does
// not know them and `hang` never answers. GET /_mode also counts those lookups.
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'

let mode = { down: false }
/** Number of each track served, from which its features come. */
const numbers = new Map()
let lookups = 0
const trackId = (artist, n) => createHash('sha1').update(`${artist}:${n}`).digest('hex').slice(0, 22)
const link = (kind, id) => `https://open.spotify.com/${kind}/${id}`
const artist = (id) => ({ id, name: `Artista ${id.slice(0, 4)}`, href: link('artist', id) })

function features(id) {
  const n = numbers.get(id)
  if (n === undefined) return []
  // From 118 to 137 BPM; one in ten without tempo.
  return [{ href: link('track', id), tempo: n % 10 === 9 ? null : 118 + (n % 20), key: 9, mode: 0, energy: (n % 10) / 10 }]
}

createServer((request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1')
  const json = (status, body) =>
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  let body = ''
  request.on('data', (chunk) => (body += chunk))
  request.on('end', () => {
    if (url.pathname === '/_mode') {
      if (request.method === 'POST') mode = { down: false, ...JSON.parse(body || '{}') }
      return json(200, { ...mode, lookups })
    }
    if (mode.down) return json(500, {})
    if (url.pathname === '/v1/artist') {
      return json(200, { content: url.searchParams.get('ids').split(',').map(artist) })
    }
    // Any track asked for by its Spotify ID exists, at 126 BPM; an ISRC finds nothing.
    if (url.pathname === '/v1/track') {
      lookups++
      if (mode.hang) return
      const refs = url.searchParams.get('ids').split(',')
      if (mode.lost || !refs.every((ref) => /^[0-9A-Za-z]{22}$/.test(ref))) return json(200, { content: [] })
      return json(200, {
        content: refs.map((ref) => {
          numbers.set(ref, mode.renamed ? 2 : 8)
          return {
            trackTitle: `${mode.renamed ? 'Nuevo' : 'Pedida'} ${ref.slice(0, mode.renamed ? 8 : 4)}`,
            href: link('track', ref),
            artists: [artist(trackId(ref, 'author'))],
            isrc: null,
            durationMs: 240000,
            popularity: 50,
          }
        }),
      })
    }
    if (url.pathname === '/v1/audio-features') {
      return json(200, { content: url.searchParams.get('ids').split(',').flatMap(features) })
    }
    const id = /^\/v1\/artist\/([^/]+)\/track$/.exec(url.pathname)?.[1]
    if (!id) return json(404, {})
    const content = Array.from({ length: id.startsWith('Empty') ? 0 : 30 }, (_, n) => {
      numbers.set(trackId(id, n), n)
      return {
        trackTitle: `Tema ${n} de ${id.slice(0, 4)}`,
        href: link('track', trackId(id, n)),
        artists: [artist(id)],
        isrc: null,
        durationMs: 240000,
        popularity: n,
      }
    })
    json(200, { totalPages: 1, content })
  })
}).listen(4181, '127.0.0.1')

// Fake Spotify for the browser tests. POST /_mode chooses the account, denial or failure;
// `expiresIn` the life of a token, `revoked` that the permission has ended,
// `refreshStatus` how renewing the access fails and
// `searchStatus` how the search answers.
//
// Renewing, by account (each refresh token says whose it is): `removed` lists those who took the
// permission away, `failing: { id: status }` those whose renewal fails, `hanging` those never
// answered and `slow` the milliseconds every renewal takes. `rotate` sends a new refresh token.
// GET /_refreshes lists the refresh tokens received; POST empties the list.
//
// Playlists: `scope` is what the next logins are granted (without it, what was asked for);
// `createStatus`, `itemsStatus` (the first batch, PUT) and `addStatus` (the next ones, POST)
// make them fail; `limited: { times, retryAfter, quota }` answers 429 to the next `times`
// playlist requests. GET /_playlists lists them, with the requests received, and
// POST /_playlists/delete `{ id }` is deleting one in the Spotify app: it is only unfollowed.
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'

const defaults = { user: 'owner-id', deny: false, profileStatus: 200, expiresIn: 3600, revoked: false, refreshStatus: 200, searchStatus: 200, scope: null, createStatus: 0, itemsStatus: 0, addStatus: 0, limited: null, removed: [], failing: {}, hanging: [], slow: 0, rotate: false }
let mode = defaults
const PORT = Number(process.env.FAKE_SPOTIFY_PORT ?? 4180)

// Playlists last as long as the process: changing the mode does not delete them.
const playlists = new Map()
const requests = []
const refreshes = []
/** What the last login asked for, and what it got. */
let asked = 'playlist-modify-private playlist-read-private'
let granted = asked

createServer((request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1')
  const json = (status, body) =>
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  let body = ''
  request.on('data', (chunk) => (body += chunk))
  request.on('end', () => {
    if (url.pathname === '/_mode') {
      if (request.method === 'POST') mode = { ...defaults, ...JSON.parse(body || '{}') }
      return json(200, mode)
    }
    if (url.pathname === '/_refreshes') {
      if (request.method === 'POST') refreshes.length = 0
      return json(200, refreshes)
    }
    if (url.pathname === '/_playlists') return json(200, { playlists: [...playlists.values()], requests })
    if (url.pathname === '/_playlists/delete') {
      const playlist = playlists.get(JSON.parse(body).id)
      if (playlist) playlist.followed = false
      return json(playlist ? 200 : 404, {})
    }
    if (url.pathname === '/authorize') {
      asked = url.searchParams.get('scope') ?? asked
      const back = new URL(url.searchParams.get('redirect_uri'))
      back.searchParams.set('state', url.searchParams.get('state'))
      if (mode.deny) back.searchParams.set('error', 'access_denied')
      else back.searchParams.set('code', 'fake-code')
      return response.writeHead(302, { location: back.href }).end()
    }
    if (url.pathname === '/api/token') {
      // A code of the form `user:<id>` picks the account of that one login, for simultaneous ones.
      const grant = new URLSearchParams(body)
      if (grant.get('grant_type') === 'refresh_token') {
        const token = grant.get('refresh_token') ?? ''
        const who = token.split(':')[1]?.replace(/\++$/, '')
        refreshes.push(token)
        // Decided on arrival: what happens while a slow answer is on its way does not change it.
        const { revoked, removed, failing, refreshStatus, rotate } = mode
        const answer = () => {
          if (revoked || removed.includes(who)) return json(400, { error: 'invalid_grant' })
          const status = failing[who] ?? refreshStatus
          if (status !== 200) return json(status, {})
          return json(200, { access_token: 'fake-access-token', token_type: 'Bearer', expires_in: 3600, scope: granted, ...(rotate && { refresh_token: `${token}+` }) })
        }
        if (mode.hanging.includes(who)) return
        return mode.slow ? setTimeout(answer, mode.slow) : answer()
      }
      const [kind, user] = (grant.get('code') ?? '').split(':')
      granted = mode.scope ?? asked
      return json(200, {
        scope: granted,
        access_token: kind === 'user' ? `fake-access-token:${user}` : 'fake-access-token',
        refresh_token: `fake-refresh-token:${kind === 'user' ? user : mode.user}`,
        token_type: 'Bearer',
        expires_in: mode.expiresIn,
      })
    }
    if (url.pathname === '/v1/me') {
      const user = request.headers.authorization?.split(':')[1]
      return json(mode.profileStatus, { id: user ?? mode.user })
    }
    if (url.pathname === '/v1/search') {
      const q = url.searchParams.get('q')
      if (url.searchParams.get('type') === 'track') {
        const tracks = [1, 2].map((n) => ({
          id: createHash('sha1').update(`${q}:track:${n}`).digest('hex').slice(0, 22),
          name: `${q} ${n}`,
          artists: [{ name: `Autor de ${q}` }],
        }))
        return json(mode.searchStatus, { tracks: { items: q === 'nadie' ? [] : tracks } })
      }
      // `nadie` finds nothing; the last result is an artist the catalog has no tracks of.
      const found = [1, 2].map((n) => ({
        id: createHash('sha1').update(`${q}:${n}`).digest('hex').slice(0, 22),
        name: `${q} ${n}`,
      }))
      const items = q === 'nadie' ? [] : [...found, { id: 'Empty00000000000000000', name: `${q} sin canciones` }]
      return json(mode.searchStatus, { artists: { items } })
    }
    if (url.pathname.startsWith('/v1/playlists') || url.pathname.startsWith('/v1/me/')) return playlistApi()
    json(404, {})
  })

  function playlistApi() {
    requests.push({ method: request.method, path: url.pathname })
    const error = (status, message, more) => json(status, { error: { status, message, ...more } })
    const bearer = request.headers.authorization ?? ''
    if (!bearer.startsWith('Bearer fake-access-token')) return error(401, 'Invalid access token')
    const user = bearer.split(':')[1] ?? mode.user
    if (mode.limited?.times > 0) {
      mode.limited.times--
      response.setHeader('retry-after', String(mode.limited.retryAfter ?? 1))
      return error(429, 'API rate limit exceeded', mode.limited.quota ? { reason: 'QUOTA_EXCEEDED' } : {})
    }
    const allowed = (scope) => granted.split(' ').includes(scope)
    const forbidden = () => error(403, 'Insufficient client scope')
    const input = body ? JSON.parse(body) : {}

    // As the real one did: refused with the permissions the app asks for.
    if (url.pathname === '/v1/me/library/contains') return forbidden()
    if (url.pathname === '/v1/me/playlists' && request.method === 'GET') {
      if (!allowed('playlist-read-private')) return forbidden()
      const limit = Number(url.searchParams.get('limit') ?? 20)
      const offset = Number(url.searchParams.get('offset') ?? 0)
      if (limit > 50) return error(400, 'Invalid limit')
      // The newest first, and only those still followed.
      const mine = [...playlists.values()].filter((playlist) => playlist.followed && playlist.owner === user).reverse()
      return json(200, {
        items: mine.slice(offset, offset + limit).map(({ id, name }) => ({ id, name })),
        next: offset + limit < mine.length ? 'more' : null,
      })
    }
    if (url.pathname === '/v1/me/playlists' && request.method === 'POST') {
      // The real default is public, which needs another permission.
      if (input.public !== false || !allowed('playlist-modify-private')) return forbidden()
      if (mode.createStatus) return error(mode.createStatus, 'Fake failure')
      if (!input.name) return error(400, 'Missing required field: name')
      const playlist = { id: `FakePlaylist${String(playlists.size + 1).padStart(10, '0')}`, owner: user, name: input.name, public: false, followed: true, uris: [] }
      playlists.set(playlist.id, playlist)
      return json(201, { id: playlist.id, snapshot_id: 'snapshot' })
    }

    const match = url.pathname.match(/^\/v1\/playlists\/([^/]+)(\/items)?$/)
    const target = match && playlists.get(match[1])
    if (!target) return error(404, 'Not found')
    if (target.owner !== user || !allowed('playlist-modify-private')) return forbidden()
    if (!match[2] && request.method === 'PUT') {
      target.name = input.name ?? target.name
      return response.writeHead(200).end()
    }
    if (match[2] && (request.method === 'PUT' || request.method === 'POST')) {
      const status = request.method === 'PUT' ? mode.itemsStatus : mode.addStatus
      if (status) return error(status, 'Fake failure')
      const uris = input.uris ?? []
      if (uris.length > 100 || !uris.every((uri) => /^spotify:track:[0-9A-Za-z]{22}$/.test(uri))) {
        return error(400, 'Invalid uris')
      }
      target.uris = request.method === 'PUT' ? uris : [...target.uris, ...uris]
      return json(request.method === 'PUT' ? 200 : 201, { snapshot_id: 'snapshot' })
    }
    error(404, 'Not found')
  }
}).listen(PORT, '127.0.0.1')

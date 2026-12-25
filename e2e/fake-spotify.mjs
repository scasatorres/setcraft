// Fake Spotify for the browser tests. POST /_mode chooses the account, denial or failure;
// `expiresIn` the life of a token, `revoked` that the permission has ended,
// `refreshStatus` how renewing the access fails and
// `searchStatus` how the search answers.
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'

const defaults = { user: 'owner-id', deny: false, profileStatus: 200, expiresIn: 3600, revoked: false, refreshStatus: 200, searchStatus: 200 }
let mode = defaults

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
    if (url.pathname === '/authorize') {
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
        if (mode.revoked) return json(400, { error: 'invalid_grant' })
        if (mode.refreshStatus !== 200) return json(mode.refreshStatus, {})
        return json(200, { access_token: 'fake-access-token', token_type: 'Bearer', expires_in: 3600 })
      }
      const [kind, user] = (grant.get('code') ?? '').split(':')
      return json(200, {
        access_token: kind === 'user' ? `fake-access-token:${user}` : 'fake-access-token',
        refresh_token: 'fake-refresh-token',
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
      // `nadie` finds nothing; the last result is an artist the catalog has no tracks of.
      const found = [1, 2].map((n) => ({
        id: createHash('sha1').update(`${q}:${n}`).digest('hex').slice(0, 22),
        name: `${q} ${n}`,
      }))
      const items = q === 'nadie' ? [] : [...found, { id: 'Empty00000000000000000', name: `${q} sin canciones` }]
      return json(mode.searchStatus, { artists: { items } })
    }
    json(404, {})
  })
}).listen(4180, '127.0.0.1')

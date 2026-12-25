// Fake Spotify for the browser tests. POST /_mode chooses the account, denial or failure.
import { createServer } from 'node:http'

const defaults = { user: 'owner-id', deny: false, profileStatus: 200 }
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
      const [kind, user] = (new URLSearchParams(body).get('code') ?? '').split(':')
      return json(200, {
        access_token: kind === 'user' ? `fake-access-token:${user}` : 'fake-access-token',
        refresh_token: 'fake-refresh-token',
        token_type: 'Bearer',
        expires_in: 3600,
      })
    }
    if (url.pathname === '/v1/me') {
      const user = request.headers.authorization?.split(':')[1]
      return json(mode.profileStatus, { id: user ?? mode.user })
    }
    json(404, {})
  })
}).listen(4180, '127.0.0.1')

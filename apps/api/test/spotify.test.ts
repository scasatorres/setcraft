import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { spotifyMusicService, type MusicService } from '../src/modules/identity'

let server: Server
let music: MusicService
let base: string
let reply: { status: number; body: string }
let received: { method?: string; url?: string; authorization?: string; body: string }

beforeAll(async () => {
  server = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk) => (body += chunk))
    request.on('end', () => {
      const { method, url, headers } = request
      received = { method, url, authorization: headers.authorization, body }
      response.writeHead(reply.status, { 'content-type': 'application/json' }).end(reply.body)
    })
  })
  server.listen(0, '127.0.0.1')
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  music = spotifyMusicService({ clientId: 'the-client', accountsUrl: base, apiUrl: base })
})

afterAll(() => {
  server.close()
})

beforeEach(() => {
  reply = { status: 200, body: '{}' }
})

const tokens = { access_token: 'at', refresh_token: 'rt', expires_in: 3600 }
const exchange = () =>
  music.exchangeCode({ code: 'the-code', codeVerifier: 'the-verifier', redirectUri: 'https://a/cb' })

describe('Spotify adapter', () => {
  it('asks for authorization with PKCE and only the private playlist permissions', () => {
    const url = new URL(
      music.authorizationUrl({ state: 's', codeChallenge: 'c', redirectUri: 'https://a/cb' }),
    )

    expect(url.origin + url.pathname).toBe(`${base}/authorize`)
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: 'the-client',
      scope: 'playlist-modify-private playlist-read-private',
      redirect_uri: 'https://a/cb',
      state: 's',
      code_challenge_method: 'S256',
      code_challenge: 'c',
      show_dialog: 'true',
    })
  })

  it('exchanges the code with the verifier and no client secret', async () => {
    reply.body = JSON.stringify(tokens)
    const before = Date.now()

    const result = await exchange()

    expect(result).toMatchObject({ accessToken: 'at', refreshToken: 'rt' })
    expect(result.accessExpiresAt.getTime()).toBeGreaterThanOrEqual(before + 3_600_000)
    expect(received).toMatchObject({ method: 'POST', url: '/api/token' })
    expect(received.authorization).toBeUndefined()
    expect(Object.fromEntries(new URLSearchParams(received.body))).toEqual({
      grant_type: 'authorization_code',
      code: 'the-code',
      redirect_uri: 'https://a/cb',
      client_id: 'the-client',
      code_verifier: 'the-verifier',
    })
  })

  it('reads only the identifier of the profile', async () => {
    reply.body = JSON.stringify({ id: 'user-1', display_name: 'Someone' })

    expect(await music.currentUserId('at')).toBe('user-1')
    expect(received).toMatchObject({ method: 'GET', url: '/v1/me', authorization: 'Bearer at' })
  })

  it('refreshes with the refresh token and no client secret, with or without a new one', async () => {
    reply.body = JSON.stringify(tokens)
    expect(await music.refreshTokens('old')).toMatchObject({ accessToken: 'at', refreshToken: 'rt' })
    expect(received).toMatchObject({ method: 'POST', url: '/api/token' })
    expect(received.authorization).toBeUndefined()
    expect(Object.fromEntries(new URLSearchParams(received.body))).toEqual({
      grant_type: 'refresh_token',
      refresh_token: 'old',
      client_id: 'the-client',
    })

    reply.body = '{"access_token":"next","expires_in":3600}'
    const kept = await music.refreshTokens('old')
    expect(kept.accessToken).toBe('next')
    expect(kept.refreshToken).toBeUndefined()
  })

  it.each([
    [400, '{"error":"invalid_grant","error_description":"secret detail"}', 'revoked'],
    [400, '{"error":"invalid_client"}', 'unavailable'],
    [400, 'not JSON', 'unavailable'],
    [500, '{"error":"invalid_grant"}', 'unavailable'],
  ])('reads a %i answer %s to a refresh as %s', async (status, body, reason) => {
    reply = { status, body }

    const error = await music.refreshTokens('old').catch((cause) => cause)

    expect(error.reason).toBe(reason)
    expect(error.message).not.toContain('secret')
  })

  it('searches artists, at most ten, and leaves out the unreadable ones', async () => {
    const id = '1VJ0briNOlXRtJUAzoUJdt'
    reply.body = JSON.stringify({
      artists: {
        items: [{ id, name: 'FISHER', popularity: 1 }, null, { id: '../x', name: 'Bad' }, { id, name: ' ' }],
      },
    })

    expect(await music.searchArtists('at', 'Fisher & co')).toEqual([{ id, name: 'FISHER' }])
    expect(received).toMatchObject({
      method: 'GET',
      url: '/v1/search?q=Fisher+%26+co&type=artist&limit=10',
      authorization: 'Bearer at',
    })
  })

  it.each([
    [401, 'unauthorized'],
    [403, 'unavailable'],
    [429, 'unavailable'],
  ])('reads a %i answer to a search as %s', async (status, reason) => {
    reply = { status, body: '{}' }

    await expect(music.searchArtists('at', 'x')).rejects.toMatchObject({ reason })
  })

  it('tells apart an account not added in the dashboard', async () => {
    reply = { status: 403, body: '{}' }

    await expect(music.currentUserId('at')).rejects.toMatchObject({ reason: 'not_registered' })
    await expect(exchange()).rejects.toMatchObject({ reason: 'unavailable' })
  })

  it.each([
    ['an error', 400, '{"error":"invalid_grant","error_description":"secret detail"}'],
    ['a 429', 429, 'slow down'],
    ['a 500', 500, ''],
    ['an answer that is not JSON', 200, '<html>'],
    ['tokens without refresh token', 200, '{"access_token":"at","expires_in":3600}'],
  ])('fails as unavailable on %s, without repeating the body', async (_case, status, body) => {
    reply = { status, body }

    const error = await exchange().catch((cause) => cause)

    expect(error.reason).toBe('unavailable')
    expect(error.message).not.toMatch(/secret|invalid_grant|"at"/)
  })

  it('fails on a profile without identifier', async () => {
    await expect(music.currentUserId('at')).rejects.toMatchObject({ reason: 'unavailable' })
  })

  it('fails when nothing answers', async () => {
    const down = spotifyMusicService({
      clientId: 'c',
      accountsUrl: 'http://127.0.0.1:1',
      apiUrl: 'http://127.0.0.1:1',
    })

    await expect(down.currentUserId('at')).rejects.toMatchObject({ reason: 'unavailable' })
  })
})

describe('looking for a playlist among those of the user', () => {
  const has = (id: string) => spotifyMusicService({ clientId: 'c', accountsUrl: base, apiUrl: base }).hasPlaylist('at', id)
  const page = (items: unknown[], next: string | null) => ({ status: 200, body: JSON.stringify({ items, next }) })

  it('says it is gone only after the last page', async () => {
    reply = page([{ id: 'other' }], null)

    await expect(has('mine')).resolves.toBe(false)
  })

  it('skips an entry it cannot read', async () => {
    reply = page([null, { name: 'no identifier' }, { id: 'mine' }], null)

    await expect(has('mine')).resolves.toBe(true)
  })

  it('takes one not seen in the pages it reads as still there', async () => {
    reply = page([{ id: 'other' }], 'more')

    await expect(has('mine')).resolves.toBe(true)
    expect(received.url).toBe('/v1/me/playlists?limit=50&offset=950')
  })

  it('does not call it gone on an answer it cannot read', async () => {
    reply = { status: 200, body: '{}' }

    await expect(has('mine')).rejects.toMatchObject({ reason: 'unavailable' })
  })
})

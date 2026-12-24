import type { Me } from '@setcraft/shared'
import { and, eq, ne, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Router, type CookieOptions, type Request, type Response } from 'express'
import type { Pool } from 'pg'
import { spotifyTokens, users, webSessions } from '../../db/schema'
import { describeError } from '../../errors'
import { createVault, randomId, sha256 } from './crypto'
import { MusicServiceError, type MusicService } from './music-service'
import { countLoginAttempt, deleteExpiredAttempts } from './rate-limit'
import { spotifyMusicService } from './spotify'

export interface AuthConfig {
  clientId: string
  ownerSpotifyId: string
  appSecret: string
  /** Origin where users open the app, without a trailing slash. */
  publicUrl: string
  accountsUrl: string
  apiUrl: string
}

export interface IdentityOptions {
  auth?: AuthConfig
  /** Replaces Spotify in tests. */
  music?: MusicService
  /** Address of the caller. Behind a proxy, only the proxy can be trusted to say it. */
  clientIp?: (request: Request) => string | undefined
}

const SESSION_COOKIE = 'setcraft_session'
const LOGIN_COOKIE = 'setcraft_oauth'
const DAY = 24 * 60 * 60 * 1000
const LOGIN_TTL = 10 * 60 * 1000
// Outlives the 30 idle days of the session, so the server can tell the user it expired.
const SESSION_COOKIE_AGE = 90 * DAY
const sessionExpiry = sql`now() + interval '30 days'`

function readCookie(request: Request, name: string) {
  const pair = request.headers.cookie
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
  return pair?.slice(name.length + 1)
}

export function identityRouter(pool: Pool, options: IdentityOptions) {
  const router = Router()
  const paths = ['/auth/login', '/auth/callback', '/auth/logout', '/me']
  router.use(paths, (_request, response, next) => {
    response.set('Cache-Control', 'no-store')
    next()
  })

  const { auth } = options
  if (!auth) {
    router.all(paths, (_request, response) => {
      response.status(503).json({ error: 'login_unavailable' })
    })
    return router
  }

  const db = drizzle(pool)
  const vault = createVault(auth.appSecret)
  const music = options.music ?? spotifyMusicService(auth)
  const clientIp = options.clientIp ?? ((request: Request) => request.socket.remoteAddress)
  const redirectUri = `${auth.publicUrl}/api/auth/callback`
  const cookie: CookieOptions = {
    httpOnly: true,
    sameSite: 'lax',
    secure: auth.publicUrl.startsWith('https:'),
    path: '/',
  }
  const loginCookie: CookieOptions = { ...cookie, path: '/api/auth' }

  /** The user of a live session, which this use renews; otherwise answers 401. */
  async function authenticate(request: Request, response: Response) {
    const id = readCookie(request, SESSION_COOKIE)
    if (id) {
      const [user] = await db
        .update(webSessions)
        .set({ expiresAt: sessionExpiry })
        .from(users)
        .where(
          sql`${webSessions.idHash} = ${vault.hashSession(id)} and ${webSessions.expiresAt} > now() and ${users.id} = ${webSessions.userId}
            and (${users.role} <> 'owner' or ${users.spotifyId} = ${auth!.ownerSpotifyId})`,
        )
        .returning({ id: users.id, role: users.role })
      if (user) {
        response.cookie(SESSION_COOKIE, id, { ...cookie, maxAge: SESSION_COOKIE_AGE })
        return user
      }
      response.clearCookie(SESSION_COOKIE, cookie)
    }
    response.status(401).json({ error: id ? 'session_expired' : 'unauthenticated' })
    return null
  }

  router.post('/auth/login', async (request, response) => {
    const wait = await countLoginAttempt(db, vault.hashIp(clientIp(request) ?? 'unknown'))
    if (wait) {
      response.status(429).set('Retry-After', String(wait)).json({ error: 'too_many_attempts' })
      return
    }
    await deleteExpiredAttempts(db)
    await db.delete(webSessions).where(sql`${webSessions.expiresAt} <= now()`)

    const state = randomId()
    const verifier = randomId()
    const sealed = vault.seal(
      'cookie',
      JSON.stringify({ state, verifier, expiresAt: Date.now() + LOGIN_TTL }),
    )
    response.cookie(LOGIN_COOKIE, sealed, { ...loginCookie, maxAge: LOGIN_TTL })
    response.json({
      url: music.authorizationUrl({ state, codeChallenge: sha256(verifier), redirectUri }),
    })
  })

  /** Returns why the user is not let in, or opens the session and returns null. */
  async function completeLogin(request: Request, response: Response) {
    const sealed = readCookie(request, LOGIN_COOKIE)
    const opened = sealed ? vault.open('cookie', sealed) : null
    const login = opened
      ? (JSON.parse(opened) as { state: string; verifier: string; expiresAt: number })
      : null
    const { state, code, error } = request.query
    if (!login || login.expiresAt <= Date.now() || state !== login.state) return 'no-disponible'
    if (error === 'access_denied') return 'denegado'
    if (typeof code !== 'string' || !code) return 'no-disponible'

    const tokens = await music.exchangeCode({ code, codeVerifier: login.verifier, redirectUri })
    const spotifyId = await music.currentUserId(tokens.accessToken)
    if (spotifyId !== auth!.ownerSpotifyId) return 'sin-invitacion'

    const sessionId = randomId()
    await db.transaction(async (tx) => {
      // A replaced owner cannot sign in to delete their data, so it goes now.
      await tx.delete(users).where(and(eq(users.role, 'owner'), ne(users.spotifyId, spotifyId)))
      const [user] = await tx
        .insert(users)
        .values({ spotifyId, role: 'owner' })
        .onConflictDoUpdate({ target: users.spotifyId, set: { role: 'owner' } })
        .returning({ id: users.id })
      const userId = user!.id
      const stored = {
        accessToken: vault.seal('token', tokens.accessToken, userId),
        refreshToken: vault.seal('token', tokens.refreshToken, userId),
        accessExpiresAt: tokens.accessExpiresAt,
        authorizedAt: new Date(),
      }
      await tx
        .insert(spotifyTokens)
        .values({ userId, ...stored })
        .onConflictDoUpdate({ target: spotifyTokens.userId, set: stored })
      await tx
        .insert(webSessions)
        .values({ idHash: vault.hashSession(sessionId), userId, expiresAt: sessionExpiry })
    })
    response.cookie(SESSION_COOKIE, sessionId, { ...cookie, maxAge: SESSION_COOKIE_AGE })
    return null
  }

  router.get('/auth/callback', async (request, response) => {
    response.clearCookie(LOGIN_COOKIE, loginCookie)
    let refusal: string | null
    try {
      refusal = await completeLogin(request, response)
    } catch (error) {
      console.error('Login failed:', describeError(error))
      refusal =
        error instanceof MusicServiceError && error.reason === 'not_registered'
          ? 'sin-alta'
          : 'no-disponible'
    }
    response.redirect(303, refusal ? `/entrar?estado=${refusal}` : '/')
  })

  router.get('/me', async (request, response) => {
    const user = await authenticate(request, response)
    if (!user) return
    const body: Me = { role: user.role }
    response.json(body)
  })

  router.post('/auth/logout', async (request, response) => {
    const id = readCookie(request, SESSION_COOKIE)
    if (id) await db.delete(webSessions).where(eq(webSessions.idHash, vault.hashSession(id)))
    response.clearCookie(SESSION_COOKIE, cookie).status(204).end()
  })

  router.delete('/me', async (request, response) => {
    const user = await authenticate(request, response)
    if (!user) return
    // Tokens and sessions go with the user (cascade).
    await db.delete(users).where(eq(users.id, user.id))
    response.clearCookie(SESSION_COOKIE, cookie).status(204).end()
  })

  return router
}

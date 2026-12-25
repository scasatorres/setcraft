import {
  checkInvitationSchema,
  startLoginSchema,
  type LinkCheck,
  type LinkStatus,
  type Me,
} from '@setcraft/shared'
import { and, eq, inArray, ne, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Router, type CookieOptions, type Request, type RequestHandler, type Response } from 'express'
import type { Pool } from 'pg'
import { invitations, spotifyTokens, users, webSessions } from '../../db/schema'
import { describeError } from '../../errors'
import { createVault, randomId, sha256 } from './crypto'
import {
  countWaiting,
  findLink,
  invitationsRouter,
  jsonBody,
  lockInvitations,
  markRejected,
} from './invitations'
import { MusicServiceError, type MusicService } from './music-service'
import { countAttempt, deleteExpiredAttempts } from './rate-limit'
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

/** What the access screen calls each link that does not let in. */
const linkRefusals: Record<Exclude<LinkStatus, 'valid'>, string> = {
  used: 'usada',
  expired: 'caducada',
  revoked: 'anulada',
  invalid: 'invalido',
}

function readCookie(request: Request, name: string) {
  const pair = request.headers.cookie
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
  return pair?.slice(name.length + 1)
}

export function identityRouter(pool: Pool, options: IdentityOptions) {
  const router = Router()
  const paths = [
    '/auth/login',
    '/auth/invitation',
    '/auth/callback',
    '/auth/logout',
    '/me',
    '/invitations{/*rest}',
  ]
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

  /** Answers 429 and returns true once this address has tried too much. */
  async function limited(request: Request, response: Response, scope: 'login' | 'invitation') {
    const wait = await countAttempt(db, scope, vault.hashIp(clientIp(request) ?? 'unknown'))
    if (wait) {
      response.status(429).set('Retry-After', String(wait)).json({ error: 'too_many_attempts' })
      return true
    }
    await deleteExpiredAttempts(db)
    return false
  }

  router.post('/auth/invitation', jsonBody, async (request, response) => {
    if (await limited(request, response, 'invitation')) return
    const input = checkInvitationSchema.safeParse(request.body)
    if (!input.success) {
      response.status(400).json({ error: 'bad_request' })
      return
    }
    const link = await findLink(db, vault.hashInvitation(input.data.invitation))
    const body: LinkCheck =
      link.status === 'valid'
        ? { status: link.status, expiresAt: link.expiresAt.toISOString() }
        : { status: link.status }
    response.json(body)
  })

  router.post('/auth/login', jsonBody, async (request, response) => {
    if (await limited(request, response, 'login')) return
    const input = startLoginSchema.safeParse(request.body ?? {})
    if (!input.success) {
      response.status(400).json({ error: 'bad_request' })
      return
    }
    await db.delete(webSessions).where(sql`${webSessions.expiresAt} <= now()`)

    const state = randomId()
    const verifier = randomId()
    const { invitation } = input.data
    const sealed = vault.seal(
      'cookie',
      JSON.stringify({ state, verifier, invitation, expiresAt: Date.now() + LOGIN_TTL }),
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
      ? (JSON.parse(opened) as {
          state: string
          verifier: string
          invitation?: string
          expiresAt: number
        })
      : null
    const { state, code, error } = request.query
    if (!login || login.expiresAt <= Date.now() || state !== login.state) return 'no-disponible'
    if (error === 'access_denied') return 'denegado'
    if (typeof code !== 'string' || !code) return 'no-disponible'

    const tokens = await music.exchangeCode({ code, codeVerifier: login.verifier, redirectUri })
    let spotifyId: string
    try {
      spotifyId = await music.currentUserId(tokens.accessToken)
    } catch (error) {
      const refused = error instanceof MusicServiceError && error.reason === 'not_registered'
      if (refused && login.invitation) {
        // So the owner knows. Failing to note it does not change what the person is told.
        await markRejected(db, vault.hashInvitation(login.invitation)).catch((failure) =>
          console.error('Could not note the refused account:', describeError(failure)),
        )
      }
      throw error
    }

    const sessionId = randomId()
    const refusal = await db.transaction(async (tx) => {
      await lockInvitations(tx)
      const sameAccount = eq(users.spotifyId, spotifyId)
      let userId: string
      if (spotifyId === auth!.ownerSpotifyId) {
        // An owner who had been invited no longer holds an invitation.
        await tx
          .delete(invitations)
          .where(
            inArray(invitations.userId, tx.select({ id: users.id }).from(users).where(sameAccount)),
          )
        // A replaced owner cannot sign in to delete their data, so it goes now.
        await tx.delete(users).where(and(eq(users.role, 'owner'), ne(users.spotifyId, spotifyId)))
        const [user] = await tx
          .insert(users)
          .values({ spotifyId, role: 'owner' })
          .onConflictDoUpdate({ target: users.spotifyId, set: { role: 'owner' } })
          .returning({ id: users.id })
        userId = user!.id
      } else {
        const [member] = await tx
          .select({ id: users.id })
          .from(users)
          .where(and(sameAccount, eq(users.role, 'member')))
        if (member) {
          userId = member.id
        } else {
          if (!login.invitation) return 'sin-invitacion'
          const link = await findLink(tx, vault.hashInvitation(login.invitation))
          if (link.status !== 'valid') return linkRefusals[link.status]
          // What is left of a replaced owner: they start again as an invited person.
          await tx.delete(users).where(sameAccount)
          const [user] = await tx
            .insert(users)
            .values({ spotifyId, role: 'member' })
            .returning({ id: users.id })
          userId = user!.id
          await tx
            .update(invitations)
            .set({ usedAt: sql`now()`, userId })
            .where(eq(invitations.id, link.id))
        }
      }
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
      return null
    })
    if (refusal) return refusal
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
    const body: Me = {
      role: user.role,
      ...(user.role === 'owner' && { waiting: await countWaiting(db) }),
    }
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

  const ownerOnly: RequestHandler = async (request, response, next) => {
    const user = await authenticate(request, response)
    if (!user) return
    if (user.role !== 'owner') {
      response.status(403).json({ error: 'forbidden' })
      return
    }
    next()
  }
  router.use(
    '/invitations',
    ownerOnly,
    invitationsRouter(db, { hash: vault.hashInvitation, publicUrl: auth.publicUrl }),
  )

  return router
}

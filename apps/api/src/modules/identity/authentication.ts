import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { CookieOptions, Request, RequestHandler, Response } from 'express'
import { users, webSessions } from '../../db/schema'
import { createVault } from './crypto'
import type { AuthConfig } from './router'

export const SESSION_COOKIE = 'setcraft_session'
// Outlives the 30 idle days of the session, so the server can tell the user it expired.
export const SESSION_COOKIE_AGE = 90 * 24 * 60 * 60 * 1000
export const sessionExpiry = sql`now() + interval '30 days'`

export const sessionCookie = (auth: AuthConfig): CookieOptions => ({
  httpOnly: true,
  sameSite: 'lax',
  secure: auth.publicUrl.startsWith('https:'),
  path: '/',
})

export function readCookie(request: Request, name: string) {
  const pair = request.headers.cookie
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
  return pair?.slice(name.length + 1)
}

export function sessionAuthenticator(db: NodePgDatabase, auth: AuthConfig) {
  const vault = createVault(auth.appSecret)
  const cookie = sessionCookie(auth)

  /** The user of a live session, which this use renews; otherwise answers 401. */
  return async function authenticate(request: Request, response: Response) {
    const id = readCookie(request, SESSION_COOKIE)
    if (id) {
      const [user] = await db
        .update(webSessions)
        .set({ expiresAt: sessionExpiry })
        .from(users)
        .where(
          sql`${webSessions.idHash} = ${vault.hashSession(id)} and ${webSessions.expiresAt} > now() and ${users.id} = ${webSessions.userId}
            and (${users.role} <> 'owner' or ${users.spotifyId} = ${auth.ownerSpotifyId})`,
        )
        .returning({ id: users.id, role: users.role, theme: users.theme, glass: users.glass })
      if (user) {
        response.cookie(SESSION_COOKIE, id, { ...cookie, maxAge: SESSION_COOKIE_AGE })
        return user
      }
      response.clearCookie(SESSION_COOKIE, cookie)
    }
    response.status(401).json({ error: id ? 'session_expired' : 'unauthenticated' })
    return null
  }
}

/** For other modules: leaves the user in `response.locals.userId`. */
export function requireUser(db: NodePgDatabase, auth: AuthConfig): RequestHandler {
  const authenticate = sessionAuthenticator(db, auth)
  return async (request, response, next) => {
    const user = await authenticate(request, response)
    if (!user) return
    response.locals.userId = user.id
    next()
  }
}

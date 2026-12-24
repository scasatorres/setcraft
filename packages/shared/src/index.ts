import { z } from 'zod'

/** Body of GET /api/health. Sent with 200, or 503 when the database is down. */
export const healthSchema = z.object({
  api: z.literal('up'),
  database: z.enum(['up', 'down']),
})

export type Health = z.infer<typeof healthSchema>

/** Body of GET /api/me for a signed-in user. */
export const meSchema = z.object({ role: z.enum(['owner', 'member']) })

export type Me = z.infer<typeof meSchema>

/** Body of POST /api/auth/login: the Spotify page the browser must visit. */
export const loginSchema = z.object({ url: z.url() })

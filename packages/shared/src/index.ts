import { z } from 'zod'

/** Body of GET /api/health. Sent with 200, or 503 when the database is down. */
export const healthSchema = z.object({
  api: z.literal('up'),
  database: z.enum(['up', 'down']),
})

export type Health = z.infer<typeof healthSchema>

/** Body of GET /api/me for a signed-in user. */
export const meSchema = z.object({
  role: z.enum(['owner', 'member']),
  /** Only for the owner: pending invitations whose account Spotify refused. */
  waiting: z.number().int().nonnegative().optional(),
})

export type Me = z.infer<typeof meSchema>

/** Body of POST /api/auth/login: the Spotify page the browser must visit. */
export const loginSchema = z.object({ url: z.url() })

/** Body of POST /api/auth/login, which may come without one. */
export const startLoginSchema = z.object({ invitation: z.string().max(100).optional() })

/** Body of POST /api/auth/invitation: the code of the link. */
export const checkInvitationSchema = z.object({ invitation: z.string() })

export const linkStatusSchema = z.enum(['valid', 'used', 'expired', 'revoked', 'invalid'])

export type LinkStatus = z.infer<typeof linkStatusSchema>

/** Answer of POST /api/auth/invitation. Only a valid link says when it expires. */
export const linkCheckSchema = z.object({
  status: linkStatusSchema,
  expiresAt: z.iso.datetime().optional(),
})

export type LinkCheck = z.infer<typeof linkCheckSchema>

/** `left`: used by someone who later deleted their data. */
export const invitationStatusSchema = z.enum(['pending', 'used', 'expired', 'revoked', 'left'])

export type InvitationStatus = z.infer<typeof invitationStatusSchema>

/** Body of GET /api/invitations, for the owner. */
export const invitationListSchema = z.object({
  seats: z.object({ people: z.number(), pending: z.number(), max: z.number() }),
  invitations: z.array(
    z.object({
      id: z.uuid(),
      label: z.string(),
      status: invitationStatusSchema,
      createdAt: z.iso.datetime(),
      expiresAt: z.iso.datetime(),
      revokedAt: z.iso.datetime().nullable(),
      usedAt: z.iso.datetime().nullable(),
      /** Only on pending ones: the last time Spotify refused the account. */
      rejectedAt: z.iso.datetime().nullable(),
    }),
  ),
})

export type InvitationList = z.infer<typeof invitationListSchema>

export type Invitation = InvitationList['invitations'][number]

/** Body of POST /api/invitations. */
export const createInvitationSchema = z.object({ label: z.string().trim().min(1).max(40) })

/** Answer to it: the only time the link is given. */
export const createdInvitationSchema = z.object({
  id: z.uuid(),
  link: z.url(),
  label: z.string(),
  expiresAt: z.iso.datetime(),
})

export type CreatedInvitation = z.infer<typeof createdInvitationSchema>

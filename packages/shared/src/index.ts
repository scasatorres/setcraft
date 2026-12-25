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

export const profileIdSchema = z.enum(['house', 'techno'])

export type ProfileId = z.infer<typeof profileIdSchema>

export const phaseKeySchema = z.enum(['warm', 'rise', 'known', 'peak', 'close'])

export type PhaseKey = z.infer<typeof phaseKeySchema>

/** How each profile splits a set, in percent, and the BPM it starts from. */
export const PROFILES: Record<ProfileId, { bpm: number; phases: { key: PhaseKey; share: number }[] }> = {
  house: {
    bpm: 126,
    phases: [
      { key: 'warm', share: 20 },
      { key: 'rise', share: 20 },
      { key: 'known', share: 20 },
      { key: 'peak', share: 30 },
      { key: 'close', share: 10 },
    ],
  },
  techno: {
    bpm: 132,
    phases: [
      { key: 'warm', share: 15 },
      { key: 'rise', share: 25 },
      { key: 'peak', share: 50 },
      { key: 'close', share: 10 },
    ],
  },
}

export const SET_LIMITS = {
  duration: { min: 20, max: 240 },
  bpm: { min: 80, max: 180 },
  /** Minutes each track is counted for. */
  trackMinutes: 4,
} as const

// No control characters: PostgreSQL does not even take a NUL.
export const setNameSchema = z.string().trim().min(1).max(60).regex(/^\P{Cc}*$/u)

/** Body of PATCH /api/sets/:id. */
export const renameSetSchema = z.object({ name: setNameSchema })

/** How many reference artists a set is made from. */
export const ARTIST_LIMITS = { min: 3, max: 20 } as const

export const spotifyIdSchema = z.string().regex(/^[0-9A-Za-z]{22}$/)

export const artistSchema = z.object({ id: spotifyIdSchema, name: z.string() })

export type Artist = z.infer<typeof artistSchema>

/** Query of GET /api/artists. */
export const searchArtistsSchema = z.object({ q: z.string().trim().min(1).max(100) })

/** Answer to it: what Spotify found. */
export const artistSearchSchema = z.object({ artists: z.array(artistSchema) })

export type ArtistSearch = z.infer<typeof artistSearchSchema>

/** Body of POST /api/artists, which answers with the artist as the catalog names it. */
export const addArtistSchema = z.object({ id: spotifyIdSchema })

/** Body of GET /api/artists/reference/:profile: the current list and the initial one. */
export const referenceArtistsSchema = z.object({ artists: z.array(artistSchema), initial: z.array(artistSchema) })

export type ReferenceArtists = z.infer<typeof referenceArtistsSchema>

const within = ({ min, max }: { min: number; max: number }) => z.number().int().min(min).max(max)

/** Body of POST /api/sets. The name is suggested by the web, in its language and time zone. */
export const createSetSchema = z.object({
  profile: profileIdSchema,
  duration: within(SET_LIMITS.duration),
  bpm: within(SET_LIMITS.bpm),
  name: setNameSchema,
  /** Without it, the set is made with the list the user already had. */
  artistIds: z
    .array(spotifyIdSchema)
    .min(ARTIST_LIMITS.min)
    .max(ARTIST_LIMITS.max)
    .refine((ids) => new Set(ids).size === ids.length)
    .optional(),
})

export type CreateSet = z.infer<typeof createSetSchema>

/** Answer to it. */
export const createdSetSchema = z.object({ id: z.uuid() })

const setSummaryShape = {
  id: z.uuid(),
  name: z.string(),
  profile: profileIdSchema,
  duration: z.number(),
  bpm: z.number(),
  createdAt: z.iso.datetime(),
}
const phaseShape = { key: phaseKeySchema, minutes: z.number() }

/** Body of GET /api/sets. */
export const setListSchema = z.object({
  sets: z.array(z.object({ ...setSummaryShape, phases: z.array(z.object(phaseShape)) })),
})

export type SetSummary = z.infer<typeof setListSchema>['sets'][number]

export const gapReasonSchema = z.enum(['bpm', 'used', 'artist', 'transition'])

export type GapReason = z.infer<typeof gapReasonSchema>

/** How a track follows the previous one. `percent` is null when either BPM is unknown. */
export const transitionSchema = z.object({
  percent: z.number().nullable(),
  from: z.string().nullable(),
  to: z.string().nullable(),
  /** `bpm`: more than 3 % apart. `key`: the Camelot keys clash. */
  warnings: z.array(z.enum(['bpm', 'key'])),
})

export type Transition = z.infer<typeof transitionSchema>

export const setEntrySchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('track'),
    position: z.number(),
    title: z.string(),
    artists: z.array(z.string()),
    bpm: z.number().nullable(),
    camelot: z.string().nullable(),
    /** From 0 to 1. */
    energy: z.number().nullable(),
    url: z.url(),
    /** Null for the first track and after a gap. */
    transition: transitionSchema.nullable(),
  }),
  z.object({
    type: z.literal('gap'),
    position: z.number(),
    reason: gapReasonSchema,
    /** BPM that were looked for. */
    bpmFrom: z.number(),
    bpmTo: z.number(),
  }),
])

export type SetEntry = z.infer<typeof setEntrySchema>

/** Body of GET /api/sets/:id. */
export const setDetailSchema = z.object({
  ...setSummaryShape,
  /** Names of the artists the catalog did not answer for when the set was made. */
  missingArtists: z.array(z.string()),
  phases: z.array(
    z.object({ ...phaseShape, bpmFrom: z.number(), bpmTo: z.number(), entries: z.array(setEntrySchema) }),
  ),
})

export type SetDetail = z.infer<typeof setDetailSchema>

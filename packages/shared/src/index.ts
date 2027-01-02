import { z } from 'zod'

/** Body of GET /api/health. Sent with 200, or 503 when the database is down. */
export const healthSchema = z.object({
  api: z.literal('up'),
  database: z.enum(['up', 'down']),
})

export type Health = z.infer<typeof healthSchema>

export const themeSchema = z.enum(['light', 'dark'])

/** The theme and transparencies chosen. Null follows the system. */
export const appearanceSchema = z.strictObject({ theme: themeSchema.nullable(), glass: z.boolean().nullable() })

export type Appearance = z.infer<typeof appearanceSchema>

/** Body of PATCH /api/me/appearance: only what changes, so that the rest is not overwritten. */
export const appearanceChangeSchema = appearanceSchema.partial().refine((change) => Object.keys(change).length > 0)

/** Body of GET /api/me for a signed-in user. */
export const meSchema = z.object({
  role: z.enum(['owner', 'member']),
  /** Only for the owner: pending invitations whose account Spotify refused. */
  waiting: z.number().int().nonnegative().optional(),
  /** Only what the person chose. */
  theme: themeSchema.optional(),
  glass: z.boolean().optional(),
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

export interface ProfilePhase {
  key: PhaseKey
  /** Percent of the set. */
  share: number
  /** BPM at its start and at its end, around the chosen one. */
  from: number
  to: number
  /** From 0, little known, to 100, very well known. */
  popularity: number
}

/** How each profile splits a set, and the BPM it starts from. */
export const PROFILES: Record<ProfileId, { bpm: number; phases: ProfilePhase[] }> = {
  house: {
    bpm: 126,
    phases: [
      { key: 'warm', share: 20, from: -5, to: -3, popularity: 20 },
      { key: 'rise', share: 20, from: -3, to: 0, popularity: 45 },
      { key: 'known', share: 20, from: -1, to: 1, popularity: 90 },
      { key: 'peak', share: 30, from: 0, to: 3, popularity: 60 },
      { key: 'close', share: 10, from: 2, to: -4, popularity: 90 },
    ],
  },
  techno: {
    bpm: 132,
    phases: [
      { key: 'warm', share: 15, from: -6, to: -3, popularity: 20 },
      { key: 'rise', share: 25, from: -3, to: 0, popularity: 45 },
      { key: 'peak', share: 50, from: 0, to: 3, popularity: 60 },
      { key: 'close', share: 10, from: 2, to: -4, popularity: 90 },
    ],
  },
}

export const SET_LIMITS = {
  duration: { min: 20, max: 240 },
  bpm: { min: 80, max: 180 },
  /** Wider than the central one: a profile starts below it and ends above. */
  phaseBpm: { min: 70, max: 190 },
  /** Minutes each track is counted for. */
  trackMinutes: { min: 2, max: 10, default: 4 },
  /** Percent of the set a phase takes. */
  share: { min: 1, max: 100 },
  /** The default one leaves each phase with the popularity of its profile. */
  popularity: { min: 0, max: 100, default: 50 },
} as const

/** What a BPM written by hand may be: half and double speed are read as such. */
export const TRACK_BPM = { min: 40, max: 250 } as const

export const CAMELOT_KEYS = Array.from({ length: 12 }, (_, i) => [`${i + 1}A`, `${i + 1}B`]).flat()

/** 1: liked. -1: disliked. */
export const voteValueSchema = z.union([z.literal(1), z.literal(-1)])

export type VoteValue = z.infer<typeof voteValueSchema>

const soundShape = { bpm: z.number().nullable(), camelot: z.string().nullable() }

/** Splits `total` in proportion to the weights: whole parts first, then the largest remainders. */
export function split(total: number, weights: number[]) {
  const sum = weights.reduce((a, b) => a + b, 0)
  const exact = weights.map((weight) => (total * weight) / sum)
  const parts = exact.map(Math.floor)
  const byRemainder = exact.map((_, i) => i).sort((a, b) => exact[b]! - parts[b]! - (exact[a]! - parts[a]!) || a - b)
  for (let i = 0, left = total - parts.reduce((a, b) => a + b, 0); i < left; i++) parts[byRemainder[i]!]!++
  // No part is left empty, while there is enough for all.
  for (let i = 0; i < parts.length; i++) {
    if (parts[i] || total < parts.length) continue
    parts[parts.indexOf(Math.max(...parts))]!--
    parts[i] = 1
  }
  return parts
}

const within = ({ min, max }: { min: number; max: number }) => z.number().int().min(min).max(max)

/** A phase that stays in the set. What it does not say is taken from the profile. */
export const phaseSettingSchema = z.object({
  key: phaseKeySchema,
  share: within(SET_LIMITS.share).optional(),
  bpm: z.object({ from: within(SET_LIMITS.phaseBpm), to: within(SET_LIMITS.phaseBpm) }).optional(),
  popularity: within(SET_LIMITS.popularity).optional(),
})

export type PhaseSetting = z.infer<typeof phaseSettingSchema>

/** What can be tuned of a set. All optional: without it, the profile decides. */
export const setSettingsSchema = z.object({
  popularity: within(SET_LIMITS.popularity).optional(),
  trackMinutes: z.number().min(SET_LIMITS.trackMinutes.min).max(SET_LIMITS.trackMinutes.max).optional(),
  /** The phases that stay; the others are removed. */
  phases: z
    .array(phaseSettingSchema)
    .min(1)
    .refine((phases) => new Set(phases.map((phase) => phase.key)).size === phases.length)
    /** Either every share or none, and then they add up to the whole set. */
    .refine((phases) => {
      const shares = phases.flatMap((phase) => phase.share ?? [])
      return !shares.length || (shares.length === phases.length && shares.reduce((a, b) => a + b, 0) === 100)
    })
    .optional(),
  /** Songs of the other sets of the user may come again. */
  allowRepeated: z.boolean().optional(),
})

export type SetSettings = z.infer<typeof setSettingsSchema>

/** The phases of a set as they are asked for, in the order of the profile. */
export function resolvePhases(
  profile: ProfileId,
  bpm: number,
  { popularity = SET_LIMITS.popularity.default, phases }: SetSettings = {},
) {
  const kept = PROFILES[profile].phases.flatMap((base) => {
    const asked = phases?.find((phase) => phase.key === base.key)
    return !phases || asked ? [{ base, asked }] : []
  })
  // The time of a removed phase spreads among the others.
  const shares = split(100, kept.map(({ base }) => base.share))
  const shift = popularity - SET_LIMITS.popularity.default
  return kept.map(({ base, asked }, i) => ({
    key: base.key,
    share: asked?.share ?? shares[i]!,
    bpmFrom: asked?.bpm?.from ?? bpm + base.from,
    bpmTo: asked?.bpm?.to ?? bpm + base.to,
    popularity:
      asked?.popularity ??
      Math.min(SET_LIMITS.popularity.max, Math.max(SET_LIMITS.popularity.min, base.popularity + shift)),
  }))
}

/** Positions, tracks or gaps, of a set. */
export const trackCount = (duration: number, trackMinutes: number = SET_LIMITS.trackMinutes.default) =>
  Math.round(duration / trackMinutes)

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

/** How many tracks can be asked to be in a set whatever happens. */
export const MAX_MUST_HAVES = 20

/** Query of GET /api/tracks. */
export const searchTracksSchema = z.object({ q: z.string().trim().min(1).max(100) })

export const trackRefSchema = z.object({ id: spotifyIdSchema, title: z.string(), artists: z.array(z.string()) })

export type TrackRef = z.infer<typeof trackRefSchema>

/** Answer to it: what Spotify found. */
export const trackSearchSchema = z.object({ tracks: z.array(trackRefSchema) })

export type TrackSearch = z.infer<typeof trackSearchSchema>

/** Body of POST /api/tracks, which answers with the track as the catalog names it. */
export const addTrackSchema = z.object({ id: spotifyIdSchema })

/** Body of POST /api/sets. The name is suggested by the web, in its language and time zone. */
export const createSetSchema = z
  .object({
    ...setSettingsSchema.shape,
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
    /** Tracks of the catalog that are in the set whatever happens. */
    mustHaveIds: z
      .array(spotifyIdSchema)
      .max(MAX_MUST_HAVES)
      .refine((ids) => new Set(ids).size === ids.length)
      .optional(),
  })
  .refine(({ profile, phases }) => !phases?.some((p) => !PROFILES[profile].phases.some((own) => own.key === p.key)), {
    path: ['phases'],
  })
  // Each phase takes at least one track.
  .refine(
    ({ profile, duration, trackMinutes, phases }) =>
      trackCount(duration, trackMinutes) >= (phases ?? PROFILES[profile].phases).length,
    { path: ['trackMinutes'] },
  )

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
    id: z.uuid(),
    position: z.number(),
    pinned: z.boolean(),
    /** Asked for by the user: making the set again keeps it where it is. */
    mustHave: z.boolean().default(false),
    title: z.string(),
    artists: z.array(z.string()),
    /** Spotify IDs of those artists, in the same order. */
    artistIds: z.array(z.string()).default([]),
    bpm: z.number().nullable(),
    camelot: z.string().nullable(),
    /** From 0 to 1. */
    energy: z.number().nullable(),
    url: z.url(),
    /** That of this user. */
    vote: voteValueSchema.nullable().default(null),
    /**
     * What this user wrote over the data of the track, null where nothing, and what
     * there was before. `bpm` and `camelot` of the entry already have it applied.
     */
    correction: z.object({ ...soundShape, original: z.object(soundShape) }).nullable().default(null),
    /** Null for the first track and after a gap. */
    transition: transitionSchema.nullable(),
  }),
  z.object({
    type: z.literal('gap'),
    id: z.uuid(),
    position: z.number(),
    reason: gapReasonSchema,
    /** BPM that were looked for. */
    bpmFrom: z.number(),
    bpmTo: z.number(),
  }),
])

export type SetEntry = z.infer<typeof setEntrySchema>

/** What is known of the Spotify playlist of a set. Null if it has none. */
export const setExportSchema = z
  .object({
    /** `partial`: it did not get all the tracks. `exporting`: being written now. */
    state: z.enum(['exporting', 'partial', 'done']),
    /** Null while it is being created. */
    url: z.url().nullable(),
    /** The songs of the set, or their order, are no longer those sent. */
    changed: z.boolean().optional(),
  })
  .nullable()

export type SetExport = z.infer<typeof setExportSchema>

/**
 * Body of POST /api/sets/:id/export. `name`: of the playlist; without it, that of the set.
 * `createNew`: make another one if the previous one was deleted in Spotify.
 * `confirmUpdate`: the user agreed to replace a complete playlist. Without it that is
 * refused, as the screen that asked may not know there is one.
 */
export const exportRequestSchema = z.strictObject({
  name: setNameSchema.optional(),
  createNew: z.boolean().optional(),
  confirmUpdate: z.boolean().optional(),
})

export type ExportRequest = z.infer<typeof exportRequestSchema>

/** Answer to it. */
export const exportedSchema = z.object({ url: z.url(), total: z.number(), created: z.boolean() })

export type Exported = z.infer<typeof exportedSchema>

/** Body of GET /api/sets/:id. */
export const setDetailSchema = z.object({
  ...setSummaryShape,
  /** To send with an edit: it is refused if the set changed since. */
  revision: z.number().int(),
  /** The length it was made with. `duration` is what is left after removing. */
  askedDuration: z.number(),
  /** Minutes each track, and each gap, is counted for. */
  trackMinutes: z.number().default(SET_LIMITS.trackMinutes.default),
  /** What was tuned when it was made, to start another one from it. */
  settings: setSettingsSchema.default({}),
  /** Names of the artists the catalog did not answer for when the set was made. */
  missingArtists: z.array(z.string()),
  /** The artists the set was asked for, to tell them apart among those that sound. */
  referenceArtists: z.array(artistSchema).default([]),
  export: setExportSchema.default(null),
  phases: z.array(
    z.object({ ...phaseShape, bpmFrom: z.number(), bpmTo: z.number(), entries: z.array(setEntrySchema) }),
  ),
})

export type SetDetail = z.infer<typeof setDetailSchema>

const revision = z.number().int().nonnegative()
const place = z.number().int().nonnegative()

/** Body of PATCH /api/sets/:id/entries/:entryId, which answers with the set. One change each time. */
export const editEntrySchema = z.union([
  z.strictObject({ revision, pinned: z.boolean() }),
  z.strictObject({ revision, removed: z.boolean() }),
  /**
   * `index` among the entries of that phase once this one is out of its place. Moving pins
   * the track; `pinned` leaves the mark as told instead, to undo a move.
   */
  z.strictObject({
    revision,
    move: z.strictObject({ phase: place, index: place, pinned: z.boolean().optional() }),
  }),
  /** One of the alternatives of the entry, to take its place. */
  z.strictObject({ revision, trackId: spotifyIdSchema }),
])

export type EditEntry = z.infer<typeof editEntrySchema>

/** What adding a must-have to a saved set did: filled a gap, made the set longer or marked one already in it. */
export const mustHaveDoneSchema = z.enum(['filled', 'inserted', 'marked'])

export type MustHaveDone = z.infer<typeof mustHaveDoneSchema>

/** Body of POST /api/sets/:id/must-haves. `entryId`: the gap it goes to; without it, the app decides. */
export const addMustHaveSchema = z.strictObject({ revision, trackId: spotifyIdSchema, entryId: z.uuid().optional() })

export type AddMustHave = z.infer<typeof addMustHaveSchema>

/** Answer to it. `entryId`: where the track is. */
export const mustHaveAddedSchema = z.object({ done: mustHaveDoneSchema, entryId: z.uuid(), set: setDetailSchema })

export type MustHaveAdded = z.infer<typeof mustHaveAddedSchema>

/** Body of POST /api/sets/:id/must-haves/:entryId/undo, which answers with the set. */
export const undoMustHaveSchema = z.strictObject({ revision, done: mustHaveDoneSchema })

export type UndoMustHave = z.infer<typeof undoMustHaveSchema>

/** Body of POST /api/sets/:id/entries/:entryId/alternatives. Pages of three, from 0. */
export const askAlternativesSchema = z.strictObject({ revision, page: place })

export const ALTERNATIVES_PER_PAGE = 3

/** Answer to it. */
export const alternativesSchema = z.object({
  alternatives: z.array(
    z.object({
      trackId: spotifyIdSchema,
      title: z.string(),
      artists: z.array(z.string()),
      bpm: z.number(),
      camelot: z.string().nullable(),
      url: z.url(),
      /** This user wrote its BPM or its key. */
      corrected: z.boolean().default(false),
      /** Of the transitions from the previous track and to the next one. */
      warnings: transitionSchema.shape.warnings,
    }),
  ),
  /** There are more after these. */
  more: z.boolean(),
  /** Names of the artists of the set the catalog did not answer for now. */
  missingArtists: z.array(z.string()),
})

export type Alternatives = z.infer<typeof alternativesSchema>

export type Alternative = Alternatives['alternatives'][number]

/**
 * Body of PUT /api/sets/:id/entries/:entryId/correction, which answers with the set. It
 * replaces what the user had written for the track: both null go back to the original.
 */
export const correctEntrySchema = z.strictObject({
  revision,
  bpm: z.number().min(TRACK_BPM.min).max(TRACK_BPM.max).nullable(),
  camelot: z.enum(CAMELOT_KEYS as [string, ...string[]]).nullable(),
})

export type CorrectEntry = z.infer<typeof correctEntrySchema>

/** Body of GET /api/corrections, by title. A track is corrected once per user. */
export const correctionListSchema = z.object({
  corrections: z.array(
    z.object({
      trackId: spotifyIdSchema,
      title: z.string(),
      artists: z.array(z.string()),
      /** What was written; null where nothing. */
      ...soundShape,
    }),
  ),
})

export type TrackCorrection = z.infer<typeof correctionListSchema>['corrections'][number]

/** Body of POST /api/sets/:id/regenerate, which answers with the set. */
export const regenerateSchema = z.strictObject({ revision })

/** Body of POST /api/sets/:id/entries/:entryId/ban, which answers with the set. */
export const banEntrySchema = z.discriminatedUnion('kind', [
  z.strictObject({ revision, kind: z.literal('track') }),
  /** One of the artists of the track. */
  z.strictObject({ revision, kind: z.literal('artist'), artistId: spotifyIdSchema }),
])

export type BanEntry = z.infer<typeof banEntrySchema>

/** Body of GET /api/bans, the latest first. */
export const banListSchema = z.object({
  bans: z.array(
    z.object({
      id: z.uuid(),
      kind: z.enum(['track', 'artist']),
      /** Title of the track, or name of the artist. */
      name: z.string(),
      /** Of a track; empty for an artist. */
      artists: z.array(z.string()),
    }),
  ),
})

export type Ban = z.infer<typeof banListSchema>['bans'][number]

/** Body of PUT /api/votes/:trackId, of a song of one of the sets of the user. */
export const voteSchema = z.strictObject({ value: voteValueSchema })

/** Body of GET /api/votes, the latest first. */
export const voteListSchema = z.object({
  votes: z.array(
    z.object({
      trackId: spotifyIdSchema,
      value: voteValueSchema,
      title: z.string(),
      artists: z.array(z.string()),
      /** Still in a set of the user: once removed, it can be voted again. */
      restorable: z.boolean(),
    }),
  ),
})

export type TrackVote = z.infer<typeof voteListSchema>['votes'][number]

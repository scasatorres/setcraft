// Pure: no database, network or clock. The same seed and candidates give the same set.
import {
  resolvePhases,
  SET_LIMITS,
  split,
  trackCount,
  type GapReason,
  type PhaseKey,
  type ProfileId,
  type SetSettings,
  type Transition,
} from '@setcraft/shared'

export interface Candidate {
  id: string
  titleKey: string
  isrc: string | null
  artistIds: string[]
  bpm: number | null
  key: number | null
  mode: number | null
  energy: number | null
  popularity: number
}

/** What tells a song apart from another, whatever the version. */
export type SongRef = Pick<Candidate, 'id' | 'titleKey' | 'isrc' | 'artistIds'>

export type ProposedEntry =
  | { trackId: string; bpm: number | null; camelot: string | null }
  | { gap: GapReason; bpmFrom: number; bpmTo: number }

export interface ProposedPhase {
  key: PhaseKey
  minutes: number
  bpmFrom: number
  bpmTo: number
  entries: ProposedEntry[]
}

/** Which energy each phase looks for. */
const energies: Record<ProfileId, Partial<Record<PhaseKey, number>>> = {
  house: { warm: 25, rise: 50, known: 65, peak: 85, close: 40 },
  techno: { warm: 25, rise: 55, peak: 90, close: 45 },
}
/** Energy looked for halfway through the techno peak. */
const BREATHER = 35

const IDEAL_JUMP = 3
const MAX_JUMP = 6
/** A jump of exactly 3 % must not count as more for a rounding of the division. */
const above = (percent: number, limit: number) => Math.abs(percent) > limit + 1e-9
/** How far from the BPM of its position a track may be, in percent. */
const WINDOW = 3
const UNKNOWN_SHARE = 0.2
const ARTIST_PER_HOUR = 2

export function camelot(key: number | null, mode: number | null) {
  if (key === null || mode === null) return null
  return `${((key * 7 + (mode === 1 ? 7 : 4)) % 12) + 1}${mode === 1 ? 'B' : 'A'}`
}

/** Same number, or the neighbouring one with the same letter. */
function clash(a: string, b: string) {
  const steps = Math.abs(parseInt(a) - parseInt(b))
  if (!steps) return false
  return a.slice(-1) !== b.slice(-1) || Math.min(steps, 12 - steps) > 1
}

type Played = { bpm: number | null; camelot: string | null }

/** What a user wrote over the data of a track; null where nothing. */
export type Correction = Played

/** The tracks as this user reads them, to propose them with. */
export function correctTracks<T extends Pick<Candidate, 'id' | 'bpm' | 'key' | 'mode'>>(
  tracks: T[],
  corrections: Map<string, Correction>,
) {
  return tracks.map((track) => {
    const written = corrections.get(track.id)
    if (!written) return track
    const code = written.camelot
    return {
      ...track,
      bpm: written.bpm ?? track.bpm,
      // The other way round of `camelot`.
      ...(code && keyOf(code)),
    }
  })
}

function keyOf(code: string) {
  const mode = code.endsWith('B') ? 1 : 0
  const key = Array.from({ length: 12 }, (_, key) => key).find((key) => camelot(key, mode) === code)!
  return { key, mode }
}

/**
 * How an entry of a set sounds for this user. A BPM written at half or double speed is
 * read next to `centre`, as those of the catalog.
 */
export function corrected(entry: Played, written: Correction | undefined, centre: number): Played {
  return {
    bpm: written?.bpm == null ? entry.bpm : nearest(written.bpm, centre),
    camelot: written?.camelot ?? entry.camelot,
  }
}

/**
 * The data of a track without corrections, to keep in a set: going back to them must
 * not depend on what was written when it was proposed.
 */
export function uncorrected(track: Pick<Candidate, 'bpm' | 'key' | 'mode'>, proposedBpm: number | null): Played {
  const { bpm, key, mode } = track
  return { bpm: bpm === null ? null : nearest(bpm, proposedBpm ?? bpm), camelot: camelot(key, mode) }
}

export function transition(previous: Played, next: Played): Transition {
  const percent =
    previous.bpm === null || next.bpm === null ? null : ((next.bpm - previous.bpm) / previous.bpm) * 100
  const warnings: Transition['warnings'] = []
  if (percent !== null && above(percent, IDEAL_JUMP)) warnings.push('bpm')
  if (previous.camelot && next.camelot && clash(previous.camelot, next.camelot)) warnings.push('key')
  return { percent, from: previous.camelot, to: next.camelot, warnings }
}

/** A BPM counted at half or double speed, brought next to `centre`. */
function nearest(bpm: number, centre: number) {
  let value = bpm
  while (value < centre / Math.SQRT2) value *= 2
  while (value >= centre * Math.SQRT2) value /= 2
  return Math.round(value * 10) / 10
}

/** Seeded generator (mulberry32). */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), seed | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Rank of a value among the others, from 0 to 100: sources give very different scales. */
function percentiles(values: (number | null)[]) {
  const known = values.filter((v) => v !== null).sort((a, b) => a - b)
  const first = new Map<number, number>()
  const last = new Map<number, number>()
  known.forEach((value, i) => {
    if (!first.has(value)) first.set(value, i)
    last.set(value, i + 1)
  })
  return (value: number | null) =>
    value === null ? 50 : ((first.get(value)! + last.get(value)!) / 2 / known.length) * 100
}

const sharesArtist = (a: { artistIds: string[] }, b: { artistIds: string[] }) =>
  a.artistIds.some((id) => b.artistIds.includes(id))

/** Songs already taken: the same recording, or the same title by one of the same artists. */
function songs(taken: SongRef[]) {
  const ids = new Set<string>()
  const isrcs = new Set<string>()
  const titles = new Map<string, SongRef[]>()
  const add = (song: SongRef) => {
    ids.add(song.id)
    if (song.isrc) isrcs.add(song.isrc)
    titles.set(song.titleKey, [...(titles.get(song.titleKey) ?? []), song])
  }
  taken.forEach(add)
  const has = (song: SongRef) =>
    ids.has(song.id) ||
    (!!song.isrc && isrcs.has(song.isrc)) ||
    !!titles.get(song.titleKey)?.some((other) => sharesArtist(other, song))
  return { add, has }
}

export interface Bans {
  songs: SongRef[]
  artistIds: string[]
}

/** Whether a track is banned: any of its artists is, or it is a version of a banned song. */
export function banned({ songs: list, artistIds }: Bans) {
  const taken = songs(list)
  const ids = new Set(artistIds)
  return (song: SongRef) => taken.has(song) || song.artistIds.some((id) => ids.has(id))
}

/**
 * How much this user likes songs and artists, in points of score by their Spotify ID:
 * positive for what is liked. A weaker signal than a vote only needs fewer points.
 */
export interface Tastes {
  songs: Map<string, number>
  artists: Map<string, number>
}

const noTastes: Tastes = { songs: new Map(), artists: new Map() }

/** What a vote is worth to its song and to its artists, and the most of an artist and of both. */
const VOTE = { song: 15, artist: 6 }
const ARTIST_CAP = 6
const TASTE_CAP = 20

const clamp = (value: number, cap: number) => Math.max(-cap, Math.min(cap, value))

export function tastesOf(votes: { trackId: string; artistIds: string[]; value: 1 | -1 }[]): Tastes {
  const songs = new Map(votes.map(({ trackId, value }) => [trackId, value * VOTE.song]))
  const net = new Map<string, number>()
  for (const { artistIds, value } of votes) {
    for (const id of artistIds) net.set(id, (net.get(id) ?? 0) + value)
  }
  return { songs, artists: new Map([...net].map(([id, sum]) => [id, Math.sign(sum) * VOTE.artist])) }
}

/** The points of a track: what it takes off its score, where lower is better. */
function liking({ songs, artists }: Tastes, track: Pick<Candidate, 'id' | 'artistIds'>) {
  const ofArtists = track.artistIds.reduce((sum, id) => sum + (artists.get(id) ?? 0), 0)
  return clamp((songs.get(track.id) ?? 0) + clamp(ofArtists, ARTIST_CAP), TASTE_CAP)
}

/** The candidates in a fixed order, with their scales from 0 to 100. */
function ranked(candidates: Candidate[]) {
  const sorted = [...candidates].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const popularity = percentiles(sorted.map((c) => c.popularity))
  const energy = percentiles(sorted.map((c) => c.energy))
  return sorted.map((c) => ({
    ...c,
    camelot: camelot(c.key, c.mode),
    popularity: popularity(c.popularity),
    energy: energy(c.energy),
  }))
}
type Pooled = ReturnType<typeof ranked>[number]

/** BPM and energy looked for in position `i` of the `positions` of a phase. */
function aim(
  profile: ProfileId,
  phase: { key: PhaseKey; bpmFrom: number; bpmTo: number },
  i: number,
  positions: number,
) {
  const along = positions === 1 ? 0.5 : i / (positions - 1)
  const breather = profile === 'techno' && phase.key === 'peak' && i === Math.floor(positions / 2)
  return {
    target: phase.bpmFrom + (phase.bpmTo - phase.bpmFrom) * along,
    energy: breather ? BREATHER : energies[profile][phase.key]!,
  }
}

const jumps = (from: number | null | undefined, to: number | null) =>
  from != null && to !== null && above(((to - from) / from) * 100, MAX_JUMP)

/** Whether a rank goes before another: compared number by number. */
function before(a: number[], b: number[]) {
  const i = a.findIndex((value, i) => value !== b[i])
  return i >= 0 && a[i]! < b[i]!
}

/** What an alternative has to sit between. */
export type Neighbour = Pick<FixedTrack, 'artistIds' | 'bpm' | 'camelot'>

export interface AlternativesInput {
  profile: ProfileId
  /** The phase of the position, the place of this one in it and how many it has. */
  phase: { key: PhaseKey; bpmFrom: number; bpmTo: number; popularity: number }
  index: number
  positions: number
  /** The tracks right before and after. None at the ends of the set or next to a gap. */
  previous?: Neighbour | null
  next?: Neighbour | null
  /** The rest of the set, to spread the artists. */
  others: Pick<Candidate, 'artistIds'>[]
  candidates: Candidate[]
  /** Songs that cannot be proposed: the one of the position among them. */
  used: SongRef[]
  tastes?: Tastes
}

/**
 * Every track that can take a position, the best first: none repeats a song, shares an
 * artist with a neighbour or jumps more than 6 % from one, or from what the position looks for.
 */
export function rankAlternatives(input: AlternativesInput) {
  const { profile, phase, previous, next, others, tastes = noTastes } = input
  const { target, energy } = aim(profile, phase, input.index, input.positions)
  const taken = songs(input.used)
  const fitting = ranked(input.candidates).flatMap((c) => {
    if (c.bpm === null || taken.has(c)) return []
    const bpm = nearest(c.bpm, target)
    if (above(((bpm - target) / target) * 100, MAX_JUMP)) return []
    if ([previous, next].some((other) => other && sharesArtist(other, c))) return []
    if (jumps(previous?.bpm, bpm) || jumps(bpm, next?.bpm ?? null)) return []
    const sounds = { bpm, camelot: c.camelot }
    const warnings = [
      ...new Set([
        ...(previous ? transition(previous, sounds).warnings : []),
        ...(next ? transition(sounds, next).warnings : []),
      ]),
    ]
    const repeats = c.artistIds.map((id) => others.filter((o) => o.artistIds.includes(id)).length)
    const rank = [
      Math.max(0, ...repeats.map((n) => n + 1 - ARTIST_PER_HOUR)),
      Number(above(((bpm - target) / target) * 100, WINDOW)),
      // With tastes, warnings are compared first: no liking makes up for a clash. Without them
      // the score alone decides, as the points of its warnings say.
      tastes.songs.size ? warnings.length : 0,
      warnings.length * 100 -
        liking(tastes, c) +
        (Math.abs(bpm - target) / target) * 1000 +
        Math.abs(c.popularity - phase.popularity) / 10 +
        Math.abs(c.energy - energy) / 10 +
        repeats.reduce((a, b) => a + b, 0) * 5,
    ]
    return [{ song: c as SongRef, rank, trackId: c.id, bpm, camelot: c.camelot, warnings }]
  })
  // Stable: ties keep the order of the IDs, so each page follows the previous one.
  fitting.sort((a, b) => (before(a.rank, b.rank) ? -1 : before(b.rank, a.rank) ? 1 : 0))
  // Only one version of each song.
  return fitting.flatMap(({ song, trackId, bpm, camelot, warnings }) => {
    if (taken.has(song)) return []
    taken.add(song)
    return [{ trackId, bpm, camelot, warnings }]
  })
}

/** A track that stays where it is. */
export type FixedTrack = SongRef & { bpm: number | null; camelot: string | null }

export type MustHaveInput = Pick<EngineInput, 'profile' | 'duration' | 'bpm' | 'trackMinutes' | 'popularity' | 'phases' | 'candidates'> & {
  /** Those asked for by the user, however they sound. */
  mustHaves: Candidate[]
}

/** More than any difference of BPM and energy: two of an artist in a row only where nothing else fits. */
const SAME_ARTIST = 1000

/** The position of each row in the cheapest way to give every row its own column (Hungarian algorithm). */
function assign(cost: number[][]) {
  const columns = cost[0]!.length
  const rowPrice = Array<number>(cost.length + 1).fill(0)
  const columnPrice = Array<number>(columns + 1).fill(0)
  /** The row holding each column, from 1; 0 for none. */
  const holder = Array<number>(columns + 1).fill(0)
  const way = Array<number>(columns + 1).fill(0)
  for (let row = 1; row <= cost.length; row++) {
    holder[0] = row
    let column = 0
    const slack = Array<number>(columns + 1).fill(Infinity)
    const seen = Array<boolean>(columns + 1).fill(false)
    do {
      seen[column] = true
      const held = holder[column]!
      let step = Infinity
      let next = 0
      for (let j = 1; j <= columns; j++) {
        if (seen[j]) continue
        const reduced = cost[held - 1]![j - 1]! - rowPrice[held]! - columnPrice[j]!
        if (reduced < slack[j]!) {
          slack[j] = reduced
          way[j] = column
        }
        if (slack[j]! < step) {
          step = slack[j]!
          next = j
        }
      }
      for (let j = 0; j <= columns; j++) {
        if (seen[j]) {
          rowPrice[holder[j]!]! += step
          columnPrice[j]! -= step
        } else slack[j]! -= step
      }
      column = next
    } while (holder[column])
    do {
      holder[column] = holder[way[column]!]!
      column = way[column]!
    } while (column)
  }
  const found = Array<number>(cost.length)
  holder.forEach((row, column) => {
    if (row && column) found[row - 1] = column - 1
  })
  return found
}

/**
 * Gives each track asked for a position, where its BPM, also read at half or double speed, and
 * its energy fit best. Returns the slots `generateSet` keeps, and the minutes to make the set
 * with: more than asked when there are more tracks than positions.
 */
export function placeMustHaves(input: MustHaveInput) {
  const { profile, bpm, trackMinutes = SET_LIMITS.trackMinutes.default, mustHaves } = input
  const asked = resolvePhases(profile, bpm, input)
  const usual = Math.max(asked.length, trackCount(input.duration, trackMinutes))
  const count = Math.max(usual, mustHaves.length)
  const duration = count > usual ? Math.round(count * trackMinutes) : input.duration
  const sizes = split(count, asked.map((phase) => phase.share))
  const positions = asked.flatMap((phase, i) =>
    Array.from({ length: sizes[i]! }, (_, j) => aim(profile, phase, j, sizes[i]!)),
  )

  // Energy is a rank among all that may sound, as when the set is made.
  const byId = new Map([...input.candidates, ...mustHaves].map((track) => [track.id, track]))
  const scaled = new Map(ranked([...byId.values()]).map((track) => [track.id, track]))
  const chosen = mustHaves.map((track) => scaled.get(track.id)!).sort((a, b) => (a.id < b.id ? -1 : 1))
  const read = (track: Pooled, target: number) => (track.bpm === null ? null : nearest(track.bpm, target))
  const cost = chosen.map((track) =>
    positions.map(({ target, energy }) => {
      const sounds = read(track, target)
      const off = sounds === null ? 0 : (Math.abs(sounds - target) / target) * 1000
      return off + Math.abs(track.energy - energy) / 5
    }),
  )
  const at = chosen.length ? assign(cost) : []

  const together = () => {
    const held = new Map(at.map((position, i) => [position, chosen[i]!]))
    return [...held].filter(([position, track]) => {
      const next = held.get(position + 1)
      return next && sharesArtist(track, next)
    }).length
  }
  const total = () => at.reduce((sum, position, i) => sum + cost[i]![position]!, together() * SAME_ARTIST)
  // The cheapest places may put an artist twice in a row: move or swap while that lowers the sum.
  for (let better = together() > 0; better; ) {
    better = false
    for (let i = 0; i < chosen.length; i++) {
      for (let position = 0; position < positions.length; position++) {
        const before = total()
        const from = at[i]!
        const other = at.indexOf(position)
        if (other === i) continue
        at[i] = position
        if (other >= 0) at[other] = from
        if (total() < before - 1e-9) better = true
        else {
          at[i] = from
          if (other >= 0) at[other] = position
        }
      }
    }
  }

  const held = new Map<number, FixedTrack>(
    chosen.map((track, i) => {
      const { id, titleKey, isrc, artistIds, camelot } = track
      return [at[i]!, { id, titleKey, isrc, artistIds, camelot, bpm: read(track, positions[at[i]!]!.target) }]
    }),
  )
  let index = 0
  const slots = sizes.map((size) => Array.from({ length: size }, () => held.get(index++) ?? null))
  return { slots, duration }
}

/** An entry in sight of a saved set: a track, or a gap. */
export interface SetPlace {
  id: string
  /** Index of its phase. */
  phase: number
  track: Pick<Candidate, 'id' | 'artistIds'> | null
  gap: { bpmFrom: number; bpmTo: number } | null
}

export interface PlaceInSetInput {
  profile: ProfileId
  phases: { key: PhaseKey; bpmFrom: number; bpmTo: number }[]
  /** In the order of the set. */
  entries: SetPlace[]
  /** The one asked for. */
  track: Candidate
  /** Those of the set, to rank the energy among them. */
  others: Candidate[]
  /** The gap asked for: it goes there, however it sounds. */
  gapId?: string
}

/**
 * Where a track asked for goes in a saved set, taking nothing out: the gap whose BPM it fits
 * (one without BPM fits any) or, without one, a new position of a phase, the closest by BPM
 * and energy and not next to the same artist where possible. `bpm` is read next to it.
 */
export function placeInSet({ profile, phases, entries, track, others, gapId }: PlaceInSetInput) {
  const byId = new Map([...others, track].map((t) => [t.id, t]))
  const energy = ranked([...byId.values()]).find((t) => t.id === track.id)!.energy
  const read = (target: number) => (track.bpm === null ? null : nearest(track.bpm, target))
  const cost = (target: number, wanted: number, neighbours: (SetPlace | undefined)[]) => {
    const bpm = read(target)
    return (
      (bpm === null ? 0 : (Math.abs(bpm - target) / target) * 1000) +
      Math.abs(energy - wanted) / 5 +
      neighbours.filter((n) => n?.track && sharesArtist(n.track, track)).length * SAME_ARTIST
    )
  }

  const gaps = entries.flatMap((entry, at) => {
    if (!entry.gap || (gapId && entry.id !== gapId)) return []
    const { bpmFrom, bpmTo } = entry.gap
    const centre = (bpmFrom + bpmTo) / 2
    const bpm = read(centre)
    if (!gapId && bpm !== null && (bpm < bpmFrom || bpm > bpmTo)) return []
    const inPhase = entries.filter((other) => other.phase === entry.phase)
    const wanted = aim(profile, phases[entry.phase]!, inPhase.indexOf(entry), inPhase.length).energy
    return [{ entryId: entry.id, bpm, cost: cost(centre, wanted, [entries[at - 1], entries[at + 1]]) }]
  })
  // Stable: of two as good, the first one.
  const [gap] = gaps.sort((a, b) => a.cost - b.cost)
  if (gap) return { entryId: gap.entryId, bpm: gap.bpm }

  const places = phases.flatMap((phase, p) => {
    const size = entries.filter((entry) => entry.phase === p).length
    const before = entries.filter((entry) => entry.phase < p).length
    return Array.from({ length: size + 1 }, (_, index) => {
      const { target, energy: wanted } = aim(profile, phase, index, size + 1)
      const at = before + index
      return { phase: p, index, bpm: read(target), cost: cost(target, wanted, [entries[at - 1], entries[at]]) }
    })
  })
  const [best] = places.sort((a, b) => a.cost - b.cost)
  return { phase: best!.phase, index: best!.index, bpm: best!.bpm }
}

export interface EngineInput {
  profile: ProfileId
  duration: number
  bpm: number
  seed: number
  candidates: Candidate[]
  /** Songs that cannot be proposed. */
  used: SongRef[]
  popularity?: SetSettings['popularity']
  trackMinutes?: SetSettings['trackMinutes']
  phases?: SetSettings['phases']
  /** To make a set again: the positions of each phase, with the track that stays in it or null. */
  slots?: (FixedTrack | null)[][]
  /** Songs proposed only where there is nothing else. */
  avoid?: SongRef[]
  tastes?: Tastes
}

export function generateSet(input: EngineInput): ProposedPhase[] {
  const { profile, duration, bpm, trackMinutes = SET_LIMITS.trackMinutes.default, tastes = noTastes } = input
  const asked = resolvePhases(profile, bpm, input)
  const shares = asked.map((phase) => phase.share)
  const positions =
    input.slots?.map((phase) => phase.length) ??
    split(Math.max(asked.length, trackCount(duration, trackMinutes)), shares)
  const slots = input.slots?.flat() ?? []
  const fixed = slots.filter((slot) => slot !== null)
  const avoided = songs(input.avoid ?? [])
  const minutes = split(duration, shares)
  const positionsPerHour = Math.ceil(60 / trackMinutes)
  const phases = asked.map((phase, i) => ({
    ...phase,
    energy: energies[profile][phase.key]!,
    minutes: minutes[i]!,
    positions: positions[i]!,
  }))

  const candidates = ranked(input.candidates)

  /** One pass, allowing up to `unknownLimit` tracks without BPM where there would be a gap. */
  function attempt(unknownLimit: number) {
    const next = random(input.seed)
    const taken = songs([...input.used, ...fixed])
    const perArtist = new Map<string, number>()
    let previous: Neighbour | undefined
    /** Last BPM since the last gap, also across tracks without one. */
    let lastBpm: number | undefined
    /** Artists of each position so far; none for a gap. */
    const played: string[][] = []
    /** The track just before, unless a gap is in between. */
    let adjacent: Neighbour | undefined
    /** Position in the whole set, and the track that stays right after the one being chosen. */
    let at = 0
    let unknown = 0
    let total = 0

    /** How far above the cap one of its artists would end up, in the hour that ends here. */
    const excess = (c: Pooled) => {
      const hour = played.slice(1 - positionsPerHour)
      return Math.max(
        0,
        ...c.artistIds.map((id) => hour.filter((ids) => ids.includes(id)).length + 1 - ARTIST_PER_HOUR),
      )
    }

    function choose(list: Pooled[], score: (c: Pooled) => number, clashes: (c: Pooled) => number = () => 0) {
      const scored = list.map((c) => ({ c, rank: [excess(c), Number(avoided.has(c))], score: score(c) + next() * 8 }))
      const first = (rank: (item: (typeof scored)[number]) => number[]) => {
        let best: (typeof scored)[number] | undefined
        let bestRank: number[] = [Infinity]
        for (const item of scored) {
          const of = rank(item)
          if (before(of, bestRank)) {
            best = item
            bestRank = of
          }
        }
        return best?.c
      }
      // What would be chosen with no tastes: they may change the song, never add a clash to it.
      const plain = first((item) => [...item.rank, item.score + liking(tastes, item.c)])
      const most = plain ? clashes(plain) : 0
      return first((item) => [...item.rank, Number(clashes(item.c) > most), item.score])
    }

    const result: ProposedPhase[] = phases.map((phase) => {
      const entries = Array.from({ length: phase.positions }, (_, i): ProposedEntry => {
        const { target, energy } = aim(profile, phase, i, phase.positions)
        const slack = (target * WINDOW) / 100
        const index = at++
        const stays = slots[index]
        if (stays) {
          for (const id of stays.artistIds) perArtist.set(id, (perArtist.get(id) ?? 0) + 1)
          previous = adjacent = stays
          lastBpm = stays.bpm ?? lastBpm
          played.push(stays.artistIds)
          return { trackId: stays.id, bpm: stays.bpm, camelot: stays.camelot }
        }
        const ahead = slots[index + 1] ?? undefined
        const mood = (c: Pooled) =>
          Math.abs(c.popularity - phase.popularity) / 10 +
          Math.abs(c.energy - energy) / 10 +
          c.artistIds.reduce((sum, id) => sum + (perArtist.get(id) ?? 0) * 5, 0) -
          liking(tastes, c)
        const follows = (c: Pooled) =>
          (!previous || !sharesArtist(previous, c)) && (!ahead || !sharesArtist(ahead, c))

        // Half or double speed is read next to what this position looks for.
        const inWindow = candidates
          .map((c) => (c.bpm === null ? c : { ...c, bpm: nearest(c.bpm, target) }))
          .filter((c) => c.bpm !== null && Math.abs(c.bpm - target) <= slack)
        const free = inWindow.filter((c) => !taken.has(c))
        const apart = free.filter(follows)
        const reachable = apart.filter(
          (c) => !jumps(lastBpm, c.bpm) && !jumps(c.bpm, ahead?.bpm ?? null),
        )
        const clashes = (c: Pooled) =>
          Number(!!adjacent && transition(adjacent, c).warnings.length > 0) +
          Number(!!ahead && transition(c, ahead).warnings.length > 0)
        let chosen = choose(
          reachable,
          (c) => (Math.abs(c.bpm! - target) / target) * 1000 + mood(c) + clashes(c) * 100,
          clashes,
        )
        if (!chosen && unknown < unknownLimit) {
          chosen = choose(
            candidates.filter((c) => c.bpm === null && !taken.has(c) && follows(c)),
            mood,
          )
          if (chosen) unknown++
        }

        if (!chosen) {
          adjacent = lastBpm = undefined
          played.push([])
          const gap: GapReason = !inWindow.length ? 'bpm' : !free.length ? 'used' : !apart.length ? 'artist' : 'transition'
          return { gap, bpmFrom: Math.round(target - slack), bpmTo: Math.round(target + slack) }
        }
        total++
        taken.add(chosen)
        for (const id of chosen.artistIds) perArtist.set(id, (perArtist.get(id) ?? 0) + 1)
        previous = adjacent = chosen
        lastBpm = chosen.bpm ?? lastBpm
        played.push(chosen.artistIds)
        return { trackId: chosen.id, bpm: chosen.bpm, camelot: chosen.camelot }
      })
      return {
        key: phase.key,
        minutes: phase.minutes,
        bpmFrom: phase.bpmFrom,
        bpmTo: phase.bpmTo,
        entries,
      }
    })
    return { phases: result, unknown, total }
  }

  // Tracks without BPM are at most a share of the tracks actually proposed.
  let limit = Math.floor((positions.reduce((a, b) => a + b, 0) - fixed.length) * UNKNOWN_SHARE)
  let proposal = attempt(limit)
  while (proposal.unknown > proposal.total * UNKNOWN_SHARE) proposal = attempt(--limit)
  return proposal.phases
}

/** What of an entry says where it is. Removed ones keep their place. */
export interface Placed {
  id: string
  phasePosition: number
  homePhase: number | null
  removed: boolean
}

/**
 * The entries with one moved to `index` of a phase, counted among those in sight
 * without it. Null if there is no such entry or place.
 */
export function moveEntry<T extends Placed>(entries: T[], id: string, phase: number, index: number): T[] | null {
  const moved = entries.find((entry) => entry.id === id && !entry.removed)
  if (!moved) return null
  const others = entries.filter((entry) => entry !== moved)
  const there = others.filter((entry) => entry.phasePosition === phase && !entry.removed)
  if (index > there.length) return null
  // At the end of the phase, also after what was removed from it.
  const after = others.findIndex((entry) => entry.phasePosition > phase)
  const at = index < there.length ? others.indexOf(there[index]!) : after < 0 ? others.length : after
  const homePhase = moved.homePhase ?? moved.phasePosition
  return others.toSpliced(at, 0, { ...moved, phasePosition: phase, homePhase })
}

/**
 * Minutes of each phase after the edits: removing takes the time of the entry away,
 * and moving it takes it along. They always add up to what is left of the set.
 */
export function remainingMinutes(planned: number[], entries: Placed[], trackMinutes: number) {
  const inSight = entries.filter((entry) => !entry.removed)
  const removed = entries.length - inSight.length
  const total = planned.reduce((a, b) => a + b, 0)
  const left = inSight.length ? Math.max(1, Math.round(total - removed * trackMinutes)) : 0
  const weights = planned.map((minutes, phase) => {
    const now = inSight.filter((entry) => entry.phasePosition === phase).length
    const made = entries.filter((entry) => (entry.homePhase ?? entry.phasePosition) === phase).length
    return now ? Math.max(1, minutes + (now - made) * trackMinutes) : 0
  })
  // Only among the phases with something: an empty one lasts nothing.
  const parts = split(left, weights.filter(Boolean))
  return weights.map((weight) => (weight ? parts.shift()! : 0))
}

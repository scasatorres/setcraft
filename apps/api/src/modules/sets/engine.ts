// Pure: no database, network or clock. The same seed and candidates give the same set.
import { PROFILES, SET_LIMITS, type GapReason, type PhaseKey, type ProfileId, type Transition } from '@setcraft/shared'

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

/** BPM of each phase around the chosen one, and which popularity and energy it looks for. */
const curve: Record<ProfileId, Partial<Record<PhaseKey, { from: number; to: number; popularity: number; energy: number }>>> = {
  house: {
    warm: { from: -5, to: -3, popularity: 20, energy: 25 },
    rise: { from: -3, to: 0, popularity: 45, energy: 50 },
    known: { from: -1, to: 1, popularity: 90, energy: 65 },
    peak: { from: 0, to: 3, popularity: 60, energy: 85 },
    close: { from: 2, to: -4, popularity: 90, energy: 40 },
  },
  techno: {
    warm: { from: -6, to: -3, popularity: 20, energy: 25 },
    rise: { from: -3, to: 0, popularity: 45, energy: 55 },
    peak: { from: 0, to: 3, popularity: 60, energy: 90 },
    close: { from: 2, to: -4, popularity: 90, energy: 45 },
  },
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
const POSITIONS_PER_HOUR = 60 / SET_LIMITS.trackMinutes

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

export function transition(previous: Played, next: Played): Transition {
  const percent =
    previous.bpm === null || next.bpm === null ? null : ((next.bpm - previous.bpm) / previous.bpm) * 100
  const warnings: Transition['warnings'] = []
  if (percent !== null && above(percent, IDEAL_JUMP)) warnings.push('bpm')
  if (previous.camelot && next.camelot && clash(previous.camelot, next.camelot)) warnings.push('key')
  return { percent, from: previous.camelot, to: next.camelot, warnings }
}

/** A BPM counted at half or double speed, brought next to the chosen one. */
function nearest(bpm: number, centre: number) {
  let value = bpm
  while (value < centre / Math.SQRT2) value *= 2
  while (value >= centre * Math.SQRT2) value /= 2
  return Math.round(value * 10) / 10
}

/** Splits `total` by the shares: whole parts first, then the largest remainders. */
function split(total: number, shares: number[]) {
  const exact = shares.map((share) => (total * share) / 100)
  const parts = exact.map(Math.floor)
  const byRemainder = exact.map((_, i) => i).sort((a, b) => exact[b]! - parts[b]! - (exact[a]! - parts[a]!) || a - b)
  for (let i = 0, left = total - parts.reduce((a, b) => a + b, 0); i < left; i++) parts[byRemainder[i]!]!++
  // No phase is left without a track.
  for (let i = 0; i < parts.length; i++) {
    if (parts[i]) continue
    parts[parts.indexOf(Math.max(...parts))]!--
    parts[i] = 1
  }
  return parts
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

export interface EngineInput {
  profile: ProfileId
  duration: number
  bpm: number
  seed: number
  candidates: Candidate[]
  /** Songs that cannot be proposed. */
  used: SongRef[]
}

export function generateSet(input: EngineInput): ProposedPhase[] {
  const { profile, duration, bpm } = input
  const shares = PROFILES[profile].phases.map((phase) => phase.share)
  const positions = split(Math.round(duration / SET_LIMITS.trackMinutes), shares)
  const minutes = split(duration, shares)
  const phases = PROFILES[profile].phases.map(({ key }, i) => ({
    ...curve[profile][key]!,
    key,
    minutes: minutes[i]!,
    positions: positions[i]!,
  }))

  const sorted = [...input.candidates].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const popularity = percentiles(sorted.map((c) => c.popularity))
  const energy = percentiles(sorted.map((c) => c.energy))
  const candidates = sorted.map((c) => ({
    ...c,
    bpm: c.bpm === null ? null : nearest(c.bpm, bpm),
    camelot: camelot(c.key, c.mode),
    popularity: popularity(c.popularity),
    energy: energy(c.energy),
  }))
  type Pooled = (typeof candidates)[number]

  /** One pass, allowing up to `unknownLimit` tracks without BPM where there would be a gap. */
  function attempt(unknownLimit: number) {
    const next = random(input.seed)
    const taken = songs(input.used)
    const perArtist = new Map<string, number>()
    let previous: Pooled | undefined
    /** Last BPM since the last gap, also across tracks without one. */
    let lastBpm: number | undefined
    /** Artists of each position so far; none for a gap. */
    const played: string[][] = []
    /** The track just before, unless a gap is in between. */
    let adjacent: Pooled | undefined
    let unknown = 0
    let total = 0

    /** How far above the cap one of its artists would end up, in the hour that ends here. */
    const excess = (c: Pooled) => {
      const hour = played.slice(1 - POSITIONS_PER_HOUR)
      return Math.max(
        0,
        ...c.artistIds.map((id) => hour.filter((ids) => ids.includes(id)).length + 1 - ARTIST_PER_HOUR),
      )
    }

    function choose(list: Pooled[], score: (c: Pooled) => number) {
      let best: Pooled | undefined
      let bestRank: [number, number] = [Infinity, Infinity]
      for (const c of list) {
        const rank: [number, number] = [excess(c), score(c) + next() * 8]
        if (rank[0] < bestRank[0] || (rank[0] === bestRank[0] && rank[1] < bestRank[1])) {
          best = c
          bestRank = rank
        }
      }
      return best
    }

    const result: ProposedPhase[] = phases.map((phase) => {
      const entries = Array.from({ length: phase.positions }, (_, i): ProposedEntry => {
        const along = phase.positions === 1 ? 0.5 : i / (phase.positions - 1)
        const target = bpm + phase.from + (phase.to - phase.from) * along
        const slack = (target * WINDOW) / 100
        const breather = profile === 'techno' && phase.key === 'peak' && i === Math.floor(phase.positions / 2)
        const mood = (c: Pooled) =>
          Math.abs(c.popularity - phase.popularity) / 10 +
          Math.abs(c.energy - (breather ? BREATHER : phase.energy)) / 10 +
          c.artistIds.reduce((sum, id) => sum + (perArtist.get(id) ?? 0) * 5, 0)
        const follows = (c: Pooled) => !previous || !sharesArtist(previous, c)

        const inWindow = candidates.filter((c) => c.bpm !== null && Math.abs(c.bpm - target) <= slack)
        const free = inWindow.filter((c) => !taken.has(c))
        const apart = free.filter(follows)
        const reachable = apart.filter(
          (c) => lastBpm === undefined || !above(((c.bpm! - lastBpm) / lastBpm) * 100, MAX_JUMP),
        )
        let chosen = choose(
          reachable,
          (c) =>
            (Math.abs(c.bpm! - target) / target) * 1000 +
            mood(c) +
            (adjacent && transition(adjacent, c).warnings.length ? 100 : 0),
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
        bpmFrom: bpm + phase.from,
        bpmTo: bpm + phase.to,
        entries,
      }
    })
    return { phases: result, unknown, total }
  }

  // Tracks without BPM are at most a share of the tracks actually proposed.
  let limit = Math.floor(positions.reduce((a, b) => a + b, 0) * UNKNOWN_SHARE)
  let proposal = attempt(limit)
  while (proposal.unknown > proposal.total * UNKNOWN_SHARE) proposal = attempt(--limit)
  return proposal.phases
}

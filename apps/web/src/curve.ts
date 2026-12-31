// The curve of a set, as numbers: one column per position, a track or a gap.
import type { PhaseKey, SetDetail } from '@setcraft/shared'

export const CURVE = { width: 1000, height: 120 } as const

/** BPM above and below the chosen one that the scale shows at least. */
const MIN_RANGE = 8
/** Distance from the middle to the ends of the scale, where its labels are. */
const REACH = 52

type Box = { position: number; x: number; y: number; width: number; height: number }
/** A gap, or a track without energy: told apart by their shape. */
type Empty = Box & { kind: 'gap' | 'noEnergy'; phase: PhaseKey }

const span = (values: number[]) => (values.length ? { min: Math.min(...values), max: Math.max(...values) } : null)
/** Energy as it is told: out of ten. */
const level = (energy: number) => Math.round(energy * 10)

export function curve(phases: SetDetail['phases'], centre: number) {
  const columns = phases.flatMap((phase) => phase.entries.map((entry) => ({ phase: phase.key, entry })))
  const tracks = columns.flatMap(({ entry }) => (entry.type === 'track' ? [entry] : []))
  const bpms = tracks.flatMap((track) => (track.bpm === null ? [] : [track.bpm]))
  const energies = (list: typeof tracks) => list.flatMap((track) => (track.energy === null ? [] : [track.energy]))
  const range = Math.ceil(Math.max(MIN_RANGE, ...bpms.map((bpm) => Math.abs(bpm - centre))))
  const column = CURVE.width / columns.length

  const bars: (Box & { phase: PhaseKey })[] = []
  /** Where there is no energy to draw. */
  const boxes: Empty[] = []
  /** The line of BPM breaks at gaps and unknown BPM. */
  const runs: [number, number][][] = [[]]
  const marks: { position: number; mark: '' | '!' | '?' }[] = []
  /** Height of the BPM of each column in the drawing, if it has one. */
  const dots: (number | null)[] = []

  columns.forEach(({ phase, entry }, i) => {
    const { position } = entry
    const x = i * column
    const box = (top: number) => ({ position, x: x + 3, y: top, width: column - 6, height: CURVE.height - 1 - top })
    if (entry.type === 'gap') boxes.push({ ...box(106), kind: 'gap', phase })
    else if (entry.energy === null) boxes.push({ ...box(84), kind: 'noEnergy', phase })
    else {
      // Seen also with no energy at all.
      const height = Math.max(2, entry.energy * CURVE.height)
      bars.push({ position, phase, x: x + 2, y: CURVE.height - height, width: column - 4, height })
    }
    const y = entry.type === 'track' && entry.bpm !== null ? CURVE.height / 2 - ((entry.bpm - centre) / range) * REACH : null
    dots.push(y)
    if (y === null) runs.push([])
    else runs.at(-1)!.push([x + column / 2, y])
    const warned = entry.type === 'track' && !!entry.transition?.warnings.length
    const missing = entry.type === 'gap' || entry.bpm === null || entry.camelot === null
    marks.push({ position, mark: warned ? '!' : missing ? '?' : '' })
  })

  const lines = runs
    .filter((run) => run.length)
    .map((run) => {
      // One point alone draws nothing: a short stroke.
      const [x, y] = run[0]!
      const points: [number, number][] = run.length > 1 ? run : [[x - column / 4, y], [x + column / 4, y]]
      return points.map((point) => point.join(',')).join(' ')
    })

  const energy = span(energies(tracks))
  return {
    bars,
    boxes,
    lines,
    marks,
    dots,
    range,
    bpm: span(bpms.map(Math.round)),
    energy: energy && { min: level(energy.min), max: level(energy.max) },
    // A phase left with nothing has no average to tell.
    phases: phases.filter((phase) => phase.entries.length).map((phase) => {
      const known = energies(phase.entries.flatMap((entry) => (entry.type === 'track' ? [entry] : [])))
      return { key: phase.key, energy: known.length ? level(known.reduce((a, b) => a + b, 0) / known.length) : null }
    }),
    warnings: marks.filter((item) => item.mark === '!').length,
    gaps: columns.length - tracks.length,
    noBpm: tracks.length - bpms.length,
    noEnergy: tracks.length - energies(tracks).length,
  }
}

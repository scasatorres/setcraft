// Moving a track, with the keyboard or by dragging, and what the list says meanwhile.
import type { SetDetail, SetEntry } from '@setcraft/shared'
import { computed, nextTick, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { entryPlace, placeOf, step, type Place } from './entries'
import type { useSetEditing } from './useSetEditing'

/** How long over a closed phase opens it, and how far to move before another one does. */
const DWELL = 600
const SLACK = 24

export function useTrackMoves(
  set: () => SetDetail,
  { tracks, editing, moving, grabbed, shown, openPhase, showPhase, announcement, moveEntry, focusOn }: ReturnType<typeof useSetEditing>,
) {
  const { t } = useI18n()

  /** What comes before each entry: a transition read for another order says nothing. */
  const before = (phases: SetDetail['phases']) => {
    const ids = phases.flatMap((phase) => phase.entries.map((entry) => entry.id))
    return new Map(ids.map((id, i) => [id, ids[i - 1]]))
  }
  const readBefore = computed(() => before(set().phases))
  const shownBefore = computed(() => before(shown.value))
  // While it is held nothing changes; once dropped, until the answer comes, what no longer holds goes.
  const transitionOf = (entry: SetEntry | undefined) =>
    entry?.type === 'track' && (grabbed.value || readBefore.value.get(entry.id) === shownBefore.value.get(entry.id))
      ? entry.transition
      : null

  /** Where a track is, to be said. */
  function whereabouts(id: string) {
    const { phase, index } = placeOf(shown.value, id)
    const { entries, key: name } = shown.value[phase]!
    const title = tracks.value.find((track) => track.id === id)!.title
    return t('set.edit.position', { title, n: index + 1, total: entries.length, phase: t(`phases.${name}`) })
  }

  async function move(id: string, place: Place, focus: 'move' | 'more') {
    if (await moveEntry(id, place)) await focusOn(id, focus)
  }

  const staysPut = (id: string, place: Place) => {
    const from = placeOf(set().phases, id)
    return from.phase === place.phase && from.index === place.index
  }

  /** Moving the focused row in the page takes the focus from it for a moment. */
  let shifting = false

  function cancelMove() {
    if (!grabbed.value) return
    grabbed.value = false
    moving.value = null
    announcement.value = t('set.edit.cancelled')
  }

  async function onHandleKey(event: KeyboardEvent, id: string) {
    const drop = event.key === 'Enter' || event.key === ' '
    if (!grabbed.value) {
      if (!drop) return
      event.preventDefault()
      if (editing.value || event.repeat) return
      grabbed.value = true
      moving.value = { id, ...placeOf(set().phases, id) }
      announcement.value = t('set.edit.grabbed', { title: tracks.value.find((track) => track.id === id)!.title })
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      const place = step(shown.value, id, event.key === 'ArrowUp' ? -1 : 1)
      if (!place) return
      shifting = true
      moving.value = { id, ...place }
      await focusOn(id, 'move')
      shifting = false
      announcement.value = whereabouts(id)
    } else if (drop) {
      event.preventDefault()
      if (event.repeat) return
      const { phase, index } = moving.value!
      if (staysPut(id, { phase, index })) return cancelMove()
      grabbed.value = false
      await move(id, { phase, index }, 'move')
    } else if (event.key === 'Escape') {
      event.preventDefault()
      shifting = true
      cancelMove()
      await focusOn(id, 'move')
      shifting = false
    } else if (event.key === 'Tab') cancelMove()
  }

  function onHandleBlur() {
    if (!shifting) cancelMove()
  }

  // Dragging: a closed phase takes what is dropped on it, and opens if held over it a moment.

  /** The phase under what is being dragged. */
  const over = ref<number | null>(null)
  let dwell: ReturnType<typeof setTimeout> | undefined
  let dwellOn: number | null = null
  let at = { x: 0, y: 0 }
  /** Where the last one was opened: another one needs the pointer to move on. */
  let openedAt: { x: number; y: number } | null = null
  /** Native dragging with a mouse says `dragover`; a finger, the other two. */
  const following = ['dragenter', 'dragover', 'drop', 'pointermove', 'touchmove'] as const

  function wait(phase: number | null) {
    if (phase === dwellOn) return
    clearTimeout(dwell)
    dwellOn = phase
    if (phase !== null) dwell = setTimeout(() => open(phase), DWELL)
  }

  async function open(phase: number) {
    const card = () => document.querySelector(`[data-phase-card="${phase}"]`)?.getBoundingClientRect().top ?? 0
    const before = card()
    openedAt = { ...at }
    dwellOn = null
    showPhase(phase)
    await nextTick()
    // The one above closed: the card stays under the pointer.
    window.scrollBy?.(0, card() - before)
  }

  /** The row in hand, as it lies in a list: the hole it leaves says where it would go. */
  let dragged: HTMLElement | null = null
  /** A row is being dragged: nothing that sums up the set changes meanwhile. */
  const dragging = ref(false)

  /** A closed phase shows no hole of its own, so the one there is speaks for it. */
  function sayTarget() {
    const list = dragged?.parentElement
    if (!list) return
    const id = dragged!.dataset.entry!
    const here = Number(list.dataset.phase)
    const to =
      over.value === null || over.value === here
        ? { phase: here, index: [...list.querySelectorAll(':scope > [data-entry]')].indexOf(dragged!) }
        : entryPlace(set().phases, id, over.value)
    dragged!.dataset.hole = t('set.edit.hole', { phase: t(`phases.${set().phases[to.phase]!.key}`), n: to.index + 1 })
  }

  function follow(event: Event) {
    const { clientX: x, clientY: y } = (event as TouchEvent).touches?.[0] ?? (event as PointerEvent)
    at = { x, y }
    const card = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-phase-card]')
    over.value = card ? Number(card.dataset.phaseCard) : null
    // A card takes the drop, closed or not: otherwise the browser reports the drag as cancelled.
    // WebKit asks on entering too, and for the effect the drag allows.
    if (card && (event.type === 'dragenter' || event.type === 'dragover' || event.type === 'drop')) {
      event.preventDefault()
      const { dataTransfer } = event as DragEvent
      if (dataTransfer) dataTransfer.dropEffect = 'move'
    }
    sayTarget()
    const moved = !openedAt || Math.hypot(x - openedAt.x, y - openedAt.y) > SLACK
    wait(over.value === openPhase.value || !moved ? null : over.value)
  }

  function endDrag() {
    for (const type of following) document.removeEventListener(type, follow, true)
    wait(null)
    openedAt = null
    over.value = null
    dragged = null
    dragging.value = false
  }
  onUnmounted(endDrag)

  function onDragStart(item: HTMLElement) {
    dragged = item
    dragging.value = true
    for (const type of following) document.addEventListener(type, follow, { capture: true })
  }

  /** `place` is where the list left it; over another phase, that one wins. */
  async function onDrop(id: string, place: Place, cancelled = false) {
    const target = over.value
    endDrag()
    if (cancelled || editing.value) return
    const to = target === null || target === place.phase ? place : entryPlace(set().phases, id, target)
    if (!staysPut(id, to)) await move(id, to, 'move')
  }

  return { transitionOf, move, onHandleKey, onHandleBlur, onDragStart, onDrop, over, dragging }
}

// Moving a track, with the keyboard or by dragging, and what the list says meanwhile.
import type { SetDetail, SetEntry } from '@setcraft/shared'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { placeOf, step, type Place } from './entries'
import type { useSetEditing } from './useSetEditing'

export function useTrackMoves(
  set: () => SetDetail,
  { tracks, editing, moving, grabbed, shown, announcement, edit, focusOn }: ReturnType<typeof useSetEditing>,
) {
  const { t } = useI18n()

  /** What comes before each entry: a transition read for another order says nothing. */
  const before = (phases: SetDetail['phases']) => {
    const ids = phases.flatMap((phase) => phase.entries.map((entry) => entry.id))
    return new Map(ids.map((id, i) => [id, ids[i - 1]]))
  }
  const readBefore = computed(() => before(set().phases))
  const shownBefore = computed(() => before(shown.value))
  const transitionOf = (entry: SetEntry | undefined) =>
    entry?.type === 'track' && readBefore.value.get(entry.id) === shownBefore.value.get(entry.id) ? entry.transition : null

  /** Where a track is, to be said. */
  function whereabouts(key: 'position' | 'moved', id: string) {
    const { phase, index } = placeOf(shown.value, id)
    const { entries, key: name } = shown.value[phase]!
    const title = tracks.value.find((track) => track.id === id)!.title
    return t(`set.edit.${key}`, { title, n: index + 1, total: entries.length, phase: t(`phases.${name}`) })
  }

  async function move(id: string, place: Place, focus: 'move' | 'more') {
    moving.value = { id, ...place }
    if (!(await edit(id, { move: place }))) return
    announcement.value = whereabouts('moved', id)
    await focusOn(id, focus)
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
      announcement.value = whereabouts('position', id)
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

  async function onDrop(id: string, place: Place) {
    if (editing.value || staysPut(id, place)) return
    await move(id, place, 'move')
  }

  return { transitionOf, move, onHandleKey, onHandleBlur, onDrop }
}

// The changes to the entries of the set on screen, with what is said about them.
import type { Alternative, BanEntry, EditEntry, SetDetail, SetEntry } from '@setcraft/shared'
import { computed, nextTick, onUnmounted, ref, type Ref, type ShallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import type { Written } from './components/CorrectionDialog.vue'
import { movedTo, phaseOf, type Place, type TrackEntry } from './entries'
import { useSetsStore } from './stores/sets'
import { useToastsStore, type Toast } from './stores/toasts'

interface Screen {
  set: Ref<SetDetail | null>
  /** Focusable, around everything: the entries are looked up in it. */
  region: Readonly<ShallowRef<HTMLElement | null>>
  title: Readonly<ShallowRef<HTMLElement | null>>
  unreadBox: Readonly<ShallowRef<HTMLElement | null>>
  /** The set turned out not to be there. */
  gone: () => Promise<void>
  /** `false` once the screen was left. */
  isHere: () => boolean
}

export function useSetEditing({ set, region, title, unreadBox, gone, isHere }: Screen) {
  const { t } = useI18n()
  const router = useRouter()
  const store = useSetsStore()
  const toasts = useToastsStore()

  const entries = computed(() => set.value?.phases.flatMap((phase) => phase.entries) ?? [])
  const tracks = computed(() => entries.value.flatMap((entry) => (entry.type === 'track' ? [entry] : [])))
  const gaps = computed(() => entries.value.length - tracks.value.length)
  const pinned = computed(() => tracks.value.filter((track) => track.pinned).length)
  const free = computed(() => entries.value.length - pinned.value)

  // Editing the entries: one change at a time, over the last revision read.

  /** An edit that was asked for and not answered yet. */
  const editing = ref(false)
  /** The entry being moved and where it is shown meanwhile. */
  const moving = ref<(Place & { id: string }) | null>(null)
  /** Taken with the keyboard and not dropped yet. */
  const grabbed = ref(false)
  /** The last one removed, to bring it back. Without title, a gap. */
  const lastRemoved = ref<{ id: string; title: string | null } | null>(null)
  /** The set changed elsewhere and could not be read again: what is on screen is old, so it stays said. */
  const unread = ref(false)
  /** The last edit failed because a song or an artist of it is banned. */
  let banned = false
  /** The notification that offers to undo, and the one of the last failure. */
  let offer: number | undefined
  let failure: number | undefined
  const announcement = ref('')
  const regenerating = ref(false)

  const shown = computed(() => {
    const phases = set.value?.phases ?? []
    return moving.value ? movedTo(phases, moving.value.id, moving.value) : phases
  })

  // One phase is open at a time. While a track is being moved, the one it is over.
  const chosen = ref(0)
  const openPhase = computed(() => moving.value?.phase ?? chosen.value)

  /** Opens the phase of an entry, if the set has it. While a move lasts, the move decides. */
  function showEntry(id: string) {
    const at = phaseOf(set.value?.phases ?? [], id)
    if (at >= 0) chosen.value = at
  }

  const showPhase = (index: number) => (chosen.value = index)

  /** The control of an entry or of its detail, after the list is drawn again. Else, its row. */
  async function focusOn(id: string, action: 'move' | 'more' | 'remove' | 'alternatives' | 'open') {
    showEntry(id)
    await nextTick()
    const find = (selector: string) => region.value?.querySelector<HTMLElement>(selector)
    const control =
      find(`[data-detail="${id}"] [data-action="${action}"]`) ??
      find(`[data-entry="${id}"] [data-action="${action}"]`) ??
      find(`[data-entry="${id}"] [data-action="open"]`)
    control?.focus()
    // Focusing what already has the focus does not scroll, and the row may have moved.
    control?.scrollIntoView?.({ block: 'nearest' })
  }

  const undoAction = () => ({ label: t('set.edit.undo'), undo: true, run: () => (busy() ? false : void undo()) })

  /** Shows a notification with "Deshacer" for the last removed. */
  function offerUndo(toast: Omit<Toast, 'action'>) {
    offer = toasts.notify({ ...toast, action: undoAction() })
    return offer
  }

  const removedToast = (): Omit<Toast, 'action'> => {
    const { title } = lastRemoved.value!
    return {
      kind: 'done',
      title: title === null ? t('set.edit.gapRemoved') : t('set.edit.removed', { title }),
      text: t('set.edit.recalculated'),
    }
  }

  /** There is nothing left to bring back. */
  function forget() {
    lastRemoved.value = null
    toasts.withdraw(offer)
  }

  // What offers to undo belongs to this screen, and so does the wait.
  onUnmounted(() => {
    if (lastRemoved.value) toasts.dismiss(offer)
    toasts.dismiss(failure)
    if (regenerating.value) toasts.progress = null
  })

  type Answer = Awaited<ReturnType<typeof store.edit>>

  /** True once the change is made and shown. Otherwise the set is read again if it may have changed. */
  async function change(send: (asked: SetDetail) => Promise<Answer>) {
    const asked = set.value!
    editing.value = true
    // Read before what is pressed takes its notification away.
    const offering = offer !== undefined && toasts.current?.id === offer && !!toasts.current.action
    // The failure that made way may be what carried "Deshacer".
    const carried = offering && offer === failure
    toasts.dismiss(failure)
    unread.value = false
    banned = false
    announcement.value = ''
    const result = await send(asked)
    let read: Answer | 'missing' = result
    if (result === 'stale' || result === 'failed' || result === 'gone' || result === 'taken') {
      read = await store.get(asked.id)
    }
    if (!isHere()) return false
    editing.value = false
    if (read === 'expired') {
      await router.push('/entrar')
      return false
    }
    if (read === 'missing') {
      moving.value = null
      await gone()
      return false
    }
    // What could not be read leaves what there was.
    if (typeof read === 'object') set.value = read
    // Whoever was being moved stays in sight, moved or back where it was.
    if (moving.value) showEntry(moving.value.id)
    moving.value = null
    if (typeof result === 'object') {
      // The removal is still there to be undone, unless this change brought it back.
      if (carried && lastRemoved.value && !entries.value.some((entry) => entry.id === lastRemoved.value!.id)) offerUndo(removedToast())
      return true
    }
    // Nothing is known to be saved: "Deshacer" stays, unless the set read already has it back.
    if (entries.value.some((entry) => entry.id === lastRemoved.value?.id)) lastRemoved.value = null
    const undoable = offering && !!lastRemoved.value
    if (result === 'catalog' || result === 'limit' || result === 'failed' || result === 'taken' || result === 'banned') {
      banned = result === 'banned'
      sayProblem(result, undoable)
    } else if (typeof read === 'object') sayProblem('stale', undoable)
    else {
      unread.value = true
      if (undoable) offerUndo(removedToast())
    }
    await nextTick()
    if (unread.value) unreadBox.value?.focus()
    // What was pressed may be gone with the old set.
    else if (document.activeElement === document.body) title.value?.focus()
    return false
  }

  function sayProblem(problem: 'stale' | 'failed' | 'catalog' | 'taken' | 'limit' | 'banned', undoable: boolean) {
    const toast: Omit<Toast, 'action'> = {
      kind: problem === 'stale' ? 'warning' : 'error',
      title: t(`set.edit.${problem}.title`),
      text: t(`set.edit.${problem}.text`),
      focus: 'toast',
    }
    failure = undoable ? offerUndo(toast) : toasts.notify(toast)
  }

  async function edit(
    entryId: string,
    asked: { pinned: boolean } | { removed: boolean } | { move: Place } | { trackId: string },
  ) {
    let discarded = false
    const done = await change(async (from) => {
      const result = await store.edit(from.id, entryId, { revision: from.revision, ...asked } as EditEntry)
      discarded = result === 'gone'
      return result
    })
    // Discarded elsewhere, or banned: there is nothing left to bring back.
    if ((discarded || banned) && lastRemoved.value?.id === entryId) forget()
    return done
  }

  const busy = () => editing.value || grabbed.value

  async function pin(id: string, pinned: boolean) {
    if (busy()) return
    // The switch stays where it is, with the focus and the scroll.
    await edit(id, { pinned })
  }

  async function removeEntry(entry: SetEntry) {
    if (busy()) return
    if (!(await edit(entry.id, { removed: true }))) return
    lastRemoved.value = { id: entry.id, title: entry.type === 'track' ? entry.title : null }
    // The control that was pressed is gone.
    offerUndo({ ...removedToast(), focus: 'action' })
  }

  async function undo() {
    if (busy()) return
    const { id, title } = lastRemoved.value!
    if (!(await edit(id, { removed: false }))) return
    lastRemoved.value = null
    await focusOn(id, title === null ? 'remove' : 'open')
  }

  // Banning a track or one of its artists.

  /** `artistId` is `''` to ban the track. `close` puts away what asked for it. */
  async function ban({ id, title, artists, artistIds }: TrackEntry, artistId: string, close: () => void) {
    if (busy()) return
    const name = artists[artistIds.indexOf(artistId)]
    close()
    const before = tracks.value.length
    const done = await change((from) => {
      const asked: BanEntry = artistId
        ? { revision: from.revision, kind: 'artist', artistId }
        : { revision: from.revision, kind: 'track' }
      return store.ban(from.id, id, asked)
    })
    if (!done) return
    lastRemoved.value = null
    // The control that was pressed is gone.
    toasts.notify({
      kind: 'done',
      title: artistId ? t('set.ban.doneArtist', { name }) : t('set.ban.doneTrack', { title }),
      text: t('set.ban.doneText', before - tracks.value.length),
      action: { label: t('set.ban.toAccount'), to: '/cuenta' },
      focus: 'toast',
    })
  }

  // Corrections, alternatives and making the set again.

  async function correct(entryId: string, written: Written) {
    if (busy()) return
    const done = await change((from) => store.correct(from.id, entryId, { revision: from.revision, ...written }))
    if (!done) return
    const restored = written.bpm === null && written.camelot === null
    toasts.notify({ kind: 'done', text: t(restored ? 'set.correct.restored' : 'set.correct.saved') })
    // The button that opened the dialog may be gone.
    await focusOn(entryId, 'more')
  }

  async function useAlternative(entryId: string, alternative: Alternative) {
    if (busy()) return
    if (!(await edit(entryId, { trackId: alternative.trackId }))) return
    toasts.notify({ kind: 'done', text: t('set.alternatives.used', { title: alternative.title }) })
    await focusOn(entryId, 'alternatives')
  }

  /** The alternatives could not be asked for over this set: it is read again. */
  async function staleSet() {
    await change(async () => 'stale')
  }

  async function regenerate(close: () => void) {
    if (busy()) return
    close()
    regenerating.value = true
    let revision = 0
    let unconfirmed = false
    const waiting = change(async (from) => {
      revision = from.revision
      const result = await store.regenerate(from.id, from.revision)
      unconfirmed = result === 'failed'
      return result
    })
    // The wait takes the place of the last notification, once the change has seen if it offered to undo.
    toasts.dismiss(toasts.current?.id)
    toasts.progress = { title: t('set.regenerate.searching'), text: t('set.regenerate.pinnedStay') }
    const done = await waiting
    // Whoever left has nothing to be told.
    if (!isHere()) return
    regenerating.value = false
    toasts.progress = null
    // What was removed is discarded, also when only the answer was lost.
    if (done || (unconfirmed && set.value!.revision !== revision)) forget()
    if (done) toasts.notify({ kind: 'done', text: t('set.regenerate.done') })
  }

  return {
    entries,
    tracks,
    gaps,
    pinned,
    free,
    editing,
    moving,
    grabbed,
    shown,
    openPhase,
    showEntry,
    showPhase,
    unread,
    announcement,
    busy,
    edit,
    focusOn,
    pin,
    removeEntry,
    ban,
    correct,
    useAlternative,
    staleSet,
    regenerate,
  }
}

// The changes to the entries of the set on screen, with what is said about them.
import type { Alternative, BanEntry, EditEntry, MustHaveDone, SetDetail, SetEntry, TrackRef, VoteValue } from '@setcraft/shared'
import { computed, nextTick, onUnmounted, ref, type Ref, type ShallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import type { Written } from './components/CorrectionDialog.vue'
import { movedTo, phaseOf, placeOf, trackIdOf, type Place, type TrackEntry } from './entries'
import { useSetsStore } from './stores/sets'
import { useToastsStore, type Toast } from './stores/toasts'
import { useVotesStore } from './stores/votes'

/** The last removal or move, to take it back. */
interface Undoable {
  id: string
  /** `null` for a gap. */
  title: string | null
  /** Where the moved one was and is, and the mark it had. Without it, it was removed. */
  move?: { from: Place; to: Place; pinned: boolean }
  /** What adding it as a must-have did. */
  added?: MustHaveDone
  /** The song of a removed must-have: it may be added again from elsewhere. */
  song?: string
  /** What its notification says. */
  toast: () => Omit<Toast, 'action'>
}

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
  const votes = useVotesStore()

  const entries = computed(() => set.value?.phases.flatMap((phase) => phase.entries) ?? [])
  const tracks = computed(() => entries.value.flatMap((entry) => (entry.type === 'track' ? [entry] : [])))
  const gaps = computed(() => entries.value.length - tracks.value.length)
  /** A must-have counts as one, pinned or not: that is the mark it shows. */
  const mustHaves = computed(() => tracks.value.filter((track) => track.mustHave).length)
  /** Those that making the set again leaves where they are. */
  const kept = computed(() => tracks.value.filter((track) => track.pinned || track.mustHave).length)
  const free = computed(() => entries.value.length - kept.value)

  // Editing the entries: one change at a time, over the last revision read.

  /** An edit that was asked for and not answered yet. */
  const editing = ref(false)
  /** The entry being moved and where it is shown meanwhile. */
  const moving = ref<(Place & { id: string }) | null>(null)
  /** Taken with the keyboard and not dropped yet. */
  const grabbed = ref(false)
  const last = ref<Undoable | null>(null)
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
  async function focusOn(id: string, action: 'move' | 'more' | 'remove' | 'alternatives' | 'open' | 'must-have') {
    showEntry(id)
    await nextTick()
    const find = (selector: string) => region.value?.querySelector<HTMLElement>(selector)
    const control =
      find(`[data-detail="${id}"] [data-action="${action}"]`) ??
      // In the phone deck the row is put away: the card speaks for it.
      find(`[data-deck] [data-detail="${id}"] h2`) ??
      find(`[data-entry="${id}"] [data-action="${action}"]`) ??
      find(`[data-entry="${id}"] [data-action="open"]`)
    control?.focus()
    // Focusing what already has the focus does not scroll, and the row may have moved.
    control?.scrollIntoView?.({ block: 'nearest' })
  }

  const undoAction = () => ({ label: t('set.edit.undo'), undo: true, run: () => (busy() ? false : void undo()) })

  /** Shows a notification with "Deshacer" for the last removal or move. */
  function offerUndo(toast: Omit<Toast, 'action'>) {
    offer = toasts.notify({ ...toast, action: undoAction() })
    return offer
  }

  /** Still done, as the set was last read: there is something to take back. */
  function pending({ id, move, added, song }: Undoable) {
    if (added) return tracks.value.some((track) => track.id === id && track.mustHave)
    if (!move) return !entries.value.some((entry) => entry.id === id) && !tracks.value.some((track) => track.mustHave && track.url === song)
    if (!entries.value.some((entry) => entry.id === id)) return false
    const { phase, index } = placeOf(set.value!.phases, id)
    return phase === move.to.phase && index === move.to.index
  }

  /** There is nothing left to bring back. */
  function forget() {
    last.value = null
    toasts.withdraw(offer)
  }

  // What offers to undo belongs to this screen, and so does the wait.
  onUnmounted(() => {
    if (last.value) toasts.dismiss(offer)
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
    if (result === 'stale' || result === 'failed' || result === 'gone' || result === 'taken' || result === 'full' || result === 'already') {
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
      // What there was to undo is still there, unless this change took it back.
      if (carried && last.value && pending(last.value)) offerUndo(last.value.toast())
      return true
    }
    // Nothing is known to be saved: "Deshacer" stays, unless the set read already has it back.
    if (last.value && !pending(last.value)) last.value = null
    const undoable = offering && !!last.value
    const said = ['catalog', 'limit', 'failed', 'taken', 'banned', 'full', 'already'] as const
    const problem = said.find((one) => one === result)
    if (problem) {
      banned = result === 'banned'
      sayProblem(problem, undoable)
    } else if (typeof read === 'object') sayProblem('stale', undoable)
    else {
      unread.value = true
      if (undoable) offerUndo(last.value!.toast())
    }
    await nextTick()
    if (unread.value) unreadBox.value?.focus()
    // What was pressed may be gone with the old set.
    else if (document.activeElement === document.body) title.value?.focus()
    return false
  }

  function sayProblem(problem: 'stale' | 'failed' | 'catalog' | 'taken' | 'limit' | 'banned' | 'full' | 'already', undoable: boolean) {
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
    asked: { pinned: boolean } | { removed: boolean } | { move: Place & { pinned?: boolean } } | { trackId: string },
  ) {
    let discarded = false
    const done = await change(async (from) => {
      const result = await store.edit(from.id, entryId, { revision: from.revision, ...asked } as EditEntry)
      // Only bringing one back is refused as already there.
      discarded = result === 'gone' || result === 'already'
      return result
    })
    // Discarded elsewhere, back already, or banned: there is nothing left to bring back.
    if ((discarded || banned) && last.value?.id === entryId) forget()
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
    const title = entry.type === 'track' ? entry.title : null
    last.value = {
      id: entry.id,
      title,
      song: entry.type === 'track' && entry.mustHave ? entry.url : undefined,
      toast: () => ({
        kind: 'done',
        title: title === null ? t('set.edit.gapRemoved') : t('set.edit.removed', { title }),
        text: t('set.edit.recalculated'),
      }),
    }
    // The control that was pressed is gone.
    offerUndo({ ...last.value.toast(), focus: 'action' })
  }

  const forced = () => tracks.value.filter((track) => track.transition?.warnings.length).length

  /** Moves a track, which pins it, and offers to take both back. */
  async function moveEntry(id: string, to: Place) {
    const from = placeOf(set.value!.phases, id)
    const { title, pinned, mustHave } = tracks.value.find((track) => track.id === id)!
    const hot = forced()
    moving.value = { id, ...to }
    if (!(await edit(id, { move: to }))) return false
    const { key, entries: there } = set.value!.phases[to.phase]!
    const said = { title, n: to.index + 1, total: there.length, phase: t(`phases.${key}`) }
    const now = forced()
    last.value = {
      id,
      title,
      move: { from, to, pinned },
      // A must-have never gets pinned by moving it, so nothing says it does.
      toast: () => ({
        kind: 'done',
        text:
          from.phase === to.phase
            ? t(mustHave ? 'set.edit.movedWithinMustHave' : 'set.edit.movedWithin', said)
            : t(mustHave ? 'set.edit.movedToMustHave' : 'set.edit.movedTo', said),
        detail: [t('set.edit.moved', said), now === hot ? '' : t('set.edit.forced', now)].filter(Boolean).join(' '),
      }),
    }
    offerUndo(last.value.toast())
    return true
  }

  /** Puts a track the catalog knows in the set, in the gap `gapId` if given. */
  async function addMustHave(track: TrackRef, gapId?: string) {
    if (busy()) return
    let added: { done: MustHaveDone; entryId: string } | undefined
    const done = await change(async (from) => {
      const asked = { revision: from.revision, trackId: track.id, ...(gapId && { entryId: gapId }) }
      const result = await store.addMustHave(from.id, asked)
      if (typeof result !== 'object') return result
      added = result
      return result.set
    })
    if (!done) return
    const { done: how, entryId: id } = added!
    showEntry(id)
    const { phase, index } = placeOf(set.value!.phases, id)
    const said = { title: track.title, phase: t(`phases.${set.value!.phases[phase]!.key}`), n: index + 1 }
    last.value = {
      id,
      title: track.title,
      added: how,
      toast: () => ({ kind: 'done', text: t(`set.mustHave.${how}`, said) }),
    }
    // What was pressed is gone with its dialog.
    offerUndo({ ...last.value.toast(), focus: 'action' })
    await nextTick()
    region.value?.querySelector(`[data-entry="${id}"]`)?.scrollIntoView?.({ block: 'nearest' })
  }

  async function undoAdded(id: string, title: string, added: MustHaveDone) {
    const done = await change(async (from) => {
      const result = await store.undoMustHave(from.id, id, { revision: from.revision, done: added })
      if (result === 'gone') forget()
      return result
    })
    if (!done) return
    last.value = null
    announcement.value = t('set.mustHave.undone', { title })
    if (added === 'filled') return focusOn(id, 'must-have')
    if (added === 'marked') return focusOn(id, 'open')
    await nextTick()
    // Its row is gone.
    region.value?.querySelector<HTMLElement>('[data-set-menu]')?.focus()
  }

  async function undo() {
    if (busy()) return
    const { id, title, move, added } = last.value!
    if (added) return undoAdded(id, title!, added)
    if (!(await edit(id, move ? { move: { ...move.from, pinned: move.pinned } } : { removed: false }))) return
    last.value = null
    if (!move) return focusOn(id, title === null ? 'remove' : 'open')
    const phase = t(`phases.${set.value!.phases[move.from.phase]!.key}`)
    const said = { title, phase, n: move.from.index + 1 }
    const mustHave = tracks.value.find((track) => track.id === id)!.mustHave
    const undone = move.pinned ? 'set.edit.undonePinned' : 'set.edit.undone'
    announcement.value = t(mustHave ? 'set.edit.undoneMustHave' : undone, said)
    await focusOn(id, 'move')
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
    last.value = null
    // The control that was pressed is gone.
    toasts.notify({
      kind: 'done',
      title: artistId ? t('set.ban.doneArtist', { name }) : t('set.ban.doneTrack', { title }),
      text: t('set.ban.doneText', before - tracks.value.length),
      action: { label: t('set.ban.toAccount'), to: '/cuenta' },
      focus: 'toast',
    })
  }

  /** A vote edits no set: nothing is recalculated or read again, and "Deshacer" stays as it was. */
  async function vote(entry: TrackEntry, value: VoteValue | null) {
    if (busy()) return
    // Meanwhile no edit is sent: its answer could bring the vote as it was before.
    editing.value = true
    toasts.dismiss(failure)
    const trackId = trackIdOf(entry)
    const result = await votes.vote(trackId, value)
    // Also whoever left is told it was not saved.
    if (result === 'failed') {
      failure = toasts.notify({ kind: 'error', title: t('set.vote.failed.title'), text: t('set.vote.failed.text') })
    }
    if (!isHere()) return
    editing.value = false
    if (result === 'expired') return router.push('/entrar')
    if (result === 'done') for (const track of tracks.value) if (trackIdOf(track) === trackId) track.vote = value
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
    const pinned = kept.value - mustHaves.value
    const stay = !mustHaves.value ? 'pinnedStay' : pinned ? 'bothStay' : 'mustHavesStay'
    toasts.progress = { title: t('set.regenerate.searching'), text: t(`set.regenerate.${stay}`) }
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
    mustHaves,
    kept,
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
    moveEntry,
    ban,
    vote,
    correct,
    useAlternative,
    addMustHave,
    staleSet,
    regenerate,
  }
}

<script setup lang="ts">
import {
  renameSetSchema,
  type Alternative,
  type BanEntry,
  type EditEntry,
  type PhaseKey,
  type SetDetail,
  type SetEntry,
} from '@setcraft/shared'
import Sortable, { type SortableEvent } from 'sortablejs'
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef, watchEffect, type ObjectDirective } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import AlternativesDialog from '../components/AlternativesDialog.vue'
import AppDialog from '../components/AppDialog.vue'
import AppNotice from '../components/AppNotice.vue'
import SetLine from '../components/SetLine.vue'
import SkeletonBlock from '../components/SkeletonBlock.vue'
import CorrectionDialog, { type Written } from '../components/CorrectionDialog.vue'
import ExportPanel from '../components/ExportPanel.vue'
import SetCurve from '../components/SetCurve.vue'
import TransitionRow from '../components/TransitionRow.vue'
import { movedTo, placeOf, step, type Place } from '../entries'
import { phaseColor } from '../phases'
import { useSetsStore } from '../stores/sets'
import { useToastsStore, type Toast } from '../stores/toasts'

const { t, locale } = useI18n()
const route = useRoute()
const router = useRouter()
const store = useSetsStore()
const toasts = useToastsStore()

const set = ref<SetDetail | null>(null)
const status = ref<'loading' | 'ready' | 'missing' | 'failed'>('loading')
const title = useTemplateRef<HTMLHeadingElement>('title')
const region = useTemplateRef<HTMLElement>('region')

const entries = computed(() => set.value?.phases.flatMap((phase) => phase.entries) ?? [])
const tracks = computed(() => entries.value.flatMap((entry) => (entry.type === 'track' ? [entry] : [])))
const gaps = computed(() => entries.value.length - tracks.value.length)
const warnings = computed(() => tracks.value.filter((track) => track.transition?.warnings.length).length)
const noData = computed(() => tracks.value.filter((track) => track.bpm === null).length)

/** To start another set from the settings of this one. */
const sameSettings = computed(() => ({
  profile: set.value!.profile,
  duration: set.value!.askedDuration,
  bpm: set.value!.bpm,
  ...(Object.keys(set.value!.settings).length && { settings: JSON.stringify(set.value!.settings) }),
}))

watchEffect(() => {
  if (set.value) document.title = `${set.value.name} | setcraft`
})

async function load() {
  status.value = 'loading'
  const result = await store.get(String(route.params.id))
  if (result === 'expired') return router.push('/entrar')
  if (result === 'missing' || result === 'failed') {
    status.value = result
    return
  }
  set.value = result
  status.value = 'ready'
}

/** After an export that was not completed. What cannot be read leaves what there was. */
async function rereadExport() {
  const id = set.value!.id
  const read = await store.get(id)
  if (!here) return
  if (read === 'expired') return router.push('/entrar')
  if (typeof read === 'object' && set.value?.id === id) set.value.export = read.export
}

async function gone() {
  status.value = 'missing'
  await nextTick()
  region.value?.focus()
}

async function reload() {
  // The button goes away with the notice.
  region.value?.focus()
  await load()
  await nextTick()
  title.value?.focus()
}

const renameDialog = useTemplateRef('renameDialog')
const deleteDialog = useTemplateRef('deleteDialog')
const nameField = useTemplateRef<HTMLInputElement>('nameField')
const name = ref('')
const invalidName = ref(false)
/** A change that was asked for and not answered yet. */
const pending = ref(false)
const renameFailed = ref(false)
const deleteFailed = ref(false)

// An answer that arrives after leaving must not move whoever is elsewhere.
let here = true
onUnmounted(() => (here = false))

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
const unreadBox = useTemplateRef<HTMLElement>('unreadBox')
const menuDialog = useTemplateRef('menuDialog')
const menuId = ref<string | null>(null)

const shown = computed(() => {
  const phases = set.value?.phases ?? []
  return moving.value ? movedTo(phases, moving.value.id, moving.value) : phases
})
const menuEntry = computed(() => tracks.value.find((track) => track.id === menuId.value))

/** What comes before each entry: a transition read for another order says nothing. */
const before = (phases: SetDetail['phases']) => {
  const ids = phases.flatMap((phase) => phase.entries.map((entry) => entry.id))
  return new Map(ids.map((id, i) => [id, ids[i - 1]]))
}
const readBefore = computed(() => before(set.value?.phases ?? []))
const shownBefore = computed(() => before(shown.value))
const transitionOf = (entry: SetEntry | undefined) =>
  entry?.type === 'track' && readBefore.value.get(entry.id) === shownBefore.value.get(entry.id) ? entry.transition : null

/** The control of an entry, after the list is drawn again. */
async function focusOn(id: string, action: 'move' | 'pin' | 'more' | 'remove') {
  await nextTick()
  const control = region.value?.querySelector<HTMLElement>(`[data-entry="${id}"] [data-action="${action}"]`)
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
  if (!here) return false
  editing.value = false
  if (read === 'expired') {
    await router.push('/entrar')
    return false
  }
  if (read === 'missing') {
    moving.value = null
    status.value = 'missing'
    await nextTick()
    region.value?.focus()
    return false
  }
  // What could not be read leaves what there was.
  if (typeof read === 'object') set.value = read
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
  let gone = false
  const done = await change(async (from) => {
    const result = await store.edit(from.id, entryId, { revision: from.revision, ...asked } as EditEntry)
    gone = result === 'gone'
    return result
  })
  // Discarded elsewhere, or banned: there is nothing left to bring back.
  if ((gone || banned) && lastRemoved.value?.id === entryId) forget()
  return done
}

const busy = () => editing.value || grabbed.value

async function pin(id: string, pinned: boolean) {
  if (busy()) return
  if (await edit(id, { pinned })) await focusOn(id, 'pin')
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
  await focusOn(id, title === null ? 'remove' : 'pin')
}

// Banning a track or one of its artists.

const banDialog = useTemplateRef('banDialog')
/** The track the dialog is about. */
const banning = ref<Extract<SetEntry, { type: 'track' }> | null>(null)
/** `''` for the track, or the ID of one of its artists. */
const banChoice = ref('')
function banFromMenu() {
  banning.value = menuEntry.value!
  banChoice.value = ''
  menuDialog.value?.close()
  banDialog.value?.open()
}

async function ban() {
  if (busy()) return
  const { id, title, artists, artistIds } = banning.value!
  const artistId = banChoice.value
  const name = artists[artistIds.indexOf(artistId)]
  banDialog.value?.close()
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

// Correcting the BPM and key of a track.

const correctionDialog = useTemplateRef('correctionDialog')

function askCorrection(entry: Extract<SetEntry, { type: 'track' }>) {
  if (busy()) return
  correctionDialog.value?.open(entry)
}

function correctFromMenu() {
  const entry = menuEntry.value!
  menuDialog.value?.close()
  askCorrection(entry)
}

async function correct(entryId: string, written: Written) {
  if (busy()) return
  const done = await change((from) => store.correct(from.id, entryId, { revision: from.revision, ...written }))
  if (!done) return
  const restored = written.bpm === null && written.camelot === null
  toasts.notify({ kind: 'done', text: t(restored ? 'set.correct.restored' : 'set.correct.saved') })
  // The button that opened the dialog may be gone.
  await focusOn(entryId, 'more')
}

// Alternatives and making the set again.

const alternativesDialog = useTemplateRef('alternativesDialog')
const regenerateDialog = useTemplateRef('regenerateDialog')
const regenerating = ref(false)

const pinned = computed(() => tracks.value.filter((track) => track.pinned).length)
const free = computed(() => entries.value.length - pinned.value)
/** What the confirmation says, sentence by sentence: the template would glue them. */
const regenerateText = computed(() => {
  const changing = tracks.value.length - pinned.value
  return [
    changing && t('set.regenerate.changes', changing),
    pinned.value && t('set.regenerate.keeps', pinned.value),
    gaps.value && t('set.regenerate.gaps'),
    t('set.regenerate.text'),
  ]
    .filter(Boolean)
    .join(' ')
})

function askAlternatives(entry: SetEntry, phase: PhaseKey) {
  if (busy()) return
  const { id: setId, revision } = set.value!
  const title = entry.type === 'track' ? entry.title : null
  alternativesDialog.value?.open({ setId, entryId: entry.id, revision, title, phase })
}

function alternativesFromMenu() {
  const entry = menuEntry.value!
  const phase = set.value!.phases[placeOf(set.value!.phases, entry.id).phase]!.key
  menuDialog.value?.close()
  askAlternatives(entry, phase)
}

async function useAlternative(entryId: string, alternative: Alternative) {
  if (busy()) return
  if (!(await edit(entryId, { trackId: alternative.trackId }))) return
  toasts.notify({ kind: 'done', text: t('set.alternatives.used', { title: alternative.title }) })
  await focusOn(entryId, 'pin')
}

/** The alternatives could not be asked for over this set: it is read again. */
async function staleSet() {
  await change(async () => 'stale')
}

function askRegenerate() {
  if (busy() || !free.value) return
  regenerateDialog.value?.open()
}

async function regenerate() {
  if (busy()) return
  regenerateDialog.value?.close()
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
  if (!here) return
  regenerating.value = false
  toasts.progress = null
  // What was removed is discarded, also when only the answer was lost.
  if (done || (unconfirmed && set.value!.revision !== revision)) forget()
  if (done) toasts.notify({ kind: 'done', text: t('set.regenerate.done') })
}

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
  const from = placeOf(set.value!.phases, id)
  return from.phase === place.phase && from.index === place.index
}

function openMenu(id: string) {
  if (busy()) return
  menuId.value = id
  menuDialog.value?.open()
}

async function fromMenu(direction: -1 | 1) {
  const id = menuId.value!
  const place = step(set.value!.phases, id, direction)
  if (!place || busy()) return
  menuDialog.value?.close()
  await move(id, place, 'more')
}

async function removeFromMenu() {
  const entry = menuEntry.value!
  menuDialog.value?.close()
  await removeEntry(entry)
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
    moving.value = { id, ...placeOf(set.value!.phases, id) }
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

/** Where the dragged row was, to put it back: the page is drawn from the data. */
let origin: Node | null = null

async function onDragEnd({ item, from, to, newDraggableIndex }: SortableEvent) {
  from.insertBefore(item, origin)
  const id = item.dataset.entry!
  const place = { phase: Number(to.dataset.phase), index: newDraggableIndex! }
  if (editing.value || staysPut(id, place)) return
  await move(id, place, 'move')
}

const vSortable: ObjectDirective<HTMLElement, boolean> = {
  mounted(element, { value }) {
    Sortable.create(element, {
      group: 'entries',
      draggable: '[data-entry]',
      handle: '[data-handle]',
      ghostClass: 'opacity-40',
      disabled: value,
      onStart: ({ item }) => (origin = item.nextSibling),
      onEnd: onDragEnd,
    })
  },
  updated(element, { value }) {
    Sortable.get(element)?.option('disabled', value)
  },
  beforeUnmount(element) {
    Sortable.get(element)?.destroy()
  },
}

const icons = {
  move: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
  pin: 'M9 3h6l-1 7 3 3v2H7v-2l3-3zM12 15v6',
  remove: 'M6 6l12 12M18 6L6 18',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  swap: 'M7 7h12l-3-3M17 17H5l3 3',
}

function askName() {
  if (editing.value) return
  name.value = set.value!.name
  invalidName.value = renameFailed.value = false
  renameDialog.value?.open()
}

async function rename() {
  if (pending.value) return
  const input = renameSetSchema.safeParse({ name: name.value })
  invalidName.value = !input.success
  if (!input.success) {
    // Once the message is there, to be read with the field.
    await nextTick()
    return nameField.value?.focus()
  }
  const asked = set.value!
  pending.value = true
  renameFailed.value = false
  const result = await store.rename(asked.id, input.data.name)
  pending.value = false
  if (result === 'failed') {
    renameFailed.value = true
    return
  }
  // The set may have been read again meanwhile.
  if (result === 'done') set.value!.name = input.data.name
  if (!here) return
  renameDialog.value?.close()
  if (result === 'expired') return router.push('/entrar')
  if (result === 'missing') {
    status.value = 'missing'
    await nextTick()
    region.value?.focus()
  }
}

function askDelete() {
  deleteFailed.value = false
  deleteDialog.value?.open()
}

async function remove() {
  if (pending.value) return
  pending.value = true
  deleteFailed.value = false
  const result = await store.remove(set.value!.id)
  pending.value = false
  if (result === 'failed') {
    deleteFailed.value = true
    return
  }
  if (!here) return
  deleteDialog.value?.close()
  // Only for the list that is reached from here: one already shown has nothing to focus.
  if (result === 'done') {
    store.removed = true
    toasts.notify({ kind: 'done', text: t('set.delete.done', { name: set.value!.name }) })
  }
  // Without going back to a set that is gone.
  await (result === 'expired' ? router.push('/entrar') : router.replace('/'))
}

onMounted(async () => {
  await load()
  await nextTick()
  // Whoever arrives from a control that is gone, as after creating, lands on the name.
  if (document.activeElement === document.body) title.value?.focus()
})
</script>

<template>
  <main ref="region" tabindex="-1">
    <div v-if="status === 'loading'" role="status" class="flex flex-col gap-2">
      <span class="sr-only">{{ t('set.loading') }}</span>
      <SkeletonBlock class="h-8 w-3/5" />
      <SkeletonBlock class="h-32" />
      <SkeletonBlock v-for="n in 4" :key="n" class="h-16" />
    </div>

    <AppNotice v-else-if="status === 'missing'" kind="error" :title="t('set.missing.title')" :text="t('set.missing.text')">
      <div><RouterLink to="/" class="btn">{{ t('set.toList') }}</RouterLink></div>
    </AppNotice>

    <AppNotice v-else-if="status === 'failed'" kind="error" :title="t('set.failed.title')" :text="t('set.failed.text')">
      <div><button type="button" class="btn" @click="reload">{{ t('set.failed.reload') }}</button></div>
    </AppNotice>

    <div v-else-if="set" class="grid items-start gap-8 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:gap-10">
      <section class="flex min-w-0 flex-col gap-4 lg:sticky lg:top-4" :aria-label="t('set.summaryLabel')">
        <div class="flex flex-col gap-2">
          <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <h1 ref="title" tabindex="-1" class="min-w-0 text-[1.75rem] leading-tight font-bold wrap-anywhere">
              {{ set.name }}
            </h1>
            <button type="button" class="btn text-sm" :aria-disabled="editing" @click="askName">{{ t('set.rename.open') }}</button>
          </div>
          <p class="text-sm tabular-nums">
            {{ t('set.summary', { profile: t(`profiles.short.${set.profile}`), duration: set.duration, bpm: set.bpm }) }}.
            {{ t('set.tracks', tracks.length) + (gaps ? ` ${t('set.andGaps', gaps)}` : '') }}.
          </p>
        </div>
        <SetLine
          v-if="set.missingArtists.length"
          :title="t('set.incomplete.line')"
          :text="t('set.incomplete.text', { artists: set.missingArtists.join(', ') })"
        />
        <SetCurve :phases="set.phases" :bpm="set.bpm" />
        <p v-if="warnings || noData" class="text-sm">
          <strong v-if="warnings" class="text-warn">! {{ t('set.withWarning', warnings) }}. </strong>
          <template v-if="noData">{{ t('set.withoutData', noData) }}.</template>
        </p>
        <ExportPanel
          :key="set.id"
          :set-id="set.id"
          :name="set.name"
          :tracks="tracks.length"
          :gaps="gaps"
          :exported="set.export"
          :busy="editing || grabbed"
          @done="set.export = $event"
          @reread="rereadExport"
          @expired="router.push('/entrar')"
          @missing="gone"
        />
        <div class="flex flex-col gap-2">
          <button
            type="button"
            class="btn self-start"
            data-regenerate
            :aria-disabled="editing || !free"
            :aria-describedby="free ? undefined : 'nothing-to-regenerate'"
            @click="askRegenerate"
          >
            {{ t('set.regenerate.open') }}
          </button>
          <p v-if="!free" id="nothing-to-regenerate" class="text-sm">
            {{ t(entries.length ? 'set.regenerate.allPinned' : 'set.regenerate.empty') }}
          </p>
        </div>
        <p class="text-[0.8125rem]">{{ t('set.attribution') }}</p>
      </section>

      <section class="flex min-w-0 flex-col" :aria-label="t('set.list')">
        <h2 class="sr-only">{{ t('set.list') }}</h2>
        <div v-if="unread" ref="unreadBox" tabindex="-1">
          <AppNotice kind="error" :title="t('set.edit.staleUnread.title')" :text="t('set.edit.staleUnread.text')" />
        </div>
        <p id="move-hint" class="sr-only">{{ t('set.edit.moveHint') }}</p>
        <template v-for="(phase, phaseIndex) in shown" :key="phase.key">
          <TransitionRow v-if="transitionOf(phase.entries[0])" :transition="transitionOf(phase.entries[0])!" />
          <div class="flex flex-wrap items-baseline justify-between gap-x-4 border-b-2 pt-5 pb-2" :class="phaseColor[phase.key].border">
            <h3 class="font-semibold">{{ t(`phases.${phase.key}`) }}</h3>
            <span class="text-sm tabular-nums">
              {{ t('set.phase', { minutes: phase.minutes, from: phase.bpmFrom, to: phase.bpmTo }) }}
            </span>
          </div>
          <ol v-sortable="editing || grabbed" class="flex flex-col" :data-phase="phaseIndex">
            <li v-if="!phase.entries.length" class="py-3 text-sm">{{ t('set.edit.emptyPhase') }}</li>
            <li v-for="(entry, index) in phase.entries" :key="entry.id" :data-entry="entry.id">
              <!-- The one before the first track goes above the name of the phase. -->
              <TransitionRow v-if="index && transitionOf(entry)" :transition="transitionOf(entry)!" />
              <div
                v-if="entry.type === 'track'"
                class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 border-l-4 py-2.5 pl-3"
                :class="[
                  phaseColor[phase.key].border,
                  moving?.id === entry.id ? 'bg-raise outline-2 outline-neon outline-dashed' : entry.pinned && 'bg-linear-to-r from-neon/10 to-transparent',
                ]"
              >
                <div class="flex min-w-0 flex-col gap-1">
                  <span class="font-semibold wrap-anywhere">{{ entry.title }}</span>
                  <span class="text-sm wrap-anywhere">{{ entry.artists.join(', ') }}</span>
                  <span class="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span v-if="entry.bpm !== null" class="text-xl font-[750] tabular-nums">
                      {{ Math.round(entry.bpm) }}<span class="ml-1 text-xs font-medium">BPM</span>
                    </span>
                    <span v-if="entry.camelot" class="rounded-sm border border-line px-1.5 text-sm font-bold tabular-nums">
                      <span class="sr-only">{{ t('set.key') }} </span>{{ entry.camelot }}
                    </span>
                    <span v-if="entry.bpm === null" class="text-[0.8125rem] font-semibold text-warn">
                      <span aria-hidden="true">! </span>{{ t(entry.camelot ? 'set.noBpm' : 'set.noData') }}
                    </span>
                    <button
                      v-if="entry.bpm === null"
                      type="button"
                      data-action="write"
                      class="btn text-sm"
                      aria-haspopup="dialog"
                      :aria-label="t('set.correct.writeOf', { title: entry.title })"
                      :aria-disabled="editing"
                      @click="askCorrection(entry)"
                    >
                      {{ t('set.correct.write') }}
                    </button>
                    <span v-if="entry.correction" class="text-[0.8125rem] font-semibold">{{ t('set.correct.mark') }}</span>
                    <span v-if="entry.pinned" class="text-[0.8125rem] font-semibold text-neon">{{ t('set.edit.pinned') }}</span>
                  </span>
                  <a
                    :href="entry.url"
                    rel="noreferrer"
                    class="inline-flex min-h-11 items-center self-start text-sm text-neon underline underline-offset-3"
                    :aria-label="t('set.openOf', { title: entry.title })"
                  >
                    {{ t('set.open') }}
                  </a>
                </div>
                <div class="flex gap-1">
                  <button
                    type="button"
                    data-handle
                    data-action="move"
                    class="btn w-11 cursor-grab touch-none px-0 text-muted"
                    :aria-label="t('set.edit.move', { title: entry.title })"
                    :data-tip="t('tips.move')"
                    data-tip-side="right"
                    aria-describedby="move-hint"
                    :aria-pressed="grabbed && moving?.id === entry.id"
                    :aria-disabled="editing"
                    @keydown="onHandleKey($event, entry.id)"
                    @blur="onHandleBlur"
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round">
                      <path :d="icons.move" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    data-action="pin"
                    class="btn w-11 px-0 text-muted aria-pressed:text-ink"
                    :aria-label="t('set.edit.pin', { title: entry.title })"
                    :data-tip="t('tips.pin')"
                    :aria-pressed="entry.pinned"
                    :aria-disabled="editing"
                    @click="pin(entry.id, !entry.pinned)"
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24" class="size-5" :fill="entry.pinned ? 'currentColor' : 'none'" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                      <path :d="icons.pin" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    data-action="alternatives"
                    class="btn hidden w-11 px-0 text-muted lg:inline-flex"
                    :aria-label="t('set.alternatives.of', { title: entry.title })"
                    :data-tip="t('tips.alternatives')"
                    aria-haspopup="dialog"
                    :aria-disabled="editing"
                    @click="askAlternatives(entry, phase.key)"
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                      <path :d="icons.swap" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    data-action="remove"
                    class="btn btn-danger hidden w-11 px-0 lg:inline-flex"
                    :aria-label="t('set.edit.remove', { title: entry.title })"
                    :data-tip="t('tips.remove')"
                    :aria-disabled="editing"
                    @click="removeEntry(entry)"
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                      <path :d="icons.remove" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    data-action="more"
                    class="btn w-11 px-0 text-muted"
                    :aria-label="t('set.edit.more', { title: entry.title })"
                    :data-tip="t('tips.more')"
                    aria-haspopup="dialog"
                    :aria-disabled="editing"
                    @click="openMenu(entry.id)"
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round">
                      <path :d="icons.more" />
                    </svg>
                  </button>
                </div>
              </div>
              <div v-else class="my-1 flex flex-col gap-2 rounded-lg border-2 border-dashed border-line p-3.5">
                <strong>{{ t('set.gap.title', { n: set.trackMinutes.toLocaleString(locale) }) }}</strong>
                <p class="text-sm">{{ t(`set.gap.${entry.reason === 'used' && set.settings.allowRepeated ? 'usedHere' : entry.reason}`, { from: entry.bpmFrom, to: entry.bpmTo }) }}</p>
                <div class="flex flex-wrap gap-2">
                  <button
                    type="button"
                    data-action="alternatives"
                    class="btn"
                    aria-haspopup="dialog"
                    :aria-disabled="editing"
                    @click="askAlternatives(entry, phase.key)"
                  >
                    {{ t('set.gap.candidates') }}
                  </button>
                  <RouterLink
                    :to="{ path: '/crear', query: sameSettings }"
                    class="btn"
                  >{{ t('set.gap.change') }}
                  </RouterLink>
                  <button
                    type="button"
                    data-action="remove"
                    class="btn btn-danger"
                    :aria-disabled="editing"
                    @click="removeEntry(entry)"
                  >
                    {{ t('set.edit.removeGap') }}
                  </button>
                </div>
              </div>
            </li>
          </ol>
        </template>
      </section>

      <div class="border-t border-edge pt-5 lg:col-span-2">
        <button type="button" class="btn btn-danger" @click="askDelete">{{ t('set.delete.open') }}</button>
      </div>
    </div>

    <p class="sr-only" aria-live="assertive" data-announcement>{{ announcement }}</p>

    <template v-if="set">
      <AppDialog ref="menuDialog" :title="menuEntry?.title ?? ''">
        <template v-if="menuEntry">
          <p class="text-sm text-muted wrap-anywhere">
            {{ [menuEntry.artists.join(', '), menuEntry.bpm !== null && `${Math.round(menuEntry.bpm)} BPM`, menuEntry.camelot].filter(Boolean).join(', ') }}
          </p>
          <ul class="flex flex-col gap-1.5">
            <li>
              <button type="button" class="btn w-full justify-start" @click="alternativesFromMenu">
                {{ t('set.alternatives.ask') }}
              </button>
            </li>
            <li>
              <button type="button" class="btn w-full justify-start" data-correct @click="correctFromMenu">
                {{ t('set.correct.open') }}
              </button>
            </li>
            <li>
              <button type="button" class="btn w-full justify-start" :aria-disabled="!step(set.phases, menuEntry.id, -1)" @click="fromMenu(-1)">
                {{ t('set.edit.up') }}
              </button>
            </li>
            <li>
              <button type="button" class="btn w-full justify-start" :aria-disabled="!step(set.phases, menuEntry.id, 1)" @click="fromMenu(1)">
                {{ t('set.edit.down') }}
              </button>
            </li>
            <li>
              <button type="button" class="btn btn-danger w-full justify-start" @click="removeFromMenu">
                {{ t('set.edit.removeHere') }}
              </button>
            </li>
            <li>
              <button type="button" class="btn btn-danger w-full justify-start" data-ban @click="banFromMenu">
                {{ t('set.ban.open') }}
              </button>
            </li>
          </ul>
        </template>
      </AppDialog>

      <AppDialog ref="banDialog" :title="t('set.ban.title')">
        <template v-if="banning">
          <p>{{ t('set.ban.text') }}</p>
          <fieldset class="flex flex-col gap-1">
            <legend class="sr-only">{{ t('set.ban.what') }}</legend>
            <label class="flex min-h-11 cursor-pointer items-center gap-3">
              <input v-model="banChoice" type="radio" name="ban" value="" class="size-5 shrink-0 accent-neon" />
              <span class="min-w-0 wrap-anywhere">{{ t('set.ban.track', { title: banning.title }) }}</span>
            </label>
            <label
              v-for="(artistId, i) in banning.artistIds"
              :key="artistId"
              class="flex min-h-11 cursor-pointer items-center gap-3"
            >
              <input v-model="banChoice" type="radio" name="ban" :value="artistId" class="size-5 shrink-0 accent-neon" />
              <span class="min-w-0 wrap-anywhere">{{ t('set.ban.artist', { name: banning.artists[i] }) }}</span>
            </label>
          </fieldset>
          <div class="flex flex-wrap gap-2">
            <button type="button" class="btn btn-danger-solid" data-confirm @click="ban">
              {{ t('set.ban.confirm') }}
            </button>
            <button type="button" class="btn btn-line" @click="banDialog?.close()">{{ t('set.ban.cancel') }}</button>
          </div>
        </template>
      </AppDialog>

      <CorrectionDialog ref="correctionDialog" @save="correct" />

      <AlternativesDialog
        ref="alternativesDialog"
        @use="useAlternative"
        @stale="staleSet"
        @expired="router.push('/entrar')"
      />

      <AppDialog ref="regenerateDialog" :title="t('set.regenerate.title')">
        <p>{{ regenerateText }}</p>
        <div class="flex flex-wrap gap-2">
          <button type="button" class="btn btn-primary" data-confirm @click="regenerate">{{ t('set.regenerate.confirm') }}</button>
          <button type="button" class="btn btn-line" @click="regenerateDialog?.close()">{{ t('set.regenerate.cancel') }}</button>
        </div>
      </AppDialog>

      <AppDialog ref="renameDialog" :title="t('set.rename.open')" :busy="pending">
        <form class="flex flex-col gap-4" novalidate @submit.prevent="rename">
          <div class="flex flex-col gap-1">
            <label for="set-name" class="font-semibold">{{ t('set.rename.label') }}</label>
            <input
              id="set-name"
              ref="nameField"
              v-model="name"
              type="text"
              autocomplete="off"
              autofocus
              class="min-h-11 w-full rounded-lg border border-line bg-booth px-3 aria-invalid:border-down"
              :readonly="pending"
              :aria-invalid="invalidName"
              :aria-describedby="invalidName ? 'set-name-error' : undefined"
            />
            <p v-if="invalidName" id="set-name-error" role="alert" class="text-sm text-down">{{ t('set.rename.invalid') }}</p>
          </div>
          <AppNotice v-if="renameFailed" kind="error" :title="t('set.rename.failed.title')" :text="t('set.rename.failed.text')" />
          <div class="flex flex-wrap gap-2">
            <button type="submit" class="btn btn-primary" :aria-disabled="pending">{{ t('set.rename.confirm') }}</button>
            <button type="button" class="btn btn-line" :aria-disabled="pending" @click="pending || renameDialog?.close()">
              {{ t('set.rename.cancel') }}
            </button>
          </div>
        </form>
      </AppDialog>

      <AppDialog ref="deleteDialog" :title="t('set.delete.title', { name: set.name })" :busy="pending">
        <p>{{ t('set.delete.text') }}</p>
        <AppNotice v-if="deleteFailed" kind="error" :title="t('set.delete.failed.title')" :text="t('set.delete.failed.text')" />
        <div class="flex flex-wrap gap-2">
          <button
            type="button"
            class="btn btn-danger-solid"
            :aria-disabled="pending"
            @click="remove"
          >
            {{ t('set.delete.confirm') }}
          </button>
          <button type="button" class="btn btn-line" :aria-disabled="pending" @click="pending || deleteDialog?.close()">
            {{ t('set.delete.cancel') }}
          </button>
        </div>
      </AppDialog>
    </template>
  </main>
</template>

<script setup lang="ts">
import type { PhaseKey, SetDetail, SetEntry, SetExport } from '@setcraft/shared'
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import AlternativesDialog from '../components/AlternativesDialog.vue'
import AppNotice from '../components/AppNotice.vue'
import BanDialog from '../components/BanDialog.vue'
import CorrectionDialog from '../components/CorrectionDialog.vue'
import DeleteDialog from '../components/DeleteDialog.vue'
import ExportPanel from '../components/ExportPanel.vue'
import SpotifyLogo from '../components/SpotifyLogo.vue'
import GapCard from '../components/GapCard.vue'
import MoveDialog from '../components/MoveDialog.vue'
import MustHaveDialog from '../components/MustHaveDialog.vue'
import PhaseCard from '../components/PhaseCard.vue'
import RegenerateDialog from '../components/RegenerateDialog.vue'
import RenameDialog from '../components/RenameDialog.vue'
import SessionBar from '../components/SessionBar.vue'
import SessionGraph from '../components/SessionGraph.vue'
import SetLine from '../components/SetLine.vue'
import SetMenu from '../components/SetMenu.vue'
import type { SetMenuItem } from '../components/setMenu'
import SkeletonBlock from '../components/SkeletonBlock.vue'
import SummaryTabs from '../components/SummaryTabs.vue'
import TrackDeck from '../components/TrackDeck.vue'
import TrackDetail from '../components/TrackDetail.vue'
import TrackMenu from '../components/TrackMenu.vue'
import TrackRow from '../components/TrackRow.vue'
import { analyse } from '../analysis'
import { enter, vEnter } from '../enter'
import { phaseOf, placeOf, step, type Place, type TrackEntry } from '../entries'
import { useSetsStore } from '../stores/sets'
import { useToastsStore } from '../stores/toasts'
import { usePhaseSizes } from '../usePhaseSizes'
import { useSetEditing } from '../useSetEditing'
import { useSetHistory, type SetPage } from '../useSetHistory'
import { useShrinkOnScroll } from '../useShrinkOnScroll'
import type { Side } from '../useSwipe'
import { useTrackMoves } from '../useTrackMoves'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const store = useSetsStore()
const toasts = useToastsStore()

const set = ref<SetDetail | null>(null)
const status = ref<'loading' | 'ready' | 'missing' | 'failed'>('loading')
const title = useTemplateRef<HTMLHeadingElement>('title')
const region = useTemplateRef<HTMLElement>('region')
const unreadBox = useTemplateRef<HTMLElement>('unreadBox')

// An answer that arrives after leaving must not move whoever is elsewhere.
let here = true
onUnmounted(() => (here = false))

/** To start another set from the settings of this one. */
const sameSettings = computed(() => ({
  profile: set.value!.profile,
  duration: set.value!.askedDuration,
  bpm: set.value!.bpm,
  ...(Object.keys(set.value!.settings).length && { settings: JSON.stringify(set.value!.settings) }),
}))

// Again on each page of the set: the app names the tab after every navigation.
watchEffect(() => {
  if (route.fullPath && set.value) document.title = `${set.value.name} | setcraft`
})

async function load() {
  status.value = 'loading'
  const id = String(route.params.id)
  // Already read, as after creating it: it shows at once, which the transition needs.
  const result = store.take(id) ?? (await store.get(id))
  if (result === 'expired') return router.push('/entrar')
  if (result === 'missing' || result === 'failed') {
    status.value = result
    return
  }
  set.value = result
  status.value = 'ready'
}

/** After an export. What cannot be read, or is older than what there is, leaves what there was. */
async function rereadExport() {
  const id = set.value!.id
  const read = await store.get(id)
  if (!here) return
  if (read === 'expired') return router.push('/entrar')
  if (typeof read === 'object' && set.value?.id === id && read.revision >= set.value.revision) set.value.export = read.export
}

/** The answer of an export does not say whether the set changed while it ran. */
function onExported(exported: SetExport) {
  set.value!.export = exported
  return rereadExport()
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

const editor = useSetEditing({ set, region, title, unreadBox, gone, isHere: () => here })
const { entries, tracks, gaps, mustHaves, kept, free, editing, moving, grabbed, shown, unread, announcement } = editor
const { openPhase, showEntry, showPhase, busy, focusOn, removeEntry, pin, correct, useAlternative, staleSet } = editor
// Only asked about once the set is read.
const { transitionOf, move, onHandleKey, onHandleBlur, onDragStart, onDrop, over, dragging } = useTrackMoves(() => set.value!, editor)

/** The place of each entry in the whole set, from 1. It does not change while one is held. */
const positions = computed(() => {
  const phases = grabbed.value ? set.value!.phases : shown.value
  return new Map(phases.flatMap((phase) => phase.entries).map((entry, index) => [entry.id, index + 1]))
})

const renameDialog = useTemplateRef('renameDialog')
const deleteDialog = useTemplateRef('deleteDialog')
const menu = useTemplateRef('menu')
const banDialog = useTemplateRef('banDialog')
const correctionDialog = useTemplateRef('correctionDialog')
const moveDialog = useTemplateRef('moveDialog')
const alternativesDialog = useTemplateRef('alternativesDialog')
const regenerateDialog = useTemplateRef('regenerateDialog')
const mustHaveDialog = useTemplateRef('mustHaveDialog')

/** Those the set already has, as the search names them. */
const chosenTracks = computed(() =>
  tracks.value.flatMap(({ mustHave, url, title, artists }) =>
    mustHave ? [{ id: url.slice(url.lastIndexOf('/') + 1), title, artists }] : [],
  ),
)

/** From the menu, or from a gap. */
function askMustHave(gapId?: string) {
  if (busy()) return
  // Focused by hand: not every browser does it on click, and the dialog gives the focus back to it.
  if (gapId) region.value?.querySelector<HTMLElement>(`[data-entry="${gapId}"] [data-action="must-have"]`)?.focus()
  mustHaveDialog.value?.open(gapId)
}

// The detail of one track at a time. Wide, it goes beside the list; else, as a deck in its phase.
const openId = ref<string | null>(null)
const detail = useTemplateRef<InstanceType<typeof TrackDetail>[]>('detail')
const detailSlot = useTemplateRef<HTMLElement>('detailSlot')
/** Where the panel goes on a narrow screen: its own page. */
const summarySlot = useTemplateRef<HTMLElement>('summarySlot')
/** What of the panel opened the detail, to give it the focus back on closing. */
let summaryOpener: { id: string; from: HTMLElement } | undefined
const media = matchMedia('(min-width: 64rem)')
const wide = ref(media.matches)

// On a phone the set has two pages, and the open song is a step of the history: see `useSetHistory`.
const history = useSetHistory(() => String(route.params.id))
const page = computed<SetPage>(() => (!wide.value && route.params.page === 'analisis' ? 'analisis' : 'fases'))
const toReview = computed(() => analyse(set.value!.phases, set.value!.referenceArtists).review.length)
/** What on the analysis page was pressed to see a song or a gap. */
let jumpedFrom: HTMLElement | undefined

const graphBox = useTemplateRef<HTMLElement>('graphBox')
const phone = computed(() => !wide.value)
const list = useTemplateRef<HTMLElement>('list')
const graph = useShrinkOnScroll(graphBox, list, phone)

/** A song is being moved: nothing is animated meanwhile. */
const still = computed(() => grabbed.value || dragging.value || !!moving.value)
const sizes = usePhaseSizes(list, openPhase, still)

/** The open song, with its heading focused. On a phone, all of its phase if it was not in sight. */
function revealSong() {
  // What is brought into sight is measured at its final size.
  if (!wide.value) sizes.finish()
  detail.value?.[0]?.reveal(wide.value)
  graph.reveal(region.value?.querySelector('[data-deck]')?.closest('[data-phase-card]'))
}

/** A window where the page does not scroll: what the panel cannot give room to goes elsewhere. */
const fitMedia = matchMedia('(min-width: 64rem) and (min-height: 34rem)')
const fit = ref(fitMedia.matches)
const onHeight = () => (fit.value = fitMedia.matches)
fitMedia.addEventListener('change', onHeight)
onUnmounted(() => fitMedia.removeEventListener('change', onHeight))
const lineSlot = useTemplateRef<HTMLElement>('lineSlot')
const exportedSlot = useTemplateRef<HTMLElement>('exportedSlot')
// Crossing the breakpoint moves the open detail: the focus inside it goes along. The main
// action of the set is only in its row on wide screens: below, the menu has it.
async function onWidth() {
  const held = document.activeElement as HTMLElement | null
  wide.value = media.matches
  // The history of a desktop has neither pages nor songs.
  if (wide.value) await history.flatten()
  else if (!wide.value && openId.value) await history.showSong(openId.value)
  const primary = !media.matches && held?.matches('[data-primary]')
  if (!primary && !held?.closest('[data-detail], [data-summary]')) return
  await nextTick()
  ;(primary ? more.value : held)?.focus()
  // On a phone it may be on the page not in sight, or gone: the bar takes the focus.
  if (!wide.value && document.activeElement === document.body) {
    region.value?.querySelector<HTMLElement>('[data-bar] [aria-current]')?.focus({ preventScroll: true })
  }
}
media.addEventListener('change', onWidth)

// A page keeps where it was left, so the browser does not restore the scroll itself. Taken once
// mounted: going from a set to another, the one left gives it back first.
let restoration: History['scrollRestoration']
onMounted(() => {
  restoration = window.history.scrollRestoration
  window.history.scrollRestoration = 'manual'
})
onUnmounted(() => {
  media.removeEventListener('change', onWidth)
  window.history.scrollRestoration = restoration
})

/** The open song takes the place of the summary under the graph. */
const covered = computed(() => wide.value && openId.value !== null)

// What left the set does not open again if it comes back.
watch(tracks, (now) => {
  if (openId.value && !now.some((track) => track.id === openId.value)) openId.value = null
})

// Beside the list it comes in as another song is opened; not when its phase draws it again.
watch(openId, (id) => id && wide.value && enter(detail.value?.[0]?.$el), { flush: 'post' })

/** The song is being closed with its cross, with Escape or from its row. */
let closedByHand = false
// Whatever closes the song on a phone gives back its step of the history.
watch(openId, (id) => {
  const byHand = closedByHand
  closedByHand = false
  if (!id && !wide.value && history.song()) history.leaveSong(byHand)
})

/** The address says which song is open: after the system "back" or "forward", or by a link. */
async function followAddress() {
  if (wide.value || !set.value || set.value.id !== route.params.id) return
  const id = history.song()
  if (id === (openId.value ?? undefined)) return
  if (!id) {
    const closed = openId.value!
    openId.value = null
    // On the analysis page the focus is its own to give.
    if (page.value === 'fases') await focusOn(closed, 'open')
  } else if (tracks.value.some((track) => track.id === id)) {
    showEntry(id)
    openId.value = id
    await nextTick()
    revealSong()
  } else await router.replace(`/sesiones/${set.value.id}`)
}
watch(() => route.query.cancion, followAddress)

const scrolls: Partial<Record<SetPage, number>> = {}
watch(page, async (now, before) => {
  scrolls[before] = window.scrollY
  announcement.value = t(now === 'analisis' ? 'set.pages.analysisShown' : 'set.pages.phases')
  await nextTick()
  // A song opened from a warning brings itself into view.
  if (now === 'analisis' || !openId.value) window.scrollTo(0, scrolls[now] ?? 0)
  const back = now === 'analisis' && jumpedFrom?.isConnected ? jumpedFrom : undefined
  if (now === 'analisis') jumpedFrom = undefined
  if (back) return back.focus({ preventScroll: true })
  // The focus does not stay in what was put away.
  const held = document.activeElement
  if (!held || held === document.body || held.closest(`[data-only="${before}"]`)) {
    region.value?.querySelector<HTMLElement>('[data-bar] [aria-current]')?.focus({ preventScroll: true })
  }
})

/** Where each entry is, as read: a move not saved yet changes nothing in the detail. */
function placed(id: string) {
  const index = entries.value.findIndex((entry) => entry.id === id)
  const phase = set.value!.phases[placeOf(set.value!.phases, id).phase]!.key
  return { phase, position: index + 1, total: entries.value.length, previous: entries.value[index - 1] }
}

/** The song before or after, for the deck. */
function neighbour(id: string, by: Side) {
  return tracks.value[tracks.value.findIndex((track) => track.id === id) + by]
}

/** The deck of a phase, if the open song is in it. */
function deckOf(phaseIndex: number) {
  const id = openId.value
  if (wide.value || !id || phaseOf(shown.value, id) !== phaseIndex) return null
  return { id, ...placed(id) }
}

/** The side the new card of the deck comes from. */
const slideFrom = ref<Side | null>(null)

async function openDetail(id: string, from: Side | null = null) {
  summaryOpener = undefined
  slideFrom.value = from
  showEntry(id)
  openId.value = id
  if (!wide.value) await history.showSong(id)
  await nextTick()
  revealSong()
}

async function closeDetail() {
  const id = openId.value!
  closedByHand = true
  openId.value = null
  const opener = summaryOpener
  summaryOpener = undefined
  // Going back to the analysis: what was pressed there takes the focus once it shows.
  if (!wide.value && history.fromAnalysis.value) return
  // Another tab may have been chosen meanwhile: what is put away takes no focus.
  if (opener?.id !== id || !opener.from.isConnected || opener.from.closest('[inert]')) return focusOn(id, 'open')
  await nextTick()
  opener.from.focus()
}

/** From the panel. A gap has no detail: its card in the list is where it is dealt with. */
async function openFromSummary(id: string, from: HTMLElement) {
  const gap = entries.value.find((item) => item.id === id)?.type === 'gap'
  if (!wide.value) jumpedFrom = from
  if (gap) {
    if (page.value === 'analisis') await history.jump()
    return focusOn(id, 'alternatives')
  }
  await openDetail(id)
  if (wide.value) summaryOpener = { id, from }
}

/** From the graph. Beside it the focus stays there, to go on along it; in the deck, it goes there. */
async function openFromGraph(id: string) {
  const entry = entries.value.find((item) => item.id === id)!
  if (entry.type === 'gap') return focusOn(id, 'alternatives')
  if (!wide.value) return openDetail(id)
  summaryOpener = undefined
  showEntry(id)
  openId.value = id
  announcement.value = t('set.graph.opened', { title: entry.title })
  await nextTick()
  // The row, in sight inside its list.
  region.value?.querySelector(`[data-entry="${id}"]`)?.scrollIntoView?.({ block: 'nearest' })
}

function toggleDetail(id: string) {
  if (openId.value !== id) return openDetail(id)
  // Closed from its row: the focus stays with it.
  summaryOpener = undefined
  return closeDetail()
}

/** On a phone, what gets the focus does not stay under the bottom bar. */
function uncover(event: FocusEvent) {
  const bar = region.value?.querySelector('[data-bar]')
  const target = event.target as HTMLElement
  if (wide.value || !bar || target.closest('[data-bar], [data-name-row], dialog')) return
  const at = target.getBoundingClientRect()
  const over = at.bottom - bar.getBoundingClientRect().top + 8
  if (at.height && over > 0 && at.height < window.innerHeight / 2) window.scrollBy(0, over)
}

// Opening another phase closes the track that was open in one.
watch(openPhase, (index) => {
  if (openId.value && phaseOf(shown.value, openId.value) !== index) openId.value = null
})

const cards = useTemplateRef<InstanceType<typeof PhaseCard>[]>('cards')
async function togglePhase(index: number) {
  showPhase(index)
  await nextTick()
  const card = cards.value?.find((card) => card.$el.dataset.phaseCard === String(index))
  if (wide.value) card?.reveal()
  else graph.reveal(card?.$el)
}

/** `button` is a button of the deck: the focus stays on it, if it can still go on. */
async function stepDetail(by: Side, button = false) {
  const next = neighbour(openId.value!, by)
  if (!next) return
  await openDetail(next.id, by)
  if (button) region.value?.querySelector<HTMLElement>(`[data-deck-step="${by}"]:not(:disabled)`)?.focus({ preventScroll: true })
}

const menuId = ref<string | null>(null)
const menuEntry = computed(() => tracks.value.find((track) => track.id === menuId.value))

function openMenu(id: string) {
  if (busy()) return
  menuId.value = id
  menu.value?.open()
}

async function fromMenu(direction: -1 | 1) {
  const id = menuId.value!
  const place = step(set.value!.phases, id, direction)
  if (!place || busy()) return
  menu.value?.close()
  await move(id, place, 'more')
}

function toPhaseFromMenu() {
  const entry = menuEntry.value!
  menu.value?.close()
  moveDialog.value?.open(entry)
}

async function toPhase(id: string, place: Place) {
  if (!busy()) await move(id, place, 'more')
}

async function removeFromMenu() {
  const entry = menuEntry.value!
  menu.value?.close()
  await removeEntry(entry)
}

function banFromMenu() {
  const entry = menuEntry.value!
  menu.value?.close()
  banDialog.value?.open(entry)
}

const ban = (track: TrackEntry, artistId: string) => editor.ban(track, artistId, () => banDialog.value?.close())

function askCorrection(entry: TrackEntry) {
  if (busy()) return
  correctionDialog.value?.open(entry)
}

function correctFromMenu() {
  const entry = menuEntry.value!
  menu.value?.close()
  askCorrection(entry)
}

function askAlternatives(entry: SetEntry, phase: PhaseKey) {
  if (busy()) return
  const { id: setId, revision } = set.value!
  const title = entry.type === 'track' ? entry.title : null
  alternativesDialog.value?.open({ setId, entryId: entry.id, revision, title, phase })
}

function askRegenerate() {
  if (busy() || !free.value) return
  regenerateDialog.value?.open()
}

/** Why nothing is left to regenerate. */
function nothingFree() {
  if (!entries.value.length) return 'set.regenerate.empty'
  // Releasing a pinned one frees something; a must-have cannot be released.
  if (mustHaves.value === entries.value.length) return 'set.regenerate.allMustHaves'
  return mustHaves.value ? 'set.regenerate.allKept' : 'set.regenerate.allPinned'
}

const regenerate = () => editor.regenerate(() => regenerateDialog.value?.close())

// The actions of the set: each one in one place, its row or the menu.

const exportPanel = useTemplateRef<InstanceType<typeof ExportPanel>>('exportPanel')
const setMenu = useTemplateRef('setMenu')
const more = useTemplateRef<HTMLButtonElement>('more')
const primaryControl = useTemplateRef<HTMLElement>('primaryControl')
/** What was last asked of Spotify came from the main action, not from the menu. */
let fromRow = false
const spotify = computed<SetMenuItem[]>(() => exportPanel.value?.actions ?? [])
const primary = computed(() => (wide.value ? spotify.value[0] : undefined))

/** One change at a time, and none while the set is being copied. */
const locked = computed(() => editing.value || store.duplicating)

const menuItems = computed<SetMenuItem[]>(() => [
  // In the row on wide screens; here, first and filled.
  ...(wide.value ? spotify.value.slice(1) : spotify.value.map((item, index) => ({ ...item, main: index === 0 }))),
  { id: 'must-have', label: t('set.mustHave.open'), disabled: locked.value },
  { id: 'rename', label: t('set.rename.open'), disabled: locked.value },
  {
    id: 'regenerate',
    label: t('set.regenerate.open'),
    hint: free.value ? undefined : t(nothingFree()),
    disabled: locked.value || !free.value,
  },
  { id: 'duplicate', label: t('set.duplicate.open'), hint: t('set.duplicate.hint'), disabled: locked.value },
  { id: 'delete', label: t('set.delete.open'), danger: true },
])

// Focused by hand: not every browser does it on click, and what opens gives the focus back to it.
function openSetMenu() {
  more.value?.focus()
  setMenu.value?.open()
}

function choose(id: string) {
  fromRow = false
  more.value?.focus()
  if (id === 'must-have') return askMustHave()
  if (id === 'rename') return renameDialog.value?.open()
  if (id === 'duplicate') return duplicate()
  if (id === 'regenerate') return askRegenerate()
  if (id === 'delete') return deleteDialog.value?.open()
  exportPanel.value?.perform(id)
}

/** Opens the copy. Whoever left is not moved: the notification leads there. */
async function duplicate() {
  const { id, name } = set.value!
  const result = await store.duplicate(id)
  // Whoever is back on the list read it before the copy was there.
  if (!here && (typeof result === 'object' || result === 'unconfirmed')) void store.refresh()
  if (typeof result === 'object') {
    const to = `/sesiones/${result.id}`
    const action = here ? undefined : { label: t('set.duplicate.see'), to }
    const text = here ? t('set.duplicate.done') : t('set.duplicate.made', { name })
    toasts.notify({ kind: 'done', text, action })
    if (here) await router.push(to)
    return
  }
  if (result === 'expired') return here ? router.push('/entrar') : undefined
  if (result === 'missing' && here) return gone()
  toasts.notify({ kind: 'error', title: t(`set.duplicate.${result}.title`), text: t(`set.duplicate.${result}.text`, { name }) })
}

function doPrimary(event: MouseEvent) {
  ;(event.currentTarget as HTMLElement).focus()
  const { id, disabled } = primary.value!
  if (disabled) return
  fromRow = true
  exportPanel.value?.perform(id)
}

/** Back to what was pressed. The main action may be a new element, or gone with a narrower window. */
function focusTrigger() {
  // Not if whoever waited has moved on: only from what says it is exporting, or from nowhere.
  const now = document.activeElement
  const status = region.value?.querySelector('[data-export-status]')
  if (now && !now.contains(status ?? null) && !status?.contains(now)) return
  ;((fromRow && primaryControl.value) || more.value)?.focus({ preventScroll: true })
}

onMounted(async () => {
  await load()
  await nextTick()
  await followAddress()
  // Whoever arrives from a control that is gone, as after creating, lands on the name.
  if (document.activeElement === document.body) title.value?.focus()
})
</script>

<template>
  <main
    ref="region"
    tabindex="-1"
    class="fit:flex fit:min-h-0 fit:flex-1 fit:flex-col"
    :data-stuck="graph.scrolled.value || undefined"
    @focusin="uncover"
  >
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

    <!-- The name row, and under it the set. -->
    <div v-else-if="set" class="flex flex-col gap-4 fit:min-h-0 fit:flex-1 fit:gap-3">
      <div class="flex items-center gap-2 max-lg:h-14 max-lg:gap-1" data-name-row data-morph="title">
        <a
          v-if="!wide"
          :href="router.resolve('/').href"
          data-back
          class="btn w-11 shrink-0 bg-transparent px-0"
          :aria-label="t('set.backToList')"
          @click.exact.prevent="history.toList()"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" class="size-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </a>
        <div class="min-w-0 flex-1 min-[75rem]:flex min-[75rem]:items-baseline min-[75rem]:gap-4">
          <h1 ref="title" tabindex="-1" class="truncate text-20 max-[23.4rem]:text-17 leading-tight font-strong tracking-title lg:text-24 min-[75rem]:text-36 min-[75rem]:tracking-display">
            {{ set.name }}
          </h1>
          <p class="truncate text-13 font-strong tabular-nums min-[75rem]:shrink-0 min-[75rem]:text-17">
            {{ t('set.summary', { profile: t(`profiles.short.${set.profile}`), duration: set.duration, bpm: set.bpm }) }}.
            {{ t('set.tracks', tracks.length) + (gaps ? ` ${t('set.andGaps', gaps)}` : '') }}.
          </p>
        </div>
        <div ref="lineSlot" class="flex w-72 min-w-0 flex-col gap-1 empty:hidden *:py-1" />
        <component
          :is="primary.href ? 'a' : 'button'"
          v-if="primary"
          ref="primaryControl"
          :type="primary.href ? undefined : 'button'"
          :href="primary.href"
          :rel="primary.href ? 'noreferrer' : undefined"
          data-primary
          data-morph="action"
          :data-set-action="primary.id"
          class="btn btn-primary relative shrink-0 overflow-clip whitespace-nowrap transition-[width,scale] duration-(--dur-520) ease-spring"
          :class="[exportPanel?.sending || exportPanel?.checked ? 'w-11 px-0' : 'w-60', exportPanel?.sending && 'opacity-100!']"
          :aria-haspopup="primary.id === 'export' || primary.id === 'update' ? 'dialog' : undefined"
          :aria-busy="exportPanel?.sending || undefined"
          :aria-disabled="primary.disabled || undefined"
          :aria-describedby="primary.disabled && !tracks.length ? 'nothing-to-export' : undefined"
          @click="primary.href || doPrimary($event)"
        >
          <!-- Still there while unseen: the button keeps its name. -->
          <span :class="{ 'opacity-0': exportPanel?.sending || exportPanel?.checked }">{{ primary.label }}</span>
          <span v-if="exportPanel?.sending" data-spinner aria-hidden="true" class="absolute size-5 rounded-full border-3 border-current border-r-transparent motion-safe:animate-spin" />
          <svg v-else-if="exportPanel?.checked" data-check aria-hidden="true" viewBox="0 0 24 24" class="absolute size-5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
            <path d="M5 12l5 5L19 7" />
          </svg>
        </component>
        <button
          ref="more"
          type="button"
          class="btn btn-line w-11 shrink-0 px-0"
          aria-haspopup="dialog"
          :aria-label="t('set.menu.open')"
          :data-tip="t('set.menu.tip')"
          data-set-menu
          @click="openSetMenu"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round">
            <path d="M5 12h.01M12 12h.01M19 12h.01" />
          </svg>
        </button>
      </div>

      <!-- On a desktop window the two columns share its height: the page does not scroll. On a low
           one it does, and the column of the graph stays in sight, scrolling on its own. -->
      <div class="max-lg:flex max-lg:flex-col max-lg:gap-4 lg:grid lg:items-start lg:grid-cols-[minmax(0,42%)_minmax(0,1fr)] lg:gap-4 fit:min-h-0 fit:flex-1 fit:grid-rows-[minmax(0,1fr)] fit:items-stretch">
        <!-- The room for the focus rings of what scrolls in it is its own: nothing sticks out sideways. -->
        <section
          class="flex min-w-0 flex-col gap-4 max-lg:contents fit:-mx-1.5 fit:min-h-0 fit:px-1.5 scrollbar-slim short:sticky short:top-4 short:-m-1.5 short:max-h-[calc(100dvh-var(--sp-20))] short:overflow-y-auto short:p-1.5 short:*:shrink-0 [@media(width>=64rem)_and_(34rem<=height<46rem)]:gap-2"
          :aria-label="t('set.summaryLabel')"
        >
          <!-- Without page scroll it is in the name row: the column has no height to give. -->
          <Teleport :to="lineSlot" :disabled="!fit || !lineSlot">
            <SetLine
              v-if="set.missingArtists.length"
              :title="t('set.incomplete.line')"
              :text="t('set.incomplete.text', { artists: set.missingArtists.join(', ') })"
            />
          </Teleport>
          <!-- What is under it takes what it needs, and the graph gives it up, down to a limit. -->
          <!-- On a phone it sticks under the name and shrinks to a strip. -->
          <div
            v-show="page === 'fases'"
            ref="graphBox"
            data-only="fases"
            :class="wide ? 'contents' : 'pointer-events-none sticky z-10 flex min-w-0 flex-col justify-end'"
            :style="wide ? undefined : { height: `${graph.big.value}px`, top: `${graph.top.value}px` }"
          >
            <div
              :class="wide ? 'contents' : 'pointer-events-auto shrink-0 [container-type:size]'"
              :style="wide ? undefined : { height: `${graph.height.value}px` }"
            >
              <SessionGraph
                :key="set.id"
                data-morph="panel"
                class="max-lg:h-full fit:min-h-45 fit:flex-[0_10000_max(230px,min(46%,100%_-_346px))] short:shrink-0"
                :phases="set.phases"
                :bpm="set.bpm"
                :lit="openPhase"
                :held="grabbed || dragging"
                :open-id="openId"
                @open="openFromGraph"
                @close="closeDetail"
              />
            </div>
          </div>
          <!-- It scrolls only if it cannot fit. The margin leaves room for the focus rings. -->
          <div class="scrollbar-slim relative flex min-w-0 flex-col gap-4 fit:-mx-1.5 fit:-my-1.5 fit:min-h-0 fit:flex-[1_1_auto] fit:overflow-y-auto fit:px-1.5 fit:py-1.5 fit:*:shrink-0">
            <div ref="detailSlot" class="empty:hidden" />
            <ExportPanel
              ref="exportPanel"
              :key="set.id"
              :set-id="set.id"
              :name="set.name"
              :tracks="tracks.length"
              :gaps="gaps"
              :exported="set.export"
              :busy="editing || grabbed"
              :covered="covered"
              :exported-to="fit ? exportedSlot : null"
              @done="onExported"
              @finished="focusTrigger"
              @reread="rereadExport"
              @expired="router.push('/entrar')"
              @missing="gone"
            />
            <!-- It speaks of the whole set, and an open track takes its place, not its state. -->
            <Teleport :to="summarySlot" :disabled="wide || !summarySlot">
              <SummaryTabs
                v-show="!covered"
                :key="set.id"
                v-enter
                class="fit:min-h-40 fit:flex-[1_1_auto] fit:shrink!"
                :phases="set.phases"
                :references="set.referenceArtists"
                :minutes="set.trackMinutes"
                :allow-repeated="set.settings.allowRepeated"
                :swipeable="!wide"
                @open="openFromSummary"
              >
                <template #exported>
                  <div ref="exportedSlot" class="empty:hidden" />
                </template>
              </SummaryTabs>
            </Teleport>
          </div>
        </section>

        <section
          v-show="page === 'fases'"
          ref="list"
          data-only="fases"
          :style="wide ? undefined : { minHeight: `${graph.room.value}px` }"
          class="relative flex min-w-0 flex-col gap-1 lg:gap-1.5 fit:min-h-0"
          :aria-label="t('set.list')"
        >
          <h2 class="sr-only">{{ t('set.list') }}</h2>
          <div v-if="unread" ref="unreadBox" tabindex="-1">
            <AppNotice kind="error" :title="t('set.edit.staleUnread.title')" :text="t('set.edit.staleUnread.text')" />
          </div>
          <p id="move-hint" class="sr-only">{{ t('set.edit.moveHint') }}</p>
          <PhaseCard
            v-for="(phase, phaseIndex) in shown"
            :key="phase.key"
            ref="cards"
            :phase="phase"
            :read="set.phases[phaseIndex]!"
            :phase-index="phaseIndex"
            :open="openPhase === phaseIndex"
            :over="over === phaseIndex"
            :disabled="editing || grabbed"
            :still="still"
            :deck="deckOf(phaseIndex)"
            @close="closeDetail"
            @toggle="togglePhase(phaseIndex)"
            @drag-start="onDragStart"
            @drop="onDrop"
          >
            <template #default="{ entry }">
              <TrackRow
                v-if="entry.type === 'track'"
                v-show="wide || openId !== entry.id"
                :entry="entry"
                :position="positions.get(entry.id)!"
                :transition="transitionOf(entry)"
                :moved="moving?.id === entry.id"
                :grabbed="grabbed"
                :editing="editing"
                :open="openId === entry.id"
                @toggle="toggleDetail(entry.id)"
                @close="closeDetail"
                @handle-key="onHandleKey($event, entry.id)"
                @handle-blur="onHandleBlur"
              />
              <!-- Keyed by the row, never by what pinning changes: it is not mounted again. -->
              <Teleport v-if="entry.type === 'track' && openId === entry.id" :to="detailSlot" :disabled="!wide || !detailSlot">
                <!-- On a phone it is inside the glass of the card: nothing blurs twice. -->
                <TrackDeck
                  :on="!wide"
                  :position="placed(entry.id).position"
                  :total="placed(entry.id).total"
                  :has-previous="!!neighbour(entry.id, -1)"
                  :has-next="!!neighbour(entry.id, 1)"
                  :from="slideFrom"
                  @step="stepDetail"
                  @close="closeDetail"
                >
                  <template v-for="(by, side) in { previous: -1, next: 1 } as const" :key="side" #[side]>
                    <TrackDetail
                      v-if="neighbour(entry.id, by)"
                      card
                      preview
                      class="flex min-w-0 flex-col rounded-card border border-rim bg-glass-in p-3"
                      :entry="neighbour(entry.id, by)!"
                      v-bind="placed(neighbour(entry.id, by)!.id)"
                      :editing="editing || grabbed"
                    />
                  </template>
                  <TrackDetail
                    ref="detail"
                    :class="wide ? 'glass-card my-2 fit:my-0 [@media(34rem<=height<52rem)]:p-3!' : 'flex min-w-0 flex-col rounded-card border border-rim bg-glass-in p-3'"
                    :card="!wide"
                    :entry="entry"
                    v-bind="placed(entry.id)"
                    :editing="editing || grabbed"
                    @pin="pin(entry.id, $event)"
                    @alternatives="askAlternatives(entry, placed(entry.id).phase)"
                    @menu="openMenu(entry.id)"
                    @close="closeDetail"
                    @write="askCorrection(entry)"
                    @step="stepDetail"
                  />
                </TrackDeck>
              </Teleport>
              <GapCard
                v-if="entry.type === 'gap'"
                :entry="entry"
                :minutes="set.trackMinutes"
                :allow-repeated="set.settings.allowRepeated"
                :settings="sameSettings"
                :editing="editing"
                @alternatives="askAlternatives(entry, phase.key)"
                @must-have="askMustHave(entry.id)"
                @remove="removeEntry(entry)"
              />
            </template>
          </PhaseCard>
        </section>
        <div v-show="wide || page === 'analisis'" ref="summarySlot" data-only="analisis" class="min-w-0 empty:hidden" />
      </div>
      <div class="flex flex-wrap items-center gap-3">
        <SpotifyLogo />
        <p class="text-13">{{ t('set.attribution') }}</p>
      </div>
      <template v-if="!wide">
        <button
          v-if="page === 'fases' && history.fromAnalysis.value"
          type="button"
          data-to-analysis
          class="btn btn-primary fixed bottom-[calc(var(--bar)+0.75rem)] left-1/2 z-30 -translate-x-1/2 whitespace-nowrap shadow-float"
          @click="router.back()"
        >
          {{ t('set.pages.backToAnalysis') }}
        </button>
        <SessionBar :set-id="set.id" :page="page" :to-review="toReview" @go="history.goTo($event)" />
      </template>
    </div>

    <p class="sr-only" aria-live="assertive" data-announcement>{{ announcement }}</p>

    <template v-if="set">
      <SetMenu ref="setMenu" :title="set.name" :items="menuItems" :anchor="wide ? more : null" @choose="choose" />

      <TrackMenu
        ref="menu"
        :entry="menuEntry"
        :phases="set.phases"
        @correct="correctFromMenu"
        @move="fromMenu"
        @to-phase="toPhaseFromMenu"
        @remove="removeFromMenu"
        @ban="banFromMenu"
      />

      <MoveDialog ref="moveDialog" :phases="set.phases" @confirm="toPhase" />

      <BanDialog ref="banDialog" @confirm="ban" />

      <CorrectionDialog ref="correctionDialog" @save="correct" />

      <AlternativesDialog
        ref="alternativesDialog"
        @use="useAlternative"
        @stale="staleSet"
        @expired="router.push('/entrar')"
      />

      <MustHaveDialog ref="mustHaveDialog" :chosen="chosenTracks" @add="editor.addMustHave" />

      <RegenerateDialog ref="regenerateDialog" :tracks="tracks.length" :pinned="kept - mustHaves" :must-haves="mustHaves" :gaps="gaps" @confirm="regenerate" />

      <RenameDialog ref="renameDialog" :set="set" @renamed="set.name = $event" @expired="router.push('/entrar')" @missing="gone" />

      <DeleteDialog ref="deleteDialog" :set="set" />
    </template>
  </main>
</template>

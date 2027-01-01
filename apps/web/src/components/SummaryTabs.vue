<script setup lang="ts">
import { CAMELOT_KEYS, type Artist, type SetDetail } from '@setcraft/shared'
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { analyse } from '../analysis'
import { phaseColor } from '../phases'
import { slideIn, useSwipe } from '../useSwipe'
import { useTransitionText } from '../useTransitionText'
import AppDialog from './AppDialog.vue'
import ArtistList from './ArtistList.vue'
import ReviewList, { type Reviewed } from './ReviewList.vue'
import SpotifyLogo from './SpotifyLogo.vue'
import { summaryItem, summaryMark } from './summaryItem'
import { useFitCount } from './useFitCount'

/**
 * The panel under the graph: five figures that are tabs. It speaks of the whole set, so it
 * knows nothing of which phase is open.
 */
const props = defineProps<{
  /** As last read: a move not saved yet changes nothing here. */
  phases: SetDetail['phases']
  references: Artist[]
  /** How long each song of the set lasts. */
  minutes: number
  allowRepeated: boolean | undefined
  /** On a phone the tabs are also changed with a swipe. */
  swipeable?: boolean
}>()

/** `from` is what was pressed, to give it the focus back. */
const emit = defineEmits<{ open: [id: string, from: HTMLElement] }>()

const { t, locale } = useI18n()
const transitionText = useTransitionText()
const uid = useId()

const data = computed(() => analyse(props.phases, props.references))

const IDS = ['review', 'tempo', 'keys', 'artists', 'export'] as const
type Tab = (typeof IDS)[number]
const tab = ref<Tab>('review')
const list = useTemplateRef<HTMLElement>('list')

const figures = computed<Record<Tab, { shown: string; said: string }>>(() => {
  const { review, keys, artists, export: facts } = data.value
  const count = (id: Tab, n: number) => ({ shown: String(n), said: t(`set.tabs.${id}.figure`, n) })
  return {
    review: count('review', review.length),
    tempo: count('tempo', facts.forced),
    keys: {
      shown: `${keys.neighbours}/${keys.pairs}`,
      said: t('set.tabs.keys.figure', { n: keys.neighbours, total: keys.pairs }),
    },
    artists: count('artists', artists.length),
    export: count('export', facts.songs),
  }
})

function onKey(event: KeyboardEvent) {
  // With a modifier the key belongs to the browser.
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const at = IDS.indexOf(tab.value)
  const next = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: IDS.length - 1 }[event.key]
  if (next === undefined) return
  event.preventDefault()
  tab.value = IDS[(next + IDS.length) % IDS.length]!
  list.value?.querySelector<HTMLElement>(`[data-tab="${tab.value}"]`)?.focus()
}

const pages = useTemplateRef<HTMLElement>('pages')
const at = computed(() => IDS.indexOf(tab.value))
const { dx, on: swipe } = useSwipe({
  enabled: () => !!props.swipeable,
  can: (by) => !!IDS[at.value + by],
  go: async (by) => {
    tab.value = IDS[at.value + by]!
    await nextTick()
    slideIn(pages.value?.querySelector<HTMLElement>(`[data-page="${tab.value}"]`), by)
  },
})
/** While it is held, the tab and its neighbours go along with the finger. */
const beside = (index: number) => !!dx.value && Math.abs(index - at.value) === 1
const follows = (index: number) =>
  dx.value && Math.abs(index - at.value) <= 1 ? { transform: `translateX(calc(${(index - at.value) * 100}% + ${dx.value}px))` } : undefined

const phaseName = (key: SetDetail['phases'][number]['key']) => t(`phases.${key}`)

const reviewed = computed(() =>
  data.value.review.map(({ entry, phase, n }): Reviewed => {
    const at = t('set.detail.position', { phase: phaseName(phase), n, total: data.value.jumps.length })
    const base = { id: entry.id, phase, at }
    if (entry.type === 'gap') {
      const reason = entry.reason === 'used' && props.allowRepeated ? 'usedHere' : entry.reason
      return {
        ...base,
        mark: 'gap' as const,
        head: t('set.gap.title', { n: props.minutes.toLocaleString(locale.value) }),
        text: t(`set.gap.${reason}`, { from: entry.bpmFrom, to: entry.bpmTo }),
      }
    }
    const warned = !!entry.transition?.warnings.length
    const missing =
      entry.bpm === null ? (entry.camelot === null ? 'noData' : 'noBpm') : entry.camelot === null ? 'noKey' : null
    return {
      ...base,
      mark: warned ? ('warning' as const) : ('unknown' as const),
      head: warned ? t('set.tabs.review.before', { title: entry.title }) : entry.title,
      text: [warned && transitionText(entry.transition!), missing && t(`set.${missing}`)].filter(Boolean).join('. '),
    }
  }),
)

const root = useTemplateRef<HTMLElement>('root')
/** The two lists that can outgrow the panel: what does not fit of them goes to a dialog. */
type Listed = 'review' | 'artists'

function useCapped(id: Listed, total: () => number) {
  const fitting = useFitCount(
    root,
    () => root.value?.querySelector<HTMLElement>(`[data-page="${id}"]`),
    () => [reviewed.value, data.value.artists, locale.value, props.swipeable],
    focusTab,
  )
  // On a phone the page scrolls and all of it is listed: nothing counted on a desktop stays.
  const shown = computed(() => (props.swipeable ? undefined : fitting.value))
  return { shown, hidden: computed(() => (shown.value === undefined ? 0 : Math.max(0, total() - shown.value))) }
}
const capped = {
  review: useCapped('review', () => reviewed.value.length),
  artists: useCapped('artists', () => data.value.artists.length),
}
const hiddenIn = (id: Tab) => (id === 'review' || id === 'artists' ? capped[id].hidden.value : 0)

const allDialog = useTemplateRef('allDialog')
/** The dialog and its list are only there while open. */
const listing = ref<Listed>()
let more: HTMLElement | undefined

async function showAll(id: Listed, event: MouseEvent) {
  more = event.currentTarget as HTMLElement
  // Focused by hand: not every browser does it on click, and the dialog gives the focus back to it.
  more.focus()
  listing.value = id
  await nextTick()
  allDialog.value?.open()
}

async function closeListed() {
  // Left for a song, the focus goes with it.
  if (!listing.value) return
  listing.value = undefined
  await nextTick()
  // With the window resized meanwhile all may fit: what opened the dialog is gone.
  if (!more?.isConnected) focusTab()
}

function focusTab() {
  list.value?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus()
}

// Narrowed to a phone, all is listed: the control that had the focus goes.
watch(
  () => props.swipeable,
  async () => {
    const held = document.activeElement
    if (!held?.matches('[data-more]') || !root.value?.contains(held)) return
    await nextTick()
    focusTab()
  },
)

/** The dialog is left for the song: coming back, the focus returns to what opened it. */
function openListed(id: string) {
  allDialog.value?.close()
  listing.value = undefined
  emit('open', id, more!)
}

const bpm = (value: number) => Math.round(value)

// The jumps drawn: up and down from no change, clamped to the limit of 6 %.
const height = (percent: number) => (Math.max(-6, Math.min(6, percent)) / 6) * 46
const bars = computed(() =>
  data.value.jumps.flatMap(({ id, phase, percent, forced }, x) => {
    if (percent === null) return []
    const size = Math.max(2, Math.abs(height(percent)))
    return [{ id, phase, forced, x, y: percent > 0 ? 50 - size : 50, size }]
  }),
)

// The Camelot wheel: twelve numbers around, minor inside and major outside.
const point = (radius: number, angle: number) => `${(radius * Math.sin(angle)).toFixed(2)} ${(-radius * Math.cos(angle)).toFixed(2)}`
const wheel = CAMELOT_KEYS.map((key) => {
  const n = parseInt(key)
  const [inner, outer] = key.endsWith('A') ? [44, 72] : [72, 100]
  const angle = (i: number) => (i / 12) * 2 * Math.PI
  const [from, to] = [angle(n - 0.5), angle(n + 0.5)]
  const middle = (inner + outer) / 2
  return {
    key,
    path: `M${point(outer, from)}A${outer} ${outer} 0 0 1 ${point(outer, to)}L${point(inner, to)}A${inner} ${inner} 0 0 0 ${point(inner, from)}Z`,
    x: middle * Math.sin(angle(n)),
    y: -middle * Math.cos(angle(n)) + 3.5,
  }
})
const usedKeys = computed(() => [...data.value.keys.used])

const top = computed(() => Math.max(1, ...data.value.artists.map((artist) => artist.songs)))

const facts = computed(() => {
  const { songs, gaps, forced, noData, pinned } = data.value.export
  return (Object.entries({ songs, gaps, forced, noData, pinned }) as [string, number][]).map(([key, n]) => ({
    key,
    n,
    text: t(`set.tabs.export.${key}`, n),
  }))
})
</script>

<template>
  <div ref="root" class="glass-card gap-0! p-0!" data-summary>
    <div ref="list" role="tablist" :aria-label="t('set.tabs.label')" class="relative grid shrink-0 grid-cols-5 border-b border-hair px-1" @keydown="onKey">
      <button
        v-for="id in IDS"
        :id="`${uid}-tab-${id}`"
        :key="id"
        type="button"
        role="tab"
        :data-tab="id"
        :aria-selected="tab === id"
        :aria-controls="`${uid}-page-${id}`"
        :aria-label="`${t(`set.tabs.${id}.tab`)}: ${figures[id].said}`"
        :tabindex="tab === id ? 0 : -1"
        class="flex min-h-12 min-w-0 flex-col items-center justify-center py-1 leading-tight focus-visible:-outline-offset-3 [@media(height<880px)]:min-h-11 [@media(height<880px)]:py-0.5"
        :class="tab === id ? 'text-ink' : 'text-muted'"
        @click="tab = id"
      >
        <span class="text-17 font-heavy tracking-display tabular-nums">{{ figures[id].shown }}</span>
        <span class="max-w-full text-12 font-strong wrap-anywhere">{{ t(`set.tabs.${id}.tab`) }}</span>
      </button>
      <span aria-hidden="true" class="pointer-events-none absolute inset-x-1 -bottom-px">
        <span
          class="block h-0.75 w-1/5 bg-ink transition-transform duration-(--dur-320) ease-spring"
          :style="{ transform: `translateX(${IDS.indexOf(tab) * 100}%)` }"
        />
      </span>
    </div>

    <!-- On a desktop all five share one cell: the panel is as tall as the longest, whichever shows. -->
    <div
      ref="pages"
      data-pages
      class="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] fit:grid-rows-[minmax(0,1fr)]"
      :class="swipeable && 'touch-pan-y touch-pinch-zoom overflow-clip'"
      v-on="swipeable ? swipe : {}"
    >
      <div
        v-for="(id, index) in IDS"
        :id="`${uid}-page-${id}`"
        :key="id"
        role="tabpanel"
        :data-page="id"
        :aria-labelledby="`${uid}-tab-${id}`"
        :tabindex="tab === id ? 0 : undefined"
        :inert="tab !== id"
        class="scrollbar-slim col-start-1 row-start-1 flex min-h-0 min-w-0 flex-col gap-2 rounded-b-card p-3 focus-visible:-outline-offset-3 fit:overflow-y-auto [@media(height<880px)]:gap-1.5 [@media(height<880px)]:p-2"
        :class="[
          tab !== id && !beside(index) && 'invisible max-lg:hidden',
          !dx && 'transition-transform duration-(--dur-320) ease-spring',
          hiddenIn(id) && 'fit:overflow-y-hidden!',
        ]"
        :style="follows(index)"
      >
        <h2 class="sr-only">{{ t(`set.tabs.${id}.title`) }}</h2>

        <template v-if="id === 'review'">
          <template v-if="reviewed.length">
            <ReviewList :entries="reviewed" :shown="capped.review.shown.value" @open="(entry, from) => emit('open', entry, from)" />
            <!-- What does not fit is not scrolled to: it is all in a dialog. -->
            <button v-if="capped.review.hidden.value" type="button" class="btn btn-line shrink-0" data-more aria-haspopup="dialog" @click="showAll('review', $event)">
              {{ t('set.tabs.review.more', { n: capped.review.hidden.value }) }}
            </button>
          </template>
          <p v-else>{{ t('set.tabs.review.none') }}</p>
        </template>

        <template v-else-if="id === 'tempo'">
          <p v-if="!bars.length">{{ t('set.tabs.tempo.none') }}</p>
          <template v-else>
            <svg
              :viewBox="`0 0 ${data.jumps.length} 100`"
              preserveAspectRatio="none"
              role="img"
              :aria-label="t('set.tabs.tempo.chart')"
              class="block h-18 w-full shrink-0 [@media(height<880px)]:h-12"
            >
              <!-- Up to 3 %, the ideal. -->
              <rect x="0" y="27" :width="data.jumps.length" height="46" class="fill-soft" />
              <line x1="0" y1="50" :x2="data.jumps.length" y2="50" class="stroke-line" vector-effect="non-scaling-stroke" />
              <rect
                v-for="bar in bars"
                :key="bar.id"
                data-jump
                :data-forced="bar.forced || undefined"
                :class="bar.forced ? 'fill-ink' : phaseColor[bar.phase].svg"
                :x="bar.x + 0.15"
                :y="bar.y"
                width="0.7"
                :height="bar.size"
              />
            </svg>
            <p class="text-13 text-muted">{{ t('set.tabs.tempo.biggest') }}</p>
            <ul class="flex flex-col gap-1.5 [@media(height<880px)]:gap-1">
              <li v-for="jump in data.biggest" :key="jump.id">
                <button
                  type="button"
                  data-biggest
                  :class="[summaryItem, phaseColor[jump.phase].edge]"
                  @click="emit('open', jump.id, $event.currentTarget as HTMLElement)"
                >
                  <span v-if="jump.forced" aria-hidden="true" :class="summaryMark" class="rounded-full bg-warn text-on-warn">!</span>
                  <span v-else aria-hidden="true" :class="summaryMark" class="rounded-full border-2 border-current">=</span>
                  <span class="flex min-w-0 flex-col">
                    <strong class="font-strong [@media(height<880px)]:text-13">
                      <span v-if="jump.forced" class="sr-only">{{ t('set.warnings.bpm') }}. </span>
                      {{ t('set.tabs.tempo.jump', { percent: transitionText.short(jump), title: jump.title }) }}
                    </strong>
                    <span class="text-13 [@media(height<880px)]:text-12">{{ t('set.tabs.tempo.change', { from: bpm(jump.from), to: bpm(jump.to) }) }}</span>
                  </span>
                </button>
              </li>
            </ul>
          </template>
        </template>

        <template v-else-if="id === 'keys'">
          <div class="flex items-center gap-3">
            <svg
              viewBox="-102 -102 204 204"
              role="img"
              :aria-label="usedKeys.length ? t('set.tabs.keys.wheel', { keys: usedKeys.map(([key]) => key).join(', ') }) : t('set.tabs.keys.noKeys')"
              class="aspect-square w-[min(46%,14rem)] shrink-0 [@media(height<880px)]:w-[min(40%,9rem)]"
            >
              <template v-for="cell in wheel" :key="cell.key">
                <path
                  :d="cell.path"
                  :data-used="data.keys.used.has(cell.key) || undefined"
                  :class="data.keys.used.has(cell.key) ? 'fill-ink stroke-surface' : 'fill-none stroke-line'"
                />
                <text
                  :x="cell.x"
                  :y="cell.y"
                  text-anchor="middle"
                  font-size="10"
                  aria-hidden="true"
                  :class="data.keys.used.has(cell.key) ? 'fill-surface font-heavy' : 'fill-muted'"
                >
                  {{ cell.key }}
                </text>
              </template>
            </svg>
            <div class="flex min-w-0 flex-col gap-1">
              <p v-if="data.keys.pairs">
                <strong class="block text-24 font-heavy tracking-display tabular-nums">
                  {{ t('set.tabs.keys.ratio', { n: data.keys.neighbours, total: data.keys.pairs }) }}
                </strong>
                {{ t('set.tabs.keys.neighbours') }}
              </p>
              <p v-else>{{ t('set.tabs.keys.none') }}</p>
              <p class="text-13 text-muted wrap-anywhere">{{ usedKeys.map(([key, n]) => `${key}: ${n}`).join(', ') }}</p>
            </div>
          </div>
        </template>

        <template v-else-if="id === 'artists'">
          <p v-if="!data.artists.length">{{ t('set.tabs.artists.none') }}</p>
          <template v-else>
            <ArtistList :artists="data.artists" :top="top" :shown="capped.artists.shown.value" />
            <button v-if="capped.artists.hidden.value" type="button" class="btn btn-line shrink-0" data-more aria-haspopup="dialog" @click="showAll('artists', $event)">
              {{ t('set.tabs.artists.more', { n: capped.artists.hidden.value }) }}
            </button>
          </template>
        </template>

        <template v-else>
          <slot name="exported" />
          <ul class="flex flex-col">
            <li v-for="fact in facts" :key="fact.key" :data-fact="fact.key" class="flex items-baseline gap-3 border-b border-hair py-1 [@media(height<880px)]:py-0.5">
              <b class="min-w-9 text-right text-20 tabular-nums">{{ fact.n }}</b>
              <span class="min-w-0 wrap-anywhere">{{ fact.text }}</span>
            </li>
          </ul>
        </template>
      </div>
    </div>

    <!-- The panel changes place with the width of the window, and a modal dialog that is moved
         stops being modal: it stays out of it. -->
    <Teleport to="body">
      <AppDialog v-if="listing" ref="allDialog" :title="t(`set.tabs.${listing}.title`)" @close="closeListed">
        <SpotifyLogo />
        <ReviewList v-if="listing === 'review'" :entries="reviewed" @open="openListed" />
        <ArtistList v-else :artists="data.artists" :top="top" />
      </AppDialog>
    </Teleport>
  </div>
</template>

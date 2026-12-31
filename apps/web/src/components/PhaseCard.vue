<script setup lang="ts">
import type { SetDetail } from '@setcraft/shared'
import Sortable, { type SortableEvent } from 'sortablejs'
import { computed, useId, useTemplateRef, watch, type ObjectDirective } from 'vue'
import { useI18n } from 'vue-i18n'
import { enter, reducedMotion, spring } from '../enter'
import { phaseSummary, type Place, type TrackEntry } from '../entries'
import { phaseColor } from '../phases'
import { useToastsStore } from '../stores/toasts'

/**
 * A phase: what is said of it and, open, its entries, which can be dragged to another card. The
 * slot draws each one.
 */
const props = defineProps<{
  /** As shown, with a move in progress. */
  phase: SetDetail['phases'][number]
  /** As last read: what the header says does not change with something half done. */
  read: SetDetail['phases'][number]
  phaseIndex: number
  open: boolean
  /** Something dragged is over this card, closed. */
  over: boolean
  /** Nothing is dragged meanwhile. */
  disabled: boolean
  /** A song is being moved: the list shows at once. */
  still: boolean
  /** On a phone, the song open as a deck: it takes the place of the list. */
  deck?: { id: string; position: number; total: number } | null
}>()

const emit = defineEmits<{ close: []; toggle: []; dragStart: [item: HTMLElement]; drop: [id: string, place: Place, cancelled: boolean] }>()

const { t } = useI18n()
const listId = useId()
const head = useTemplateRef<HTMLButtonElement>('head')

/** As in the deck: a notification goes first, and takes the key. */
const toasts = useToastsStore()
function onEscape(event: KeyboardEvent) {
  if (toasts.current) return
  event.preventDefault()
  emit('close')
}

const summary = computed(() => phaseSummary(props.read.entries))
/** What its songs run at, not what was asked of the phase. */
const range = computed(() => {
  const bpms = props.read.entries.flatMap((e) => (e.type === 'track' && e.bpm !== null ? [Math.round(e.bpm)] : []))
  return bpms.length ? t('set.phaseCard.range', { from: Math.min(...bpms), to: Math.max(...bpms) }) : ''
})
/** How it is entered and left, by the first and last song with BPM. */
const ends = computed(() => {
  const say = (song: TrackEntry | null) =>
    song ? [t('set.phaseCard.bpm', { bpm: Math.round(song.bpm!) }), song.camelot].filter(Boolean).join(' ') : t('set.phaseCard.unknown')
  return [
    { name: t('set.phaseCard.in'), value: say(summary.value.first) },
    { name: t('set.phaseCard.out'), value: say(summary.value.last) },
  ]
})
const energy = computed(() => {
  const { energy } = summary.value
  if (!energy) return t('set.phaseCard.unknown')
  return energy.from === energy.to ? `${energy.from}` : t('set.phaseCard.span', energy)
})

/** Opening one closes another above: the pressed one does not leave the screen. */
defineExpose({ reveal: () => head.value?.scrollIntoView?.({ block: 'nearest' }) })

const list = useTemplateRef<HTMLElement>('list')
watch(
  [() => props.open, () => props.still],
  ([open, still], [wasOpen, wasStill]) => open && !wasOpen && !still && !wasStill && enter(list.value),
  { flush: 'post' },
)

/** Where the dragged row was, to put it back: the page is drawn from the data. */
let origin: Node | null = null

// Escape, leaving the window or the system taking the touch away: nothing was dropped.
const cancelled = (event?: Event) =>
  event?.type === 'touchcancel' ||
  event?.type === 'pointercancel' ||
  (event as DragEvent | undefined)?.dataTransfer?.dropEffect === 'none'

function onDragEnd(sortable: SortableEvent) {
  const { item, from, to, newDraggableIndex } = sortable
  const { originalEvent } = sortable as SortableEvent & { originalEvent?: Event }
  from.insertBefore(item, origin)
  const id = item.dataset.entry!
  const place = { phase: Number(to.dataset.phase), index: newDraggableIndex! }
  emit('drop', id, place, cancelled(originalEvent))
}

/** The hole left in the list says where the row would go. */
function sayWhere({ item, to, from }: SortableEvent, index: number) {
  item.dataset.hole = t('set.edit.hole', { phase: (to ?? from).dataset.name, n: index + 1 })
}

const vSortable: ObjectDirective<HTMLElement, boolean> = {
  mounted(element, { value }) {
    Sortable.create(element, {
      group: 'entries',
      draggable: '[data-entry]',
      // The other rows make way for the one in hand.
      animation: reducedMotion() ? 0 : 240,
      easing: spring(),
      handle: '[data-handle]',
      // In the list, where it would land; in the hand, the row itself.
      ghostClass: 'drag-hole',
      dragClass: 'drag-copy',
      fallbackClass: 'drag-copy',
      // The copy under a finger goes on the body: the card's blur would shift it and a closed list hide it.
      fallbackOnBody: true,
      disabled: value,
      // On a phone the page advances before the finger reaches the bottom bar.
      scrollSensitivity: matchMedia('(min-width: 64rem)').matches ? 30 : 112,
      onStart: (event) => {
        const { item } = event
        origin = item.nextSibling
        sayWhere(event, event.oldDraggableIndex!)
        emit('dragStart', item)
      },
      onChange: (event) => sayWhere(event, event.newDraggableIndex!),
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
</script>

<template>
  <section
    :data-phase-card="phaseIndex"
    :data-morph="`ph-${phase.key}`"
    class="glass-card gap-0! border-l-3! p-0!"
    :class="[
      phaseColor[phase.key].card,
      // In a window that does not scroll: closed, they share the height by their minutes; the open
      // one takes what its songs need and, from there on, its list scrolls.
      open
        ? 'border-y-line border-r-line fit:min-h-32 fit:[flex:var(--minutes)_1_auto]'
        : 'max-lg:[flex:var(--minutes)_1_0px] fit:min-h-13 fit:overflow-clip fit:[container-type:size] fit:[flex:var(--minutes)_1_0px]',
      over && !open && 'outline-3 -outline-offset-3 outline-ink outline-dashed',
    ]"
    :style="{ '--minutes': read.minutes }"
  >
    <div v-if="deck" data-deck-head class="flex min-h-14 items-center gap-2 pt-1.5 pr-1.5 pl-3">
      <h3 class="min-w-0 flex-1 text-17 font-strong leading-tight tracking-title">{{ t(`phases.${phase.key}`) }}</h3>
      <span class="text-13 text-muted tabular-nums">{{ t('set.deck.at', { n: deck.position, total: deck.total }) }}</span>
      <button
        type="button"
        data-action="close"
        class="btn btn-line w-11 shrink-0 px-0"
        :aria-label="t('set.detail.close')"
        @click="emit('close')"
        @keydown.esc.exact="onEscape"
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
    <h3 v-else :class="!open && 'max-lg:flex max-lg:flex-1 max-lg:flex-col fit:h-full'">
      <button
        ref="head"
        type="button"
        data-phase-head
        class="flex min-h-11 w-full min-w-0 flex-col gap-1.5 rounded-card px-3 py-3 text-left -outline-offset-3 lg:px-4"
        :class="
          open
            ? 'cursor-default'
            : 'cursor-pointer max-lg:min-h-19 max-lg:flex-1 max-lg:justify-center fit:h-full fit:justify-center fit:py-1 fit:[@container(height<76px)]:flex-row fit:[@container(height<76px)]:flex-wrap fit:[@container(height<76px)]:content-center fit:[@container(height<76px)]:items-center fit:[@container(height<76px)]:gap-x-3 fit:[@container(height<76px)]:gap-y-0'
        "
        :aria-expanded="open"
        :aria-controls="listId"
        :aria-disabled="open || undefined"
        @click="open || emit('toggle')"
      >
        <span class="flex w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1" :class="!open && 'fit:[@container(height<76px)]:w-auto'">
          <span class="text-17 font-strong leading-tight tracking-title" :class="open ? 'lg:text-28 lg:tracking-display' : 'lg:text-24'">{{ t(`phases.${phase.key}`) }}</span>
          <span v-if="summary.warnings" class="flex items-center">
            <span aria-hidden="true" class="grid size-5 place-items-center rounded-full bg-alert text-13 font-heavy text-on-alert">!</span>
            <span class="sr-only">{{ t('set.phaseCard.warnings', summary.warnings) }}</span>
          </span>
          <span v-if="summary.gaps" class="rounded-full border-2 border-dashed border-line px-2 text-12 font-strong leading-tight">
            {{ t('set.phaseCard.gap', summary.gaps) }}
          </span>
          <span class="ml-auto flex flex-wrap justify-end gap-x-3 text-13 leading-tight text-muted tabular-nums">
            <span>{{ t('set.phaseCard.minutes', { n: read.minutes }) }}</span>
            <span :class="!open && 'fit:[@container(height<76px)_and_(width<48rem)]:hidden'">{{ t('set.tracks', summary.songs) }}</span>
            <span v-if="open && range" class="hidden lg:inline">{{ range }}</span>
          </span>
        </span>
        <span v-if="!open" class="flex w-full min-w-0 flex-wrap gap-x-4 gap-y-0.5 text-13 leading-tight text-muted tabular-nums lg:text-15 fit:[@container(height<76px)]:ml-auto fit:[@container(height<76px)]:w-auto fit:[@container(height<76px)]:text-13">
          <span v-if="!read.entries.length">{{ t('set.phaseCard.empty') }}</span>
          <template v-else>
            <span v-for="end in ends" :key="end.name">{{ end.name }} <strong class="font-strong text-ink">{{ end.value }}</strong></span>
            <span class="fit:[@container(height<76px)_and_(width<48rem)]:hidden">{{ t('set.detail.energy') }} <strong class="font-strong text-ink">{{ energy }}</strong></span>
          </template>
        </span>
      </button>
    </h3>
    <ol :id="listId" ref="list" v-sortable="disabled" class="scrollbar-slim relative flex flex-col gap-1 px-1 pb-1 lg:px-1.5 lg:pb-1.5 fit:min-h-0 fit:flex-1 fit:overflow-y-auto fit:*:shrink-0" :class="!open && 'hidden'" :data-phase="phaseIndex" :data-name="t(`phases.${phase.key}`)">
      <li v-if="!phase.entries.length" class="grid min-h-11 place-items-center rounded-row border-2 border-dashed border-line px-2 py-2 text-13">
        {{ t('set.edit.emptyPhase') }}
      </li>
      <li v-for="(entry, index) in phase.entries" v-show="!deck || deck.id === entry.id" :key="entry.id" :data-entry="entry.id" class="min-w-0 list-none">
        <slot :entry="entry" :index="index" />
      </li>
    </ol>
  </section>
</template>

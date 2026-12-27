<script setup lang="ts">
import type { SetDetail, Transition } from '@setcraft/shared'
import Sortable, { type SortableEvent } from 'sortablejs'
import type { ObjectDirective } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Place } from '../entries'
import { phaseColor } from '../phases'
import TransitionRow from './TransitionRow.vue'

/** A phase and its entries, which can be dragged to another card. The slot draws each one. */
defineProps<{
  phase: SetDetail['phases'][number]
  phaseIndex: number
  /** The transition into its first entry, shown above its name. */
  lead: Transition | null
  /** Nothing is dragged meanwhile. */
  disabled: boolean
}>()

const emit = defineEmits<{ drop: [id: string, place: Place] }>()

const { t } = useI18n()

/** Where the dragged row was, to put it back: the page is drawn from the data. */
let origin: Node | null = null

function onDragEnd({ item, from, to, newDraggableIndex }: SortableEvent) {
  from.insertBefore(item, origin)
  const id = item.dataset.entry!
  const place = { phase: Number(to.dataset.phase), index: newDraggableIndex! }
  emit('drop', id, place)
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
</script>

<template>
  <TransitionRow v-if="lead" :transition="lead" />
  <div class="flex flex-wrap items-baseline justify-between gap-x-4 border-b-2 pt-5 pb-2" :class="phaseColor[phase.key].border">
    <h3 class="font-semibold">{{ t(`phases.${phase.key}`) }}</h3>
    <span class="text-sm tabular-nums">
      {{ t('set.phase', { minutes: phase.minutes, from: phase.bpmFrom, to: phase.bpmTo }) }}
    </span>
  </div>
  <ol v-sortable="disabled" class="flex flex-col" :data-phase="phaseIndex">
    <li v-if="!phase.entries.length" class="py-3 text-sm">{{ t('set.edit.emptyPhase') }}</li>
    <li v-for="(entry, index) in phase.entries" :key="entry.id" :data-entry="entry.id">
      <slot :entry="entry" :index="index" />
    </li>
  </ol>
</template>

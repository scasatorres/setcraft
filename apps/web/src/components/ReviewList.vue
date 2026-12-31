<script setup lang="ts">
import type { PhaseKey } from '@setcraft/shared'
import { useI18n } from 'vue-i18n'
import { phaseColor } from '../phases'
import { summaryItem, summaryMark } from './summaryItem'

/** What is worth a look, each one a button that opens it. */
export interface Reviewed {
  id: string
  phase: PhaseKey
  at: string
  mark: 'gap' | 'warning' | 'unknown'
  head: string
  text: string
}

defineProps<{
  entries: Reviewed[]
  /** How many are in sight, from the first. All of them without it. */
  shown?: number
}>()

/** `from` is what was pressed, to give it the focus back. */
const emit = defineEmits<{ open: [id: string, from: HTMLElement] }>()

const { t } = useI18n()
</script>

<template>
  <ul class="flex flex-col gap-1.5 [@media(height<880px)]:gap-0.5">
    <li v-for="(entry, index) in entries" v-show="shown === undefined || index < shown" :key="entry.id">
      <button type="button" :data-review="entry.id" :class="[summaryItem, phaseColor[entry.phase].edge]" @click="emit('open', entry.id, $event.currentTarget as HTMLElement)">
        <span v-if="entry.mark === 'warning'" aria-hidden="true" :class="summaryMark" class="rounded-full bg-warn text-on-warn">!</span>
        <span v-else-if="entry.mark === 'unknown'" aria-hidden="true" :class="summaryMark" class="rounded-full border-2 border-current">?</span>
        <span v-else aria-hidden="true" class="mt-0.5 shrink-0 rounded-sm border-2 border-dashed border-current px-1.5 text-11 font-heavy">
          {{ t('set.graph.gap') }}
        </span>
        <span class="flex min-w-0 flex-col">
          <strong class="font-strong [@media(height<880px)]:text-13">{{ entry.head }}</strong>
          <span class="text-13 [@media(height<880px)]:text-12">{{ entry.at }}. {{ entry.text }}</span>
        </span>
      </button>
    </li>
  </ul>
</template>

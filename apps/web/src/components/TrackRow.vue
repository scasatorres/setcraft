<script setup lang="ts">
import type { PhaseKey } from '@setcraft/shared'
import { useI18n } from 'vue-i18n'
import type { TrackEntry } from '../entries'
import { phaseColor } from '../phases'

defineProps<{
  entry: TrackEntry
  phase: PhaseKey
  /** It is the one being moved. */
  moved: boolean
  /** A move was started with the keyboard. */
  grabbed: boolean
  /** An edit is waiting: nothing else is sent. */
  editing: boolean
}>()

const emit = defineEmits<{
  pin: [pinned: boolean]
  remove: []
  alternatives: []
  write: []
  menu: []
  handleKey: [event: KeyboardEvent]
  handleBlur: []
}>()

const { t } = useI18n()

const icons = {
  move: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
  pin: 'M9 3h6l-1 7 3 3v2H7v-2l3-3zM12 15v6',
  remove: 'M6 6l12 12M18 6L6 18',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  swap: 'M7 7h12l-3-3M17 17H5l3 3',
}
</script>

<template>
  <div
    class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 border-l-4 py-2.5 pl-3"
    :class="[
      phaseColor[phase].border,
      moved ? 'bg-raise outline-2 outline-neon outline-dashed' : entry.pinned && 'bg-linear-to-r from-neon/10 to-transparent',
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
          @click="emit('write')"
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
        :aria-pressed="grabbed && moved"
        :aria-disabled="editing"
        @keydown="emit('handleKey', $event)"
        @blur="emit('handleBlur')"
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
        @click="emit('pin', !entry.pinned)"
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
        @click="emit('alternatives')"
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
        @click="emit('remove')"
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
        @click="emit('menu')"
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round">
          <path :d="icons.more" />
        </svg>
      </button>
    </div>
  </div>
</template>

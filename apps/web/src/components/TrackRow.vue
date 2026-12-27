<script setup lang="ts">
import type { PhaseKey } from '@setcraft/shared'
import { useI18n } from 'vue-i18n'
import type { TrackEntry } from '../entries'
import { phaseColor } from '../phases'
import { useToastsStore } from '../stores/toasts'

defineProps<{
  entry: TrackEntry
  phase: PhaseKey
  /** It is the one being moved. */
  moved: boolean
  /** A move was started with the keyboard. */
  grabbed: boolean
  /** An edit is waiting: nothing else is sent. */
  editing: boolean
  /** Its detail is the one open. */
  open: boolean
}>()

const emit = defineEmits<{
  toggle: []
  close: []
  write: []
  handleKey: [event: KeyboardEvent]
  handleBlur: []
}>()

const { t } = useI18n()
const toasts = useToastsStore()

function onEscape(event: KeyboardEvent, open: boolean) {
  // A notification goes first: it listens further out.
  if (!open || toasts.current) return
  event.preventDefault()
  emit('close')
}
</script>

<template>
  <div
    class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 border-l-4 py-2.5 pl-3"
    :class="[
      phaseColor[phase].border,
      moved ? 'bg-raise outline-2 outline-neon outline-dashed' : entry.pinned && 'bg-linear-to-r from-neon/10 to-transparent',
      open && !moved && 'bg-soft',
    ]"
  >
    <!-- The whole block opens the detail: the button stretches over it, under its other controls. -->
    <div class="relative flex min-w-0 flex-col gap-1">
      <button
        type="button"
        data-action="open"
        class="flex min-h-11 min-w-0 cursor-pointer flex-col justify-center text-left after:absolute after:inset-0"
        :aria-label="t('set.detail.open', { title: entry.title })"
        :aria-describedby="`artists-${entry.id}`"
        :aria-expanded="open"
        :aria-current="open ? 'true' : undefined"
        @click="emit('toggle')"
        @keydown.esc="onEscape($event, open)"
      >
        <span class="font-semibold wrap-anywhere">{{ entry.title }}</span>
        <span :id="`artists-${entry.id}`" class="text-sm wrap-anywhere">{{ entry.artists.join(', ') }}</span>
      </button>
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
          class="btn relative z-(--z-local) text-sm"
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
        class="relative z-(--z-local) inline-flex min-h-11 items-center self-start text-sm text-neon underline underline-offset-3"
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
          <path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" />
        </svg>
      </button>
    </div>
  </div>
</template>

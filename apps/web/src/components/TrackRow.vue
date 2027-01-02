<script setup lang="ts">
import type { Transition } from '@setcraft/shared'
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import type { TrackEntry } from '../entries'
import { useToastsStore } from '../stores/toasts'
import { useTransitionText } from '../useTransitionText'
import VoteIcon from './VoteIcon.vue'

/** A track as a card with two controls: the one that opens it and the handle that moves it. */
const props = defineProps<{
  entry: TrackEntry
  /** Its place in the whole set, from 1. */
  position: number
  /** Into it from the entry before. Null if there is none to tell of. */
  transition: Transition | null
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
  handleKey: [event: KeyboardEvent]
  handleBlur: []
}>()

const { t } = useI18n()
const toasts = useToastsStore()
const transitionText = useTransitionText()
const id = useId()

const change = computed(() => {
  const { transition } = props
  if (!transition) return null
  return {
    short: transitionText.short(transition),
    full: transitionText(transition),
    warn: !!transition.warnings.length,
  }
})

function onEscape(event: KeyboardEvent) {
  // A notification goes first: it listens further out.
  if (!props.open || toasts.current) return
  event.preventDefault()
  emit('close')
}
</script>

<template>
  <div
    class="flex items-stretch rounded-row"
    :class="[
      open ? 'bg-solid text-on-solid [--muted:var(--on-solid)]' : 'bg-glass-in ring-1 ring-rim ring-inset',
      moved && 'outline-2 outline-ink outline-dashed',
    ]"
  >
    <button
      type="button"
      data-action="open"
      class="grid min-h-11 min-w-0 flex-1 cursor-pointer grid-cols-[1.25rem_minmax(0,1fr)_auto_2.25rem_2rem] items-center gap-x-1.5 rounded-row py-1.5 pr-1 pl-1.5 text-left -outline-offset-3"
      :class="open && 'focus-visible:outline-on-solid'"
      :aria-label="t('set.detail.open', { title: entry.title })"
      :aria-describedby="`${id}-position ${id}-artists ${id}-change ${id}-bpm ${id}-key`"
      :aria-expanded="open"
      :aria-current="open ? 'true' : undefined"
      @click="emit('toggle')"
      @keydown.esc="onEscape"
    >
      <span :id="`${id}-position`" class="text-12 text-muted tabular-nums">{{ position }}</span>
      <span class="flex min-w-0 flex-col gap-0.5">
        <span data-title class="text-13 font-strong leading-tight wrap-anywhere lg:text-15">{{ entry.title }}</span>
        <span :id="`${id}-artists`" class="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-12 leading-tight text-muted wrap-anywhere">
          <span class="min-w-0">{{ entry.artists.join(', ') }}</span>
          <span v-if="entry.mustHave" class="rounded-full border border-line px-1.5 font-strong">{{ t('set.mustHave.badge') }}</span>
          <span
            v-if="entry.pinned && !entry.mustHave"
            class="rounded-full px-1.5 font-strong"
            :class="open ? 'bg-on-solid text-solid' : 'bg-solid text-on-solid'"
          >{{ t('set.edit.pinned') }}</span>
          <span v-if="entry.correction" class="rounded-full border border-line px-1.5 font-strong">{{ t('set.correct.mark') }}</span>
          <span v-if="entry.vote" data-vote-mark class="inline-flex items-center rounded-full border border-line px-1.5 py-0.5">
            <VoteIcon :value="entry.vote" filled class="size-3" />
            <span class="sr-only">{{ t(entry.vote > 0 ? 'set.vote.likedMark' : 'set.vote.dislikedMark') }}</span>
          </span>
        </span>
      </span>
      <span :id="`${id}-change`" class="justify-self-end text-12 leading-tight tabular-nums">
        <template v-if="change">
          <span
            aria-hidden="true"
            class="inline-block"
            :class="change.warn ? 'rounded-full bg-warn px-1.5 py-0.5 font-strong text-on-warn ring-1 ring-on-solid' : 'text-muted'"
          ><template v-if="change.warn">! </template>{{ change.short ?? '?' }}</span>
          <span class="sr-only">{{ change.full }}</span>
        </template>
      </span>
      <span :id="`${id}-bpm`" class="text-right text-17 font-heavy leading-tight tabular-nums">
        <template v-if="entry.bpm !== null">{{ Math.round(entry.bpm) }}<span class="sr-only"> BPM</span></template>
        <template v-else>
          <span aria-hidden="true">?</span>
          <span class="sr-only">{{ t(entry.camelot ? 'set.noBpm' : 'set.noData') }}</span>
        </template>
      </span>
      <span :id="`${id}-key`" class="text-right text-13 font-strong tabular-nums">
        <template v-if="entry.camelot"><span class="sr-only">{{ `${t('set.key')} ` }}</span>{{ entry.camelot }}</template>
        <template v-else>
          <span aria-hidden="true">?</span>
          <span v-if="entry.bpm !== null" class="sr-only">{{ t('set.noKey') }}</span>
        </template>
      </span>
    </button>
    <button
      type="button"
      data-handle
      data-action="move"
      class="grid min-h-11 w-11 shrink-0 cursor-grab touch-none place-items-center rounded-row text-muted -outline-offset-3 select-none aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
      :class="open ? 'focus-visible:outline-on-solid' : '[@media(hover:hover)]:hover:bg-soft [@media(hover:hover)]:hover:text-ink'"
      :aria-label="t('set.edit.move', { title: entry.title })"
      :data-tip="t('tips.move')"
      data-tip-side="right"
      aria-describedby="move-hint"
      :aria-pressed="grabbed && moved"
      :aria-disabled="editing"
      @keydown="emit('handleKey', $event)"
      @blur="emit('handleBlur')"
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" class="pointer-events-none size-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
        <path d="M4 7h16M4 12h16M4 17h16" />
      </svg>
    </button>
  </div>
</template>

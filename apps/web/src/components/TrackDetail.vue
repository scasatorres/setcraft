<script setup lang="ts">
import type { PhaseKey, SetEntry, VoteValue } from '@setcraft/shared'
import { computed, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import type { TrackEntry } from '../entries'
import { useToastsStore } from '../stores/toasts'
import { useTransitionText } from '../useTransitionText'
import SpotifyLogo from './SpotifyLogo.vue'
import SwitchControl from './SwitchControl.vue'
import VoteIcon from './VoteIcon.vue'

/** An opened track: what it is, where it comes from and what can be done with it. */
const props = defineProps<{
  entry: TrackEntry
  phase: PhaseKey
  /** Its place in the whole set, from 1. */
  position: number
  total: number
  previous: SetEntry | undefined
  /** An edit is waiting: nothing else is sent. */
  editing: boolean
  /** A card of the phone deck: its close is in the header of the phase. */
  card?: boolean
  /** A neighbour peeking: it is not the open one. */
  preview?: boolean
}>()

const emit = defineEmits<{
  pin: [pinned: boolean]
  /** `null` takes the vote back. */
  vote: [value: VoteValue | null]
  alternatives: []
  menu: []
  close: []
  /** To write the BPM and the key that are missing. */
  write: []
  /** To the track before or after it. */
  step: [by: -1 | 1]
}>()

const { t } = useI18n()
const toasts = useToastsStore()
const transitionText = useTransitionText()
const helpId = useId()
const root = useTemplateRef<HTMLElement>('root')
const heading = useTemplateRef<HTMLHeadingElement>('heading')

defineExpose({
  /** For whoever opens it: the title takes the focus, and it is brought into view unless who opens it sees to that. */
  reveal(scroll = true) {
    heading.value?.focus({ preventScroll: true })
    if (scroll) root.value?.scrollIntoView?.({ block: 'nearest' })
  },
})

const stats = computed(() => {
  const { bpm, camelot, energy } = props.entry
  return [
    { name: t('set.detail.bpm'), value: bpm === null ? null : Math.round(bpm) },
    { name: t('set.key'), value: camelot },
    { name: t('set.detail.energy'), value: energy === null ? null : Math.round(energy * 10) },
  ]
})

const votes = [
  { value: 1, label: 'set.vote.like' },
  { value: -1, label: 'set.vote.dislike' },
] as const
const voteHelp = computed(() =>
  t(props.entry.vote === 1 ? 'set.vote.liked' : props.entry.vote === -1 ? 'set.vote.disliked' : 'set.vote.none'),
)

const from = computed(() => {
  const { previous, entry } = props
  if (!previous) return { head: t('set.detail.entry'), text: t('set.detail.first') }
  if (previous.type === 'gap') return { head: t('set.detail.entry'), text: t('set.detail.afterGap') }
  return {
    head: t('set.detail.from', { title: previous.title }),
    text: entry.transition ? transitionText(entry.transition) : t('set.unchecked'),
    warn: !!entry.transition?.warnings.length,
  }
})

function onKey(event: KeyboardEvent) {
  // With a modifier the key belongs to the browser: Cmd or Alt with an arrow goes back.
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  if (event.key === 'Escape') {
    // A notification goes first: it listens further out.
    if (toasts.current) return
    event.preventDefault()
    emit('close')
  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault()
    emit('step', event.key === 'ArrowLeft' ? -1 : 1)
  }
}
</script>

<template>
  <article
    ref="root"
    :data-detail="preview ? undefined : entry.id"
    :aria-label="t('set.detail.of', { title: entry.title })"
    :class="[card && entry.mustHave ? 'gap-3!' : 'gap-4!', '[@media(height<46rem)]:gap-2!', '[@media(width>=64rem)_and_(height<54rem)]:gap-2!']"
    @keydown="onKey"
  >
    <!-- On a low desktop window the position is only read and the buttons go next to the title. -->
    <div class="contents [@media(width>=64rem)_and_(height<52rem)]:flex [@media(width>=64rem)_and_(height<52rem)]:flex-row-reverse [@media(width>=64rem)_and_(height<52rem)]:items-start [@media(width>=64rem)_and_(height<52rem)]:gap-2">
      <div v-if="!card" class="flex items-center justify-between gap-2">
        <p class="min-w-0 text-12 font-strong leading-tight text-muted [@media(width>=64rem)_and_(height<52rem)]:sr-only">
          {{ t('set.detail.position', { phase: t(`phases.${phase}`), n: position, total }) }}
        </p>
        <div class="flex shrink-0 gap-2">
          <button
            type="button"
            data-action="more"
            class="btn btn-line w-11 px-0"
            :aria-label="t('set.edit.more', { title: entry.title })"
            :data-tip="t('tips.more')"
            aria-haspopup="dialog"
            :aria-disabled="editing"
            @click="emit('menu')"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round">
              <path d="M5 12h.01M12 12h.01M19 12h.01" />
            </svg>
          </button>
          <button
            type="button"
            data-action="close"
            class="btn btn-line w-11 px-0"
            :aria-label="t('set.detail.close')"
            :data-tip="t('set.detail.closeTip')"
            @click="emit('close')"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
      </div>

      <div class="flex items-start gap-2 [@media(width>=64rem)_and_(height<52rem)]:min-w-0 [@media(width>=64rem)_and_(height<52rem)]:flex-1">
        <div class="flex min-w-0 flex-1 flex-col gap-1 wrap-anywhere">
          <h2 ref="heading" tabindex="-1" class="text-20 font-strong leading-tight tracking-title lg:text-24 [@media(width>=64rem)_and_(height<52rem)]:text-20">{{ entry.title }}</h2>
          <p class="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>{{ entry.artists.join(', ') }}</span>
            <span v-if="entry.mustHave" class="rounded-full border border-line px-2 text-12 font-strong">{{ t('set.mustHave.badge') }}</span>
            <span v-if="entry.pinned && !entry.mustHave" class="rounded-full bg-solid px-2 text-12 font-strong text-on-solid">{{ t('set.edit.pinned') }}</span>
            <span v-if="entry.correction" class="rounded-full border border-line px-2 text-12 font-strong">{{ t('set.correct.mark') }}</span>
          </p>
        </div>
        <button
          v-if="card"
          type="button"
          data-action="more"
          class="btn btn-line w-11 px-0"
          :aria-label="t('set.edit.more', { title: entry.title })"
          :data-tip="t('tips.more')"
          aria-haspopup="dialog"
          :aria-disabled="editing"
          @click="emit('menu')"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round">
            <path d="M5 12h.01M12 12h.01M19 12h.01" />
          </svg>
        </button>
      </div>
    </div>

    <div data-votes role="group" :aria-label="t('set.vote.label')" class="flex flex-col gap-1.5">
      <div class="grid grid-cols-2 gap-2">
        <button
          v-for="vote in votes"
          :key="vote.value"
          type="button"
          :data-action="vote.value > 0 ? 'like' : 'dislike'"
          class="btn min-w-0 px-2"
          :class="entry.vote === vote.value ? 'btn-primary' : 'btn-line'"
          :aria-pressed="entry.vote === vote.value"
          :aria-disabled="editing"
          @click="emit('vote', entry.vote === vote.value ? null : vote.value)"
        >
          <VoteIcon :value="vote.value" :filled="entry.vote === vote.value" class="size-5 shrink-0" />
          {{ t(vote.label) }}
        </button>
      </div>
      <!-- On a low desktop window it is only read: the panel does not scroll. -->
      <p aria-live="polite" class="text-12 leading-tight text-muted [@media(width>=64rem)_and_(height<52rem)]:sr-only">{{ voteHelp }}</p>
    </div>

    <dl class="grid grid-cols-3">
      <div v-for="stat in stats" :key="stat.name" class="flex min-w-0 flex-col gap-0.5 border-hair not-first:border-l not-first:pl-3">
        <dt class="text-12 leading-tight text-muted">{{ stat.name }}</dt>
        <dd class="text-24 font-heavy leading-tight tracking-display tabular-nums [@media(width>=64rem)_and_(height<52rem)]:text-20">
          <template v-if="stat.value !== null">{{ stat.value }}</template>
          <template v-else><span aria-hidden="true">?</span><span class="sr-only">{{ t('set.detail.unknown') }}</span></template>
        </dd>
      </div>
    </dl>
    <button
      v-if="entry.bpm === null"
      type="button"
      data-action="write"
      class="btn btn-line self-start"
      aria-haspopup="dialog"
      :aria-label="t('set.correct.writeOf', { title: entry.title })"
      :aria-disabled="editing"
      @click="emit('write')"
    >
      {{ t('set.correct.write') }}
    </button>

    <p data-from class="flex items-start gap-2 rounded-row border border-hair px-2.5 py-1.5 text-13 leading-tight wrap-anywhere" :class="from.warn && 'border-l-3 border-l-ink'">
      <span v-if="from.warn" aria-hidden="true" class="grid size-5 shrink-0 place-items-center rounded-full bg-alert font-heavy text-on-alert">!</span>
      <span class="flex min-w-0 flex-col">
        <span class="text-muted">{{ from.head }}</span>
        <strong class="font-strong">{{ from.text }}</strong>
      </span>
    </p>

    <!-- On a low desktop window the link joins the row above, if it fits: the panel does not scroll. -->
    <div class="flex flex-wrap items-start justify-between gap-2 border-t border-hair pt-4 [@media(height<46rem)]:pt-2 [@media(width>=64rem)_and_(height<52rem)]:pt-2">
      <!-- Nothing to switch: what was asked for never changes when made again. -->
      <p v-if="entry.mustHave" data-kept class="flex min-h-11 items-center gap-1 text-13 font-strong">
        <svg aria-hidden="true" viewBox="0 0 24 24" class="size-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
        {{ t('set.detail.pinHelp') }}
      </p>
      <!-- The gap leaves room for the focus ring of the switch. -->
      <div v-else class="flex flex-col gap-1.5">
        <SwitchControl
          data-action="pin"
          :label="t('set.detail.pin')"
          :model-value="entry.pinned"
          :aria-describedby="helpId"
          :aria-disabled="editing"
          @update:model-value="emit('pin', $event)"
        />
        <p :id="helpId" class="text-12 leading-tight text-muted [@media(width>=64rem)_and_(height<52rem)]:sr-only">{{ t('set.detail.pinHelp') }}</p>
      </div>
      <button
        type="button"
        data-action="alternatives"
        class="btn btn-line"
        aria-haspopup="dialog"
        :aria-disabled="editing"
        @click="emit('alternatives')"
      >
        {{ t('set.detail.alternatives') }}
      </button>
      <div class="flex basis-full items-center gap-3 [@media(width>=64rem)_and_(34rem<=height<52rem)]:basis-auto">
        <a :href="entry.url" rel="noreferrer" class="btn btn-line flex-1" :aria-label="t('set.openOf', { title: entry.title })">
          {{ t('set.open') }}
        </a>
        <SpotifyLogo />
      </div>
    </div>
  </article>
</template>

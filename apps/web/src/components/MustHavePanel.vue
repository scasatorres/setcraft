<script setup lang="ts">
import { MAX_MUST_HAVES, type TrackRef } from '@setcraft/shared'
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { TrackAddition } from '../additions'
import { vEnter } from '../enter'
import { useTracksStore } from '../stores/tracks'
import AcceptTerms from './AcceptTerms.vue'
import AppNotice from './AppNotice.vue'
import SpotifyLogo from './SpotifyLogo.vue'
import { useSpotifySearch } from './useSpotifySearch'

/**
 * The tracks that are in the set whatever happens. `over` is set when they pass the asked duration.
 * `inSet`: of a saved set, in a dialog with its own title; there they are only added.
 */
const props = defineProps<{
  chosen: TrackRef[]
  addition: TrackAddition
  over: { minutes: number; duration: number } | null
  inSet?: boolean
}>()
// The parent does the adding and keeps the list.
const emit = defineEmits<{ add: [track: TrackRef]; dismiss: []; remove: [id: string] }>()

const { t } = useI18n()
const store = useTracksStore()
const { field, query, state, results, loginFailed, search, escape, raise, searchAgain, signInAgain } = useSpotifySearch(
  store.search,
  () => emit('dismiss'),
)

const announcement = ref('')
const root = useTemplateRef<HTMLDivElement>('root')
const titleId = useId()

defineExpose({ focus: () => field.value?.focus() })

const ids = computed(() => new Set(props.chosen.map((track) => track.id)))
const full = computed(() => props.chosen.length >= MAX_MUST_HAVES)
const status = computed(() => {
  if (state.value === 'searching') return t('artists.searching')
  if (state.value !== 'done') return ''
  return results.value.length ? t('artists.results', results.value.length) : t('mustHaves.none')
})
const permission = computed(() => state.value === 'permission' || props.addition.failure?.reason === 'permission')

function add(track: TrackRef) {
  if (props.addition.adding || full.value || ids.value.has(track.id)) return
  emit('add', track)
}

watch(
  () => props.addition.added,
  (title) => (announcement.value = title ? t('mustHaves.added', { title }) : ''),
)

async function remove(track: TrackRef, index: number) {
  emit('remove', track.id)
  announcement.value = t('mustHaves.removed', { title: track.title })
  await nextTick()
  // The pressed button is gone: on to the next one, or the previous.
  const buttons = root.value?.querySelectorAll<HTMLButtonElement>('[data-remove]')
  const next = buttons?.[Math.min(index, buttons.length - 1)]
  if (next) next.focus()
  else field.value?.focus()
}

const label = (track: TrackRef) =>
  t(ids.value.has(track.id) ? 'mustHaves.alreadyOf' : props.addition.adding === track.id ? 'mustHaves.checkingOf' : 'mustHaves.addOf', {
    title: track.title,
  })
const link = 'inline-flex min-h-11 items-center text-13 text-muted underline underline-offset-3'
</script>

<template>
  <div ref="root" role="group" :aria-labelledby="titleId" class="flex min-w-0 flex-col gap-2">
    <!-- Below 64rem the sheet already shows the title. -->
    <h2 :id="titleId" class="text-17 font-strong tracking-title max-lg:sr-only" :class="inSet && 'sr-only'">{{ t('mustHaves.title') }}</h2>
    <p class="text-13 text-muted">{{ t(inSet ? 'mustHaves.hintInSet' : 'mustHaves.hint') }}</p>

    <!-- Enter searches: it must not send the form around it. -->
    <div class="flex scroll-mt-2 items-center gap-2 rounded-full border border-line bg-surface px-3 has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-ink has-focus-visible:outline-solid">
      <svg aria-hidden="true" viewBox="0 0 24 24" class="size-5 shrink-0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-4-4" />
      </svg>
      <input
        id="track-search"
        ref="field"
        v-model="query"
        type="search"
        maxlength="100"
        autocomplete="off"
        class="min-h-11 w-full min-w-0 bg-transparent focus-visible:outline-hidden!"
        :placeholder="t('mustHaves.placeholder')"
        :aria-label="t('mustHaves.search')"
        @focus="raise"
        @keydown.enter.prevent="search"
        @keydown.esc="escape"
      />
      <span v-if="state === 'searching'" aria-hidden="true" class="size-5 shrink-0 rounded-full border-2 border-line border-t-ink motion-safe:animate-spin" />
    </div>

    <AppNotice
      v-if="state === 'failed' || state === 'limit'"
      :kind="state === 'limit' ? 'warning' : 'error'"
      :title="t(state === 'limit' ? 'artists.failures.limit.title' : 'mustHaves.searchFailed.title')"
      :text="t(state === 'limit' ? 'artists.failures.limit.text' : 'mustHaves.searchFailed.text')"
    >
      <div><button type="button" class="btn" @click="searchAgain">{{ t('artists.again') }}</button></div>
    </AppNotice>
    <AppNotice v-if="permission" kind="warning" :title="t('artists.failures.permission.title')" :text="t('mustHaves.permission')">
      <div><button type="button" class="btn" @click="signInAgain">{{ t('access.enter') }}</button></div>
      <AcceptTerms new-tab />
      <p v-if="loginFailed" class="text-13 text-danger">{{ t('access.states.no-disponible.text') }}</p>
    </AppNotice>
    <AppNotice
      v-if="addition.failure && addition.failure.reason !== 'permission'"
      :kind="addition.failure.reason === 'limit' ? 'warning' : 'error'"
      :title="t(`mustHaves.addFailures.${addition.failure.reason}.title`, { title: addition.failure.title })"
      :text="t(`mustHaves.addFailures.${addition.failure.reason}.text`)"
    />

    <!-- Always there, to announce what comes. -->
    <div data-results :class="status ? 'flex flex-col gap-1' : 'sr-only'">
      <p aria-live="polite" class="px-1 text-13">{{ status }}</p>
      <!-- On a phone they scroll by themselves, so that what follows stays in sight. -->
      <ul v-if="state === 'done' && results.length" class="flex flex-col divide-y divide-hair max-lg:max-h-[min(13.75rem,34dvh)] max-lg:overflow-y-auto">
        <li v-for="(track, index) in results" :key="track.id" v-enter="index * 40" class="flex min-h-13 items-center justify-between gap-2 px-1">
          <div class="min-w-0 wrap-anywhere">
            <div class="font-strong">{{ track.title }}</div>
            <div class="text-13 text-muted">{{ track.artists.join(', ') }}</div>
            <a :href="`https://open.spotify.com/track/${track.id}`" rel="noreferrer" :class="link" :aria-label="t('set.openOf', { title: track.title })">
              {{ t('set.open') }}
            </a>
          </div>
          <button
            type="button"
            data-add
            class="btn shrink-0"
            :class="ids.has(track.id) ? 'btn-line' : 'btn-primary'"
            :aria-label="label(track)"
            :aria-disabled="ids.has(track.id) || full || addition.adding !== null"
            @click="add(track)"
          >
            {{ t(ids.has(track.id) ? 'mustHaves.already' : addition.adding === track.id ? 'mustHaves.checking' : 'mustHaves.add') }}
          </button>
        </li>
      </ul>
    </div>

    <p v-if="full" class="text-13">{{ t('mustHaves.full', { max: MAX_MUST_HAVES }) }}</p>
    <template v-if="chosen.length && !inSet">
      <h3 data-chosen class="text-13 font-strong tabular-nums">{{ t('mustHaves.chosen', chosen.length) }}</h3>
      <ul class="flex flex-col divide-y divide-hair">
        <li v-for="(track, index) in chosen" :key="track.id" class="flex min-h-13 items-center justify-between gap-2">
          <div class="min-w-0 py-1 leading-tight wrap-anywhere">
            <div class="font-strong">{{ track.title }}</div>
            <div class="text-13 text-muted">{{ track.artists.join(', ') }}</div>
          </div>
          <button
            type="button"
            data-remove
            class="btn w-11 shrink-0 bg-transparent px-0"
            :aria-label="t('mustHaves.removeOf', { title: track.title })"
            :data-tip="t('tips.remove')"
            @click="remove(track, index)"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </li>
      </ul>
    </template>
    <p class="sr-only" aria-live="polite">{{ announcement }}</p>

    <AppNotice
      v-if="over"
      kind="warning"
      :title="t('mustHaves.over.title')"
      :text="t('mustHaves.over.text', { n: chosen.length, ...over }, chosen.length)"
    />
    <div class="mt-auto flex flex-wrap items-center gap-3 pt-1">
      <SpotifyLogo />
      <p class="text-12 text-muted">{{ t('mustHaves.attribution') }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ARTIST_LIMITS, type Artist } from '@setcraft/shared'
import { computed, nextTick, onUnmounted, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import type { Addition } from '../additions'
import { vEnter } from '../enter'
import { useArtistsStore, type SearchFailure } from '../stores/artists'
import { useSessionStore } from '../stores/session'
import AppNotice from './AppNotice.vue'
import SkeletonBlock from './SkeletonBlock.vue'

/** The reference artists of a profile. `artists` is null until they are read. */
const props = defineProps<{ artists: Artist[] | null; initial: Artist[]; failed: boolean; addition: Addition }>()
// The parent does the adding: this panel is gone if the profile changes meanwhile.
const emit = defineEmits<{ add: [artist: Artist]; dismiss: []; remove: [id: string]; restore: []; reload: [] }>()

const { t } = useI18n()
const router = useRouter()
const store = useArtistsStore()
const session = useSessionStore()

/** Time without typing before searching. */
const PAUSE = 400

const query = ref('')
const state = ref<'idle' | 'searching' | 'done' | Exclude<SearchFailure, 'expired'>>('idle')
const results = ref<Artist[]>([])
const loginFailed = ref(false)
const announcement = ref('')
const root = useTemplateRef<HTMLDivElement>('root')
const field = useTemplateRef<HTMLInputElement>('field')
const titleId = useId()

defineExpose({ focus: () => field.value?.focus() })

const chosen = computed(() => new Set(props.artists?.map((artist) => artist.id)))
const unchanged = computed(
  () => chosen.value.size === props.initial.length && props.initial.every((artist) => chosen.value.has(artist.id)),
)
const count = computed(() => props.artists?.length ?? 0)
const status = computed(() => {
  if (state.value === 'searching') return t('artists.searching')
  if (state.value !== 'done') return ''
  return results.value.length ? t('artists.results', results.value.length) : t('artists.none')
})

/** Only the answer to the last search counts. */
let asked = 0
let timer: ReturnType<typeof setTimeout> | undefined
onUnmounted(() => clearTimeout(timer))

async function search() {
  clearTimeout(timer)
  const text = query.value.trim()
  const turn = ++asked
  emit('dismiss')
  if (!text) {
    state.value = 'idle'
    return
  }
  state.value = 'searching'
  const found = await store.search(text)
  if (turn !== asked) return
  if (found === 'expired') return router.push('/entrar')
  if (typeof found === 'string') {
    state.value = found
    return
  }
  results.value = found
  state.value = 'done'
}

watch(query, () => {
  clearTimeout(timer)
  timer = setTimeout(search, PAUSE)
})

/** Below 64rem the results float over the chips, and the panel is in a sheet. */
const narrow = () => !matchMedia('(min-width: 64rem)').matches

/** Takes the results away, leaving the field empty. */
function clear() {
  query.value = ''
  return search()
}

/** With something to clear, Escape is for that and not for the sheet around it. */
function escape(event: KeyboardEvent) {
  if (!query.value) return
  event.preventDefault()
  clear()
}

/**
 * What the floating results cover is not to be focused under them. Only for the chips: taking the
 * results away while something else is being tapped would move it from under the finger.
 */
function leave(event: FocusEvent) {
  const to = event.relatedTarget as Element | null
  if (!to?.closest('[data-chips]') || !narrow()) return
  if (state.value === 'searching' || state.value === 'done') clear()
}

/** With the keyboard of the phone up, the field goes to the top of its sheet. */
function raise() {
  // The pill around it, so that its focus ring stays in sight; its margin is the gap above, so that
  // nothing of the line before it peeks out.
  if (narrow()) field.value?.parentElement?.scrollIntoView?.({ block: 'start' })
}

function searchAgain() {
  // The button goes away with the notice.
  field.value?.focus()
  return search()
}

async function signInAgain() {
  loginFailed.value = (await session.login()) !== null
}

/** The one last asked for: its chip is the new one. */
let asking: string | undefined

function add(artist: Artist) {
  if (props.addition.adding || chosen.value.has(artist.id)) return
  asking = artist.id
  emit('add', artist)
}

watch(
  () => props.addition.added,
  (name) => (announcement.value = name ? t('artists.added', { name }) : ''),
)

async function remove(artist: Artist, index: number) {
  emit('remove', artist.id)
  announcement.value = t('artists.removed', { name: artist.name })
  await nextTick()
  // The pressed button is gone: on to the next one, or the previous.
  const buttons = root.value?.querySelectorAll<HTMLButtonElement>('[data-remove]')
  const next = buttons?.[Math.min(index, buttons.length - 1)]
  if (next) next.focus()
  else field.value?.focus()
}

function reload() {
  root.value?.focus()
  emit('reload')
}

const row = 'flex min-h-13 items-center justify-between gap-2'
const link = 'inline-flex min-h-11 items-center text-13 text-muted underline underline-offset-3'
</script>

<template>
  <div ref="root" role="group" tabindex="-1" :aria-labelledby="titleId" class="flex min-w-0 flex-col gap-2">
    <!-- Below 64rem the sheet already shows the title. -->
    <div class="flex flex-wrap items-baseline justify-between gap-x-2">
      <h2 :id="titleId" class="text-17 font-strong tracking-title max-lg:sr-only">{{ t('artists.title') }}</h2>
      <p v-if="artists && !failed" data-chosen class="text-13 text-muted tabular-nums">
        {{ t('artists.chosen', { n: count, ...ARTIST_LIMITS }, count) }}
      </p>
    </div>

    <AppNotice v-if="failed" kind="error" :title="t('artists.loadFailed.title')" :text="t('artists.loadFailed.text')">
      <div><button type="button" class="btn" @click="reload">{{ t('artists.loadFailed.reload') }}</button></div>
    </AppNotice>
    <div v-else-if="!artists" role="status" class="flex flex-col gap-2">
      <span class="sr-only">{{ t('artists.loading') }}</span>
      <SkeletonBlock v-for="n in 3" :key="n" class="h-11" />
    </div>

    <template v-else>
      <div class="flex flex-col gap-2" @focusout="leave">
        <!-- Enter searches: it must not send the form around it. -->
        <div class="flex scroll-mt-2 items-center gap-2 rounded-full border border-line bg-surface px-3 has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-ink has-focus-visible:outline-solid">
          <svg aria-hidden="true" viewBox="0 0 24 24" class="size-5 shrink-0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-4-4" />
          </svg>
          <input
            id="artist-search"
            ref="field"
            v-model="query"
            type="search"
            maxlength="100"
            autocomplete="off"
            class="min-h-11 w-full min-w-0 bg-transparent focus-visible:outline-hidden!"
            :placeholder="t('artists.search')"
            :aria-label="`${t('artists.search')} ${t('artists.searchWhat')}`"
            @focus="raise"
            @keydown.enter.prevent="search"
            @keydown.esc="escape"
          />
          <span v-if="state === 'searching'" aria-hidden="true" class="size-5 shrink-0 rounded-full border-2 border-line border-t-ink motion-safe:animate-spin" />
        </div>

        <AppNotice
          v-if="state === 'failed' || state === 'limit'"
          :kind="state === 'limit' ? 'warning' : 'error'"
          :title="t(`artists.failures.${state}.title`)"
          :text="t(`artists.failures.${state}.text`)"
        >
          <div><button type="button" class="btn" @click="searchAgain">{{ t('artists.again') }}</button></div>
        </AppNotice>
        <AppNotice
          v-else-if="state === 'permission'"
          kind="warning"
          :title="t('artists.failures.permission.title')"
          :text="t('artists.failures.permission.text')"
        >
          <div><button type="button" class="btn" @click="signInAgain">{{ t('access.enter') }}</button></div>
          <p v-if="loginFailed" class="text-13 text-danger">{{ t('access.states.no-disponible.text') }}</p>
        </AppNotice>

        <AppNotice
          v-if="addition.failure"
          :kind="addition.failure.reason === 'limit' ? 'warning' : 'error'"
          :title="t(`artists.addFailures.${addition.failure.reason}.title`, { name: addition.failure.name })"
          :text="t(`artists.addFailures.${addition.failure.reason}.text`)"
        />

        <!--
          Below 64rem the results and the chips share one cell: the results float over them, and the
          sheet only grows when they are taller than the chips. On a desktop they take their own room.
        -->
        <div class="grid grid-cols-[minmax(0,1fr)] lg:flex lg:flex-col lg:gap-2">
          <!-- Always there, to announce what comes; without the role, which says something is under way. -->
          <div
            data-results
            :class="
              status
                ? 'z-1 col-start-1 row-start-1 flex flex-col gap-1 self-start rounded-card border border-line bg-surface p-2 shadow-float lg:rounded-none lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none'
                : 'sr-only'
            "
          >
            <p aria-live="polite" class="px-1 text-13">{{ status }}</p>
            <ul v-if="state === 'done' && results.length" class="flex flex-col divide-y divide-hair max-lg:max-h-[min(13.75rem,34dvh)] max-lg:overflow-y-auto">
              <li v-for="(artist, index) in results" :key="artist.id" v-enter="index * 40" :class="row" class="px-1">
                <div class="min-w-0">
                  <div class="font-strong wrap-anywhere">{{ artist.name }}</div>
                  <a
                    :href="`https://open.spotify.com/artist/${artist.id}`"
                    rel="noreferrer"
                    :class="link"
                    :aria-label="t('set.openOf', { title: artist.name })"
                  >
                    {{ t('set.open') }}
                  </a>
                </div>
                <button
                  type="button"
                  class="btn shrink-0"
                  :class="chosen.has(artist.id) ? 'btn-line' : 'btn-primary'"
                  :aria-label="t(chosen.has(artist.id) ? 'artists.alreadyOf' : addition.adding === artist.id ? 'artists.checkingOf' : 'artists.addOf', { name: artist.name })"
                  :aria-disabled="chosen.has(artist.id) || addition.adding !== null"
                  @click="add(artist)"
                >
                  {{ t(chosen.has(artist.id) ? 'artists.already' : addition.adding === artist.id ? 'artists.checking' : 'artists.add') }}
                </button>
              </li>
            </ul>
          </div>

          <ul data-chips class="col-start-1 row-start-1 flex flex-wrap content-start gap-1.5">
            <li v-for="(artist, index) in artists" :key="artist.id" v-enter="artist.id === asking && 0" class="flex max-w-full items-center gap-1 self-start rounded-full bg-soft pl-3">
              <span class="min-w-0 py-1 leading-tight font-strong wrap-anywhere">{{ artist.name }}</span>
              <button
                type="button"
                data-remove
                class="btn w-11 shrink-0 bg-transparent px-0"
                :aria-label="t('artists.removeOf', { name: artist.name })"
                :data-tip="t('tips.remove')"
                @click="remove(artist, index)"
              >
                <svg aria-hidden="true" viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </li>
          </ul>
        </div>
      </div>
      <p class="sr-only" aria-live="polite">{{ announcement }}</p>

      <div id="artists-error" class="empty:hidden">
        <AppNotice
          v-if="count < ARTIST_LIMITS.min || count > ARTIST_LIMITS.max"
          kind="warning"
          :title="t(count < ARTIST_LIMITS.min ? 'artists.tooFew.title' : 'artists.tooMany.title')"
          :text="t(count < ARTIST_LIMITS.min ? 'artists.tooFew.text' : 'artists.tooMany.text', ARTIST_LIMITS)"
        />
      </div>
      <div class="mt-auto flex flex-wrap items-center justify-between gap-2">
        <p class="text-12 text-muted">{{ t('artists.attribution') }}</p>
        <button type="button" class="btn btn-line" :aria-disabled="unchanged" @click="unchanged || emit('restore')">
          {{ t('artists.restore') }}
        </button>
      </div>
    </template>
  </div>
</template>

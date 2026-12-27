<script setup lang="ts">
import {
  ARTIST_LIMITS,
  PROFILES,
  profileIdSchema,
  SET_LIMITS,
  setSettingsSchema,
  split,
  trackCount,
  type Artist,
  type PhaseKey,
  type ProfileId,
  type ReferenceArtists,
} from '@setcraft/shared'
import { computed, nextTick, onUnmounted, reactive, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { noAddition } from '../additions'
import ArtistPanel from '../components/ArtistPanel.vue'
import PhaseSettings from '../components/PhaseSettings.vue'
import PopularitySlider from '../components/PopularitySlider.vue'
import { useArtistsStore } from '../stores/artists'
import { useSetsStore, type CreateFailure } from '../stores/sets'
import { useToastsStore } from '../stores/toasts'
import {
  phaseForms,
  phaseSettings,
  readTrackMinutes,
  readWhole,
  removePhase,
  restorePhase,
  tuningFrom,
} from '../tuning'

const { t, locale } = useI18n()
const route = useRoute()
const router = useRouter()
const store = useSetsStore()
const artistsStore = useArtistsStore()
const toasts = useToastsStore()

// A set may hand over its settings in the address: only the valid ones are taken.
const asked = profileIdSchema.safeParse(route.query.profile)
const profile = ref<ProfileId>(asked.success ? asked.data : 'house')
const duration = ref(String(readWhole(route.query.duration, 'min', SET_LIMITS.duration) ?? 60))
/** Each profile keeps its own. */
const bpms = reactive({ house: String(PROFILES.house.bpm), techno: String(PROFILES.techno.bpm) })
const askedBpm = readWhole(route.query.bpm, 'bpm', SET_LIMITS.bpm)
if (askedBpm) bpms[profile.value] = String(askedBpm)
/** Those of another set, when its page hands them over. */
function handedOver() {
  try {
    return setSettingsSchema.parse(JSON.parse(String(route.query.settings)))
  } catch {
    return {}
  }
}
const given = handedOver()
const popularity = ref(given.popularity ?? SET_LIMITS.popularity.default)
const perTrack = ref(String(given.trackMinutes ?? SET_LIMITS.trackMinutes.default))
const allowRepeated = ref(given.allowRepeated ?? false)
/** Each profile has its own phases. */
const writeRange = (range: { from: number; to: number }) => t('create.range', range)
const fresh = (id: ProfileId) => tuningFrom(id, undefined, writeRange)
const tunings = reactive({ house: fresh('house'), techno: fresh('techno') })
tunings[profile.value] = tuningFrom(profile.value, given.phases, writeRange)
const busy = ref(false)
const failure = ref<Exclude<CreateFailure, 'expired'> | null>(null)
const durationField = useTemplateRef<HTMLInputElement>('durationField')
const bpmField = useTemplateRef<HTMLInputElement>('bpmField')
const unconfirmed = useTemplateRef<HTMLDivElement>('unconfirmed')
const perTrackField = useTemplateRef<HTMLInputElement>('perTrackField')
const panel = useTemplateRef('panel')
const phasePanel = useTemplateRef('phasePanel')

/** Each profile keeps its own list, with the changes not yet used. */
const lists = reactive<Record<ProfileId, ReferenceArtists | null>>({ house: null, techno: null })
const listFailed = reactive({ house: false, techno: false })
const artists = computed(() => lists[profile.value]?.artists ?? null)
/** Unread, the server uses the list it has, so there is nothing to check. */
const badArtists = computed(
  () => !!artists.value && (artists.value.length < ARTIST_LIMITS.min || artists.value.length > ARTIST_LIMITS.max),
)

async function loadArtists(of: ProfileId) {
  listFailed[of] = false
  const found = await artistsStore.reference(of)
  if (found === 'expired') return router.push('/entrar')
  if (found === 'failed') listFailed[of] = true
  else lists[of] = found
}
watch(profile, (of) => lists[of] || loadArtists(of), { immediate: true })

/** By profile: the answer goes to the one that asked, whichever is on screen by then. */
const additions = reactive({ house: noAddition(), techno: noAddition() })

async function addArtist(artist: Artist) {
  const of = profile.value
  additions[of] = { ...noAddition(), adding: artist.id }
  const result = await artistsStore.add(artist.id)
  additions[of] = noAddition()
  if (result === 'expired') return left || router.push('/entrar')
  if (typeof result === 'string') {
    additions[of].failure = { reason: result, name: artist.name }
    return
  }
  const list = lists[of]
  if (list && !list.artists.some((a) => a.id === result.id)) list.artists = [...list.artists, result]
  additions[of].added = result.name
}

function change(to: (list: Artist[]) => Artist[]) {
  const list = lists[profile.value]
  if (list) list.artists = to(list.artists)
}

const minutes = computed(() => readWhole(duration.value, 'min', SET_LIMITS.duration))
const bpm = computed(() => readWhole(bpms[profile.value], 'bpm', SET_LIMITS.bpm))
const trackMinutes = computed(() => readTrackMinutes(perTrack.value))
const tuning = computed(() => tunings[profile.value])
const phases = computed(() => {
  const forms = phaseForms(profile.value, bpm.value ?? PROFILES[profile.value].bpm, popularity.value, tuning.value)
  const sizes = split(minutes.value ?? 60, forms.map((phase) => phase.weight))
  return forms.map((phase, i) => ({ ...phase, minutes: sizes[i]! }))
})
const count = computed(() => trackCount(minutes.value ?? 60, trackMinutes.value ?? undefined))
/** Each phase takes at least one track. */
const tooLong = computed(
  () => trackMinutes.value !== null && minutes.value !== null && count.value < phases.value.length,
)
const badPerTrack = computed(() => trackMinutes.value === null || tooLong.value)
/** What the shares add up to, when all can be read and it is not the whole set. */
const total = computed(() => {
  if (!tuning.value.shares || phases.value.some((phase) => phase.shareValue === null)) return null
  const sum = phases.value.reduce((a, phase) => a + phase.shareValue!, 0)
  return sum === 100 ? null : sum
})
const badPhases = computed(
  () => total.value !== null || phases.value.some((phase) => phase.shareValue === null || !phase.bpm),
)
/** An artist still being checked would be left out of the set. */
const blocked = computed(
  () =>
    busy.value ||
    failure.value === 'limit' ||
    !minutes.value ||
    !bpm.value ||
    badPerTrack.value ||
    badPhases.value ||
    badArtists.value ||
    !!additions[profile.value].adding,
)

/** Only what differs from the profile: the server knows the rest. */
function settings() {
  const tunedPhases = phaseSettings(profile.value, tuning.value)
  return {
    ...(popularity.value !== SET_LIMITS.popularity.default && { popularity: popularity.value }),
    ...(trackMinutes.value !== SET_LIMITS.trackMinutes.default && { trackMinutes: trackMinutes.value! }),
    ...(tunedPhases && { phases: tunedPhases }),
    ...(allowRepeated.value && { allowRepeated: true }),
  }
}

const setShare = (key: PhaseKey, text: string) => {
  // From the first one written, every share is kept, to add them up.
  tuning.value.shares ??= Object.fromEntries(phases.value.map((phase) => [phase.key, phase.share]))
  tuning.value.shares[key] = text
}

function step(by: number) {
  const { min, max } = SET_LIMITS.bpm
  const from = bpm.value ?? PROFILES[profile.value].bpm
  bpms[profile.value] = String(Math.min(max, Math.max(min, from + by)))
}

// Whoever leaves while it is being made is not dragged back.
let left = false
/** The notification of why it could not be created. */
let said: number | undefined
onUnmounted(() => {
  left = true
  toasts.dismiss(said)
})

/** Not knowing whether it was created stays in the page; the rest is told and passes. */
function sayFailure() {
  const reason = failure.value
  if (!reason || reason === 'unconfirmed') return
  said = toasts.notify({
    kind: reason === 'limit' ? 'warning' : 'error',
    title: t(`create.failures.${reason}.title`),
    text: t(`create.failures.${reason}.text`),
  })
}

async function create() {
  if (minutes.value === null) return durationField.value?.focus()
  if (badPerTrack.value) return perTrackField.value?.focus()
  if (bpm.value === null) return bpmField.value?.focus()
  if (badPhases.value) return phasePanel.value?.focusInvalid()
  if (badArtists.value) return panel.value?.focus()
  // The limit is said again to whoever presses again.
  if (failure.value === 'limit') return sayFailure()
  if (blocked.value) return
  busy.value = true
  failure.value = null
  toasts.dismiss(said)
  const day = new Intl.DateTimeFormat(locale.value, { day: 'numeric', month: 'short' }).format(new Date())
  const result = await store.create({
    profile: profile.value,
    duration: minutes.value,
    bpm: bpm.value,
    ...settings(),
    name: `${t(`profiles.short.${profile.value}`)}, ${day}`,
    ...(artists.value && { artistIds: artists.value.map((artist) => artist.id) }),
  })
  busy.value = false
  if (left) return
  if (result === 'expired') return router.push('/entrar')
  if (typeof result !== 'string') return router.push(`/sesiones/${result.id}`)
  failure.value = result
  sayFailure()
  await nextTick()
  unconfirmed.value?.focus()
}

const field = 'min-h-11 w-full rounded-lg border border-line bg-booth px-3 aria-invalid:border-2 aria-invalid:border-down'
</script>

<template>
  <main class="flex flex-col gap-8">
    <h1 class="text-[1.75rem] leading-tight font-bold">{{ t('create.title') }}</h1>
    <form class="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] lg:gap-10" novalidate @submit.prevent="create">
      <div class="flex min-w-0 flex-col gap-8">
        <fieldset>
          <legend class="mb-3 text-xl font-semibold">{{ t('create.profile') }}</legend>
          <div class="grid grid-cols-2 gap-2">
            <label
              v-for="option in profileIdSchema.options"
              :key="option"
              class="flex min-h-14 cursor-pointer items-center gap-2.5 rounded-lg border border-line px-3 py-2 font-semibold has-checked:border-neon has-checked:bg-neon/10"
            >
              <input v-model="profile" type="radio" name="profile" class="size-5 shrink-0 accent-neon" :value="option" />
              {{ t(`profiles.name.${option}`) }}
            </label>
          </div>
        </fieldset>

        <div class="flex flex-col gap-4">
          <div class="grid grid-cols-2 items-start gap-2">
            <div class="flex min-w-0 flex-col gap-1">
              <label for="duration" class="text-[0.9375rem] font-semibold">{{ t('create.duration') }}</label>
              <input
                id="duration"
                ref="durationField"
                v-model="duration"
                inputmode="numeric"
                autocomplete="off"
                :class="field"
                :aria-invalid="minutes === null"
                :aria-describedby="minutes === null ? 'duration-error' : undefined"
              />
              <span v-if="minutes === null" id="duration-error" class="rounded-lg bg-surface px-2 text-sm font-medium text-down">
                {{ t('create.durationError', SET_LIMITS.duration) }}
              </span>
            </div>
            <div class="flex min-w-0 flex-col gap-1">
              <label for="per-track" class="text-[0.9375rem] font-semibold">{{ t('create.perTrack') }}</label>
              <input
                id="per-track"
                ref="perTrackField"
                v-model="perTrack"
                inputmode="decimal"
                autocomplete="off"
                :class="field"
                :aria-invalid="badPerTrack"
                :aria-describedby="badPerTrack ? 'per-track-error' : undefined"
              />
              <span v-if="badPerTrack" id="per-track-error" class="rounded-lg bg-surface px-2 text-sm font-medium text-down">
                {{ tooLong ? t('create.perTrackTooLong', phases.length) : t('create.perTrackError', SET_LIMITS.trackMinutes) }}
              </span>
            </div>
          </div>
          <p v-if="minutes !== null && !badPerTrack" class="text-sm">{{ t('create.about', count) }}</p>
          <div class="flex flex-col gap-1">
            <label for="bpm" class="text-[0.9375rem] font-semibold">{{ t('create.bpm') }}</label>
            <div class="flex gap-1">
              <button type="button" class="btn w-11 px-0" :aria-label="t('create.lower')" :data-tip="t('create.lower')" @click="step(-1)">
                <svg aria-hidden="true" viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                  <path d="M5 12h14" />
                </svg>
              </button>
              <input
                id="bpm"
                ref="bpmField"
                v-model="bpms[profile]"
                inputmode="numeric"
                autocomplete="off"
                class="min-w-0 text-center text-xl font-bold tabular-nums"
                :class="field"
                :aria-invalid="bpm === null"
                :aria-describedby="bpm === null ? 'bpm-error' : undefined"
              />
              <button type="button" class="btn w-11 px-0" :aria-label="t('create.raise')" :data-tip="t('create.raise')" @click="step(1)">
                <svg aria-hidden="true" viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                  <path d="M12 5v14M5 12h14" />
                </svg>
              </button>
            </div>
            <span v-if="bpm === null" id="bpm-error" class="rounded-lg bg-surface px-2 text-sm font-medium text-down">
              {{ t('create.bpmError', SET_LIMITS.bpm) }}
            </span>
          </div>
          <PopularitySlider id="popularity" v-model="popularity" :label="t('create.popularity')" />
          <p class="text-sm">{{ t('create.split') }}</p>
        </div>

        <PhaseSettings
          :key="profile"
          ref="phasePanel"
          :phases="phases"
          :removed="tuning.removed"
          :total="total"
          @share="setShare"
          @bpm="(key, text) => (tuning.bpm[key] = text)"
          @popularity="(key, value) => (tuning.popularity[key] = value)"
          @remove="(key) => removePhase(profile, tuning, key)"
          @restore="(key) => restorePhase(profile, tuning, key)"
        />
        <p v-if="profile === 'techno' && !tuning.removed.includes('peak')" class="-mt-5 text-sm">{{ t('create.breather') }}</p>

        <label class="flex min-h-11 cursor-pointer items-center gap-3">
          <input v-model="allowRepeated" type="checkbox" class="size-5 shrink-0 accent-neon" aria-describedby="repeated-hint" />
          <span class="flex flex-col">
            <span class="font-semibold">{{ t('create.allowRepeated') }}</span>
            <span id="repeated-hint" class="text-sm">{{ t('create.allowRepeatedHint') }}</span>
          </span>
        </label>
      </div>

      <!-- Not sticky: a long list would leave the button out of reach. -->
      <div class="flex min-w-0 flex-col gap-4">
        <ArtistPanel
          :key="profile"
          ref="panel"
          :artists="artists"
          :initial="lists[profile]?.initial ?? []"
          :failed="listFailed[profile]"
          :addition="additions[profile]"
          @add="addArtist"
          @dismiss="additions[profile].failure = null"
          @remove="(id) => change((list) => list.filter((a) => a.id !== id))"
          @restore="change(() => [...lists[profile]!.initial])"
          @reload="loadArtists(profile)"
        />
        <div
          v-if="failure === 'unconfirmed'"
          ref="unconfirmed"
          tabindex="-1"
          role="status"
          class="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 rounded-row border border-l-3 border-hair border-l-ink bg-surface px-3 py-2 text-13 leading-tight"
        >
          <span aria-hidden="true" class="grid size-5 shrink-0 place-items-center rounded-full bg-alert font-heavy text-on-alert">!</span>
          <p class="min-w-0 flex-1">
            <strong class="font-strong">{{ t('create.failures.unconfirmed.title') }}</strong>. {{ t('create.failures.unconfirmed.text') }}
          </p>
          <RouterLink to="/" class="btn btn-line">{{ t('set.toList') }}</RouterLink>
        </div>
        <div v-if="busy" role="status" class="flex flex-col gap-2">
          <strong>{{ t('create.creating') }}</strong>
          <progress class="h-2.5 w-full accent-neon" />
          <p class="text-sm">{{ t('create.wait') }}</p>
        </div>
        <button type="submit" class="btn btn-primary w-full" :aria-disabled="blocked" :aria-describedby="badArtists ? 'artists-error' : additions[profile].adding ? 'artists-checking' : undefined">{{ t('create.submit') }}</button>
        <p v-if="additions[profile].adding" id="artists-checking" class="text-sm" aria-live="polite">{{ t('create.checkingArtist') }}</p>
      </div>
    </form>
  </main>
</template>

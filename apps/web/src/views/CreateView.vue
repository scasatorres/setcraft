<script setup lang="ts">
import {
  ARTIST_LIMITS,
  PROFILES,
  profileIdSchema,
  SET_LIMITS,
  type Artist,
  type ProfileId,
  type ReferenceArtists,
} from '@setcraft/shared'
import { computed, nextTick, onUnmounted, reactive, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { noAddition } from '../additions'
import AppNotice from '../components/AppNotice.vue'
import ArtistPanel from '../components/ArtistPanel.vue'
import PhaseLegend from '../components/PhaseLegend.vue'
import PhaseStrip from '../components/PhaseStrip.vue'
import { phaseMinutes } from '../phases'
import { useArtistsStore } from '../stores/artists'
import { useSetsStore, type CreateFailure } from '../stores/sets'

const { t, locale } = useI18n()
const route = useRoute()
const router = useRouter()
const store = useSetsStore()
const artistsStore = useArtistsStore()

/** A whole number within limits, also pasted with its unit. Otherwise null. */
function read(text: unknown, unit: string, { min, max }: { min: number; max: number }) {
  const match = typeof text === 'string' ? new RegExp(`^\\s*(\\d+)\\s*(${unit})?\\s*$`, 'i').exec(text) : null
  const value = match ? Number(match[1]) : NaN
  return value >= min && value <= max ? value : null
}

// A set may hand over its settings in the address: only the valid ones are taken.
const asked = profileIdSchema.safeParse(route.query.profile)
const profile = ref<ProfileId>(asked.success ? asked.data : 'house')
const duration = ref(String(read(route.query.duration, 'min', SET_LIMITS.duration) ?? 60))
/** Each profile keeps its own. */
const bpms = reactive({ house: String(PROFILES.house.bpm), techno: String(PROFILES.techno.bpm) })
const askedBpm = read(route.query.bpm, 'bpm', SET_LIMITS.bpm)
if (askedBpm) bpms[profile.value] = String(askedBpm)
const busy = ref(false)
const failure = ref<Exclude<CreateFailure, 'expired'> | null>(null)
const durationField = useTemplateRef<HTMLInputElement>('durationField')
const bpmField = useTemplateRef<HTMLInputElement>('bpmField')
const notice = useTemplateRef<HTMLDivElement>('notice')
const panel = useTemplateRef('panel')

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

const minutes = computed(() => read(duration.value, 'min', SET_LIMITS.duration))
const bpm = computed(() => read(bpms[profile.value], 'bpm', SET_LIMITS.bpm))
const phases = computed(() => phaseMinutes(PROFILES[profile.value].phases, minutes.value ?? 60))
/** An artist still being checked would be left out of the set. */
const blocked = computed(
  () => busy.value || failure.value === 'limit' || !minutes.value || !bpm.value || badArtists.value || !!additions[profile.value].adding,
)

function step(by: number) {
  const { min, max } = SET_LIMITS.bpm
  const from = bpm.value ?? PROFILES[profile.value].bpm
  bpms[profile.value] = String(Math.min(max, Math.max(min, from + by)))
}

// Whoever leaves while it is being made is not dragged back.
let left = false
onUnmounted(() => (left = true))

async function create() {
  if (minutes.value === null) return durationField.value?.focus()
  if (bpm.value === null) return bpmField.value?.focus()
  if (badArtists.value) return panel.value?.focus()
  if (blocked.value) return
  busy.value = true
  failure.value = null
  const day = new Intl.DateTimeFormat(locale.value, { day: 'numeric', month: 'short' }).format(new Date())
  const result = await store.create({
    profile: profile.value,
    duration: minutes.value,
    bpm: bpm.value,
    name: `${t(`profiles.short.${profile.value}`)}, ${day}`,
    ...(artists.value && { artistIds: artists.value.map((artist) => artist.id) }),
  })
  busy.value = false
  if (left) return
  if (result === 'expired') return router.push('/entrar')
  if (typeof result !== 'string') return router.push(`/sesiones/${result.id}`)
  failure.value = result
  await nextTick()
  notice.value?.focus()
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
          <div class="flex flex-col gap-1">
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
            <span v-if="minutes === null" id="duration-error" class="text-sm font-medium text-down">
              {{ t('create.durationError', SET_LIMITS.duration) }}
            </span>
          </div>
          <p v-if="minutes !== null" class="text-sm text-muted">
            {{ t('create.about', Math.round(minutes / SET_LIMITS.trackMinutes)) }}
          </p>
          <div class="flex flex-col gap-1">
            <label for="bpm" class="text-[0.9375rem] font-semibold">{{ t('create.bpm') }}</label>
            <div class="flex gap-1">
              <button type="button" class="btn px-0" :aria-label="t('create.lower')" @click="step(-1)">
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
              <button type="button" class="btn px-0" :aria-label="t('create.raise')" @click="step(1)">
                <svg aria-hidden="true" viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                  <path d="M12 5v14M5 12h14" />
                </svg>
              </button>
            </div>
            <span v-if="bpm === null" id="bpm-error" class="text-sm font-medium text-down">
              {{ t('create.bpmError', SET_LIMITS.bpm) }}
            </span>
          </div>
          <p class="text-sm text-muted">{{ t('create.split') }}</p>
        </div>

        <section class="flex flex-col gap-3">
          <h2 class="text-xl font-semibold">{{ t('create.phases') }}</h2>
          <PhaseStrip :phases="phases" />
          <PhaseLegend :phases="phases" />
          <p v-if="profile === 'techno'" class="text-sm text-muted">{{ t('create.breather') }}</p>
        </section>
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
        <div v-if="failure" ref="notice" tabindex="-1">
          <AppNotice
            :kind="failure === 'limit' || failure === 'unconfirmed' ? 'warning' : 'error'"
            :title="t(`create.failures.${failure}.title`)"
            :text="t(`create.failures.${failure}.text`)"
          >
            <RouterLink v-if="failure === 'unconfirmed'" to="/" class="inline-flex min-h-11 items-center self-start text-neon underline underline-offset-3">
              {{ t('set.toList') }}
            </RouterLink>
          </AppNotice>
        </div>
        <div v-if="busy" role="status" class="flex flex-col gap-2">
          <strong>{{ t('create.creating') }}</strong>
          <progress class="h-2.5 w-full accent-neon" />
          <p class="text-sm text-muted">{{ t('create.wait') }}</p>
        </div>
        <button type="submit" class="btn btn-primary w-full" :aria-disabled="blocked" :aria-describedby="badArtists ? 'artists-error' : additions[profile].adding ? 'artists-checking' : undefined">{{ t('create.submit') }}</button>
        <p v-if="additions[profile].adding" id="artists-checking" class="text-sm text-muted" aria-live="polite">{{ t('create.checkingArtist') }}</p>
      </div>
    </form>
  </main>
</template>

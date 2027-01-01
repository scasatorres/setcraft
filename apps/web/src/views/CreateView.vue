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
  type TrackRef,
} from '@setcraft/shared'
import { computed, nextTick, onUnmounted, reactive, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { noAddition, noTrackAddition } from '../additions'
import ArtistPanel from '../components/ArtistPanel.vue'
import ControlSheet from '../components/ControlSheet.vue'
import MustHavePanel from '../components/MustHavePanel.vue'
import ProgressButton from '../components/ProgressButton.vue'
import PhaseSettings from '../components/PhaseSettings.vue'
import { fieldError } from '../components/fields'
import PhaseTape from '../components/PhaseTape.vue'
import PopularitySlider from '../components/PopularitySlider.vue'
import ProfileChoice from '../components/ProfileChoice.vue'
import SetSentence from '../components/SetSentence.vue'
import StepButton from '../components/StepButton.vue'
import SwitchControl from '../components/SwitchControl.vue'
import { useCenteredCard } from '../components/useCenteredCard'
import ValueDial from '../components/ValueDial.vue'
import { useArtistsStore } from '../stores/artists'
import { useSetsStore, type CreateFailure } from '../stores/sets'
import { useToastsStore } from '../stores/toasts'
import { useTracksStore } from '../stores/tracks'
import {
  phaseForms,
  phaseSettings,
  popularityWord,
  readTrackMinutes,
  readWhole,
  removePhase,
  restorePhase,
  tuningFrom,
} from '../tuning'
import { canMorph, morph } from '../viewTransition'

const { t, locale } = useI18n()
const route = useRoute()
const router = useRouter()
const store = useSetsStore()
const artistsStore = useArtistsStore()
const tracksStore = useTracksStore()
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
const durationDial = useTemplateRef('durationDial')
const bpmDial = useTemplateRef('bpmDial')
const unconfirmed = useTemplateRef<HTMLDivElement>('unconfirmed')
const perTrackField = useTemplateRef<HTMLInputElement>('perTrackField')
const panel = useTemplateRef('panel')
const form = useTemplateRef<HTMLFormElement>('form')

/** Below 64rem each control opens in a sheet. */
const wide = matchMedia('(min-width: 64rem)')
const phone = ref(!wide.matches)
const resized = () => (phone.value = !wide.matches)
wide.addEventListener('change', resized)

const sheet = useTemplateRef('sheet')
const sheetOpen = ref(false)
/** The control on show: beside the sentence on a desktop, in the sheet on a phone. */
const open = ref<'duration' | 'profile' | 'bpm' | 'artists' | 'mustHaves' | 'popularity' | PhaseKey>('duration')
useCenteredCard(form, open)
/** Opens a control, so that the focus can go into it. */
async function reveal(id: typeof open.value) {
  open.value = id
  await nextTick()
  if (!phone.value) return
  sheetOpen.value = true
  await sheet.value!.show(form.value!.querySelector<HTMLElement>(`[data-token="${id}"], [data-tape="${id}"]`))
}
/** The word or the part that shows as open: on a phone, only while its sheet is. */
const expanded = computed(() => (phone.value && !sheetOpen.value ? '' : open.value))
const sheetTitle = computed(() => {
  const titles = {
    duration: 'create.durationShort',
    profile: 'create.profile',
    bpm: 'create.bpm',
    artists: 'artists.title',
    mustHaves: 'mustHaves.title',
    popularity: 'create.popularity',
  }
  return t(open.value in titles ? titles[open.value as keyof typeof titles] : `phases.${open.value}`)
})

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

/** Those asked for, whatever the profile. */
const mustHaves = ref<TrackRef[]>([])
const trackAddition = ref(noTrackAddition())

async function addMustHave(track: TrackRef) {
  trackAddition.value = { ...noTrackAddition(), adding: track.id }
  const result = await tracksStore.add(track.id)
  trackAddition.value = noTrackAddition()
  if (result === 'expired') return left || router.push('/entrar')
  if (typeof result === 'string') {
    trackAddition.value.failure = { reason: result, title: track.title }
    return
  }
  if (!mustHaves.value.some((chosen) => chosen.id === result.id)) mustHaves.value = [...mustHaves.value, result]
  trackAddition.value.added = result.title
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
/** When those asked for are more than the duration takes, what they add up to. */
const over = computed(() => {
  const chosen = mustHaves.value.length
  if (minutes.value === null || trackMinutes.value === null || chosen <= count.value) return null
  return { minutes: Math.round(chosen * trackMinutes.value), duration: minutes.value }
})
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
/** An artist or a track still being checked would be left out of the set. */
const blocked = computed(
  () =>
    busy.value ||
    failure.value === 'limit' ||
    !minutes.value ||
    !bpm.value ||
    badPerTrack.value ||
    badPhases.value ||
    badArtists.value ||
    !!additions[profile.value].adding ||
    !!trackAddition.value.adding,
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

/**
 * On a desktop the cards of the phases come before their column in the page. With a phase open, Tab
 * goes along the column and into the card right after its part, and back the same way.
 */
function tabThroughPhase(event: KeyboardEvent) {
  const card = phaseForm(open.value as PhaseKey)
  if (!card || phone.value) return
  const all = (selector: string) => [...form.value!.querySelectorAll<HTMLElement>(selector)]
  const column = all('[data-token="popularity"], [data-tape], [data-restore], [data-notices] a, button[type="submit"]')
  const part = column.findIndex((element) => element.dataset.tape === open.value)
  const fields = [...card.querySelectorAll<HTMLElement>('button, input')]
  // Each pair is a step of Tab; Shift+Tab takes it the other way.
  const steps = [
    [column[0], column[1]],
    [column[part], fields[0]],
    [fields.at(-1), column[part + 1]],
  ]
  const [from, to] = event.shiftKey ? [1, 0] : [0, 1]
  const step = steps.find((step) => step[from] === event.target)
  if (!step) return
  event.preventDefault()
  step[to]!.focus()
}

const PRESETS = [45, 60, 90, 120, 180]
/** Minutes per song go half a minute at a time. */
function stepPerTrack(by: number) {
  const { min, max, default: usual } = SET_LIMITS.trackMinutes
  const next = Math.min(max, Math.max(min, (trackMinutes.value ?? usual) + by))
  perTrack.value = new Intl.NumberFormat(locale.value).format(next)
}

const popularityName = computed(() => t(`create.popularityWords.${popularityWord(popularity.value)}`))
const tokens = computed(() => {
  const written = (value: number | null, text: string) => value ?? (text.trim() || '—')
  const count = artists.value?.length
  return {
    duration: {
      text: t('minutes', { n: written(minutes.value, duration.value) }),
      invalid: minutes.value === null || badPerTrack.value,
    },
    profile: { text: t(`create.token.${profile.value}`), invalid: false },
    bpm: { text: t('create.token.bpm', { n: written(bpm.value, bpms[profile.value]) }), invalid: bpm.value === null },
    artists: {
      text: count === undefined ? t('create.token.ownArtists') : t('create.token.artists', count),
      invalid: badArtists.value || !!additions[profile.value].failure,
    },
    mustHaves: {
      text: mustHaves.value.length ? t('create.token.mustHaves', mustHaves.value.length) : t('create.token.noMustHaves'),
      invalid: !!trackAddition.value.failure,
    },
    popularity: {
      text: t('create.token.popularity', { word: popularityName.value }),
      word: popularityName.value,
      invalid: false,
    },
  }
})

/** What happened to a phase, to be announced. */
const news = ref('')
watch(profile, () => (news.value = ''))

async function remove(key: PhaseKey) {
  removePhase(profile.value, tuning.value, key)
  // The button goes away with the phase: the one that undoes it takes its place.
  sheet.value?.close(false)
  open.value = 'duration'
  news.value = t('create.removed', { phase: t(`phases.${key}`) })
  await nextTick()
  form.value?.querySelector<HTMLElement>(`[data-restore="${key}"]`)?.focus()
}

async function restore(key: PhaseKey) {
  restorePhase(profile.value, tuning.value, key)
  news.value = t('create.restored', { phase: t(`phases.${key}`) })
  open.value = key
  await nextTick()
  form.value?.querySelector<HTMLElement>(`[data-tape="${key}"]`)?.focus()
}

const phaseForm = (key: PhaseKey) => form.value?.querySelector<HTMLElement>(`[data-phase="${key}"]`)

// Whoever leaves while it is being made is not dragged back.
let left = false
/** The notification of why it could not be created. */
let said: number | undefined
onUnmounted(() => {
  wide.removeEventListener('change', resized)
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
  if (minutes.value === null) return reveal('duration').then(() => durationDial.value?.focus())
  if (badPerTrack.value) return reveal('duration').then(() => perTrackField.value?.focus())
  if (bpm.value === null) return reveal('bpm').then(() => bpmDial.value?.focus())
  if (badPhases.value) {
    const wrong = phases.value.find((phase) => phase.shareValue === null || !phase.bpm || total.value !== null)!.key
    await reveal(wrong)
    return phaseForm(wrong)!.querySelector<HTMLElement>('input[aria-invalid="true"]')?.focus()
  }
  if (badArtists.value) {
    await reveal('artists')
    panel.value?.focus()
    // The sheet covers the button: it is told why it opened.
    if (phone.value && artists.value!.length < ARTIST_LIMITS.min) {
      said = toasts.notify({ kind: 'warning', text: t('create.chooseArtists', ARTIST_LIMITS) })
    }
    return
  }
  // The limit is said again to whoever presses again.
  if (failure.value === 'limit') return sayFailure()
  if (blocked.value) return
  // A sheet would hide the progress, and Enter in one of its fields sends from it.
  sheet.value?.close(false)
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
    ...(mustHaves.value.length && { mustHaveIds: mustHaves.value.map((track) => track.id) }),
  })
  if (typeof result !== 'string') return openSet(result.id)
  busy.value = false
  if (left) return
  if (result === 'expired') return router.push('/entrar')
  failure.value = result
  // One opened while waiting would leave the notice behind a modal.
  sheet.value?.close(false)
  sayFailure()
  await nextTick()
  unconfirmed.value?.focus()
}

/** With a view transition the set is read first, with the button still busy: there is something to travel to. */
async function openSet(id: string) {
  const go = () => router.push(`/sesiones/${id}`)
  if (left) return
  if (!canMorph()) return go()
  const set = await store.get(id)
  if (left) return
  // What could not be read is for the page of the set to tell.
  if (typeof set === 'string') return go()
  store.hand(set)
  morph(async () => {
    await go()
    await nextTick()
  })
}

const card = 'flex min-w-0 flex-col gap-3 *:shrink-0 lg:glass-card lg:justify-center-safe lg:gap-4 lg:overflow-y-auto lg:p-7'
const shown = (id: typeof open.value) => (open.value === id ? '' : 'max-lg:hidden lg:hidden')
</script>

<template>
  <main class="flex flex-col max-lg:flex-1 fit:min-h-0 fit:flex-1">
    <h1 class="sr-only">{{ t('create.title') }}</h1>
    <!-- The sentence and the phases; the open control, in a sheet below 64rem and beside them from there. -->
    <form
      ref="form"
      class="flex flex-col gap-1 max-lg:flex-1 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_15rem] lg:grid-rows-[minmax(0,1fr)_auto] lg:gap-5 fit:min-h-0 fit:flex-1"
      novalidate
      @submit.prevent="create"
      @keydown.tab="tabThroughPhase"
    >
      <!-- The padding leaves room for the focus ring, which a scrolling box would cut. -->
      <SetSentence
        class="lg:col-start-1 lg:row-start-1 lg:-m-1.5 lg:min-h-0 lg:overflow-y-auto lg:p-1.5"
        :tokens="tokens"
        :open="expanded"
        :phone="phone"
        @open="reveal"
      />

      <!-- On a desktop the cards share one place. -->
      <ControlSheet ref="sheet" :phone="phone" :title="sheetTitle" :tall="open === 'artists' || open === 'mustHaves'" @close="sheetOpen = false">
        <div data-editors class="flex min-w-0 flex-col lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:grid lg:min-h-0 lg:grid-cols-[minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)] lg:items-start lg:*:col-start-1 lg:*:row-start-1">
          <ProfileChoice id="editor-profile" v-model="profile" data-editor="profile" :class="[card, shown('profile')]" />

          <div id="editor-duration" data-editor="duration" :class="[card, shown('duration')]">
            <ValueDial
              id="duration"
              ref="durationDial"
              v-model="duration"
              :label="t('create.duration')"
              :name="t('create.durationShort')"
              unit="min"
              :limits="SET_LIMITS.duration"
              :step="5"
              :value="minutes"
              :fallback="60"
              :lower="t('create.shorter')"
              :raise="t('create.longer')"
              :error="t('create.durationError', SET_LIMITS.duration)"
            />
            <div class="grid grid-cols-5 gap-1">
              <button
                v-for="preset in PRESETS"
                :key="preset"
                type="button"
                class="btn px-0 text-13 tabular-nums"
                :class="minutes === preset ? 'btn-primary' : 'btn-line'"
                :aria-pressed="minutes === preset"
                @click="duration = String(preset)"
              >
                {{ t('minutes', { n: preset }) }}
              </button>
            </div>
            <div class="flex flex-wrap items-center justify-end gap-2">
              <label for="per-track" class="mr-auto font-strong">{{ t('create.perTrack') }}</label>
              <div class="flex items-center gap-2">
                <StepButton :label="t('create.perTrackLess')" @click="stepPerTrack(-0.5)" />
                <input
                  id="per-track"
                  ref="perTrackField"
                  v-model="perTrack"
                  inputmode="decimal"
                  autocomplete="off"
                  class="min-h-11 w-20 rounded-full border border-line bg-glass-in text-center font-heavy tabular-nums aria-invalid:border-2 aria-invalid:border-danger"
                  :aria-invalid="badPerTrack"
                  :aria-describedby="badPerTrack ? 'per-track-error' : undefined"
                />
                <StepButton up :label="t('create.perTrackMore')" @click="stepPerTrack(0.5)" />
              </div>
            </div>
            <span v-if="badPerTrack" id="per-track-error" :class="fieldError">
              {{ tooLong ? t('create.perTrackTooLong', phases.length) : t('create.perTrackError', SET_LIMITS.trackMinutes) }}
            </span>
            <p v-if="minutes !== null && !badPerTrack" class="text-13 text-muted">{{ t('create.about', count) }}</p>
          </div>

          <div id="editor-bpm" data-editor="bpm" :class="[card, shown('bpm')]">
            <ValueDial
              id="bpm"
              ref="bpmDial"
              v-model="bpms[profile]"
              :label="t('create.bpm')"
              :name="t('create.bpm')"
              unit="BPM"
              :limits="SET_LIMITS.bpm"
              :step="1"
              :value="bpm"
              :fallback="PROFILES[profile].bpm"
              :lower="t('create.lower')"
              :raise="t('create.raise')"
              :error="t('create.bpmError', SET_LIMITS.bpm)"
            />
            <p class="text-13 text-muted">{{ t('create.split') }} <span class="max-lg:hidden">{{ t('create.splitTap') }}</span></p>
          </div>

          <div id="editor-artists" data-editor="artists" :class="[card, shown('artists'), 'lg:justify-start']">
            <ArtistPanel
              :key="profile"
              ref="panel"
              class="lg:grow"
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
          </div>

          <div id="editor-mustHaves" data-editor="mustHaves" :class="[card, shown('mustHaves'), 'lg:justify-start']">
            <MustHavePanel
              class="lg:grow"
              :chosen="mustHaves"
              :addition="trackAddition"
              :over="over"
              @add="addMustHave"
              @dismiss="trackAddition.failure = null"
              @remove="(id) => (mustHaves = mustHaves.filter((track) => track.id !== id))"
            />
          </div>

          <div id="editor-popularity" data-editor="popularity" :class="[card, shown('popularity'), 'max-lg:[&>div>label]:sr-only']">
            <PopularitySlider id="popularity" v-model="popularity" :label="t('create.popularity')" />
            <p class="text-13 text-muted max-lg:hidden">{{ t('create.split') }}</p>
            <SwitchControl v-model="allowRepeated" class="self-start" :label="t('create.allowRepeated')" aria-describedby="repeated-hint" />
            <p id="repeated-hint" class="text-13 text-muted">{{ t('create.allowRepeatedHint') }}</p>
          </div>

          <ul :key="profile" class="flex flex-col lg:contents">
            <PhaseSettings
              v-for="phase in phases"
              :key="phase.key"
              :data-editor="phase.key"
              class="*:shrink-0 lg:col-start-1 lg:row-start-1 lg:justify-center-safe lg:overflow-y-auto lg:p-7"
              :class="shown(phase.key)"
              :phase="phase"
              :total="total"
              :last="phases.length === 1"
              :phone="phone"
              @share="(text) => setShare(phase.key, text)"
              @bpm="(text) => (tuning.bpm[phase.key] = text)"
              @popularity="(value) => (tuning.popularity[phase.key] = value)"
              @reset="(field) => delete tuning[field][phase.key]"
              @remove="remove(phase.key)"
            />
          </ul>
        </div>
      </ControlSheet>

      <section :aria-label="t('create.phases')" class="flex min-w-0 flex-1 flex-col gap-2 lg:col-start-3 lg:row-span-2 lg:row-start-1 lg:-m-1.5 lg:min-h-0 lg:overflow-y-auto lg:p-1.5">
        <PhaseTape :phases="phases" :removed="tuning.removed" :total="total" :open="expanded" :phone="phone" @open="reveal" @restore="restore" />
        <p v-if="phases.length === 1 && !phone" id="last-phase" class="text-13">{{ t('create.lastPhase') }}</p>
        <!-- Always there, so that what appears in them is announced. On a desktop the open phase shows it. -->
        <p id="shares-error" aria-live="polite" :class="[fieldError, total === null ? 'sr-only' : 'lg:sr-only']">
          {{ total === null ? '' : t('create.totalError', { total }) }}
        </p>
        <p aria-live="polite" class="text-13" :class="{ 'sr-only': !news }">{{ news }}</p>
        <p v-if="profile === 'techno' && !tuning.removed.includes('peak')" class="text-13">{{ t('create.breather') }}</p>
      </section>

      <!-- A desktop keeps room for the notices: whatever they say, the sentence and the open card do not move. -->
      <!-- On a phone it stays at the foot of the screen, with the phases giving up the room of its notices. -->
      <div data-foot class="flex min-w-0 flex-col gap-2 max-lg:sticky max-lg:bottom-0 max-lg:z-2 max-lg:-mx-2 max-lg:bg-canvas max-lg:px-2 max-lg:pt-1 max-lg:pb-[max(var(--sp-8),env(safe-area-inset-bottom))] max-lg:xs:-mx-4 max-lg:xs:px-4 lg:col-start-1 lg:row-start-2 lg:h-44 lg:gap-3">
        <div data-notices class="flex flex-col gap-3 empty:hidden lg:-m-1.5 lg:flex! lg:min-h-0 lg:flex-1 lg:justify-end-safe lg:overflow-y-auto lg:p-1.5 lg:*:shrink-0">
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
          <p v-if="busy" role="status" class="text-center text-13">
            <strong class="font-strong">{{ t('create.creating') }}</strong> {{ t('create.wait') }}
          </p>
          <p v-if="additions[profile].adding" id="artists-checking" class="text-13" aria-live="polite">{{ t('create.checkingArtist') }}</p>
          <p v-if="trackAddition.adding" id="track-checking" class="text-13" aria-live="polite">{{ t('create.checkingTrack') }}</p>
          <!-- Said by its own panel while that is on show. -->
          <p v-if="over && (phone || open !== 'mustHaves')" class="text-13">{{ t('mustHaves.over.short') }}</p>
        </div>
        <ProgressButton :label="t('create.submit')" :busy="busy" :aria-disabled="blocked" :aria-describedby="badArtists ? 'artists-error' : additions[profile].adding ? 'artists-checking' : trackAddition.adding ? 'track-checking' : undefined" />
      </div>
    </form>
  </main>
</template>

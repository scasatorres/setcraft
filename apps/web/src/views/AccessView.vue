<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import AppNotice from '../components/AppNotice.vue'
import PhaseStrip from '../components/PhaseStrip.vue'
import { useSessionStore } from '../stores/session'

const { t } = useI18n()
const route = useRoute()
const session = useSessionStore()
const router = useRouter()

const kinds = {
  'sin-invitacion': 'warning',
  'sin-alta': 'error',
  denegado: 'warning',
  intentos: 'error',
  'no-disponible': 'error',
  expirado: 'warning',
  borrado: 'success',
} as const
type State = keyof typeof kinds

const refusal = ref<State | null>(null)
const busy = ref(false)

// What the last attempt said wins over the address, and the address over the session.
const state = computed<State | null>(() => {
  if (refusal.value) return refusal.value
  const query = route.query.estado
  if (typeof query === 'string' && Object.hasOwn(kinds, query)) return query as State
  if (session.status === 'expired') return 'expirado'
  return session.status === 'unavailable' ? 'no-disponible' : null
})

const action = computed(() => {
  if (state.value === 'sin-invitacion') return 'access.other'
  if (state.value === 'denegado' || state.value === 'no-disponible') return 'access.retry'
  return 'access.enter'
})

// The mockup drops the privacy note where it has nothing to add.
const withPrivacy = computed(
  () => !['intentos', 'borrado', 'sin-alta'].includes(state.value ?? ''),
)

async function enter() {
  if (busy.value || state.value === 'intentos') return
  busy.value = true
  // The server may only have failed for a moment, with the session still good.
  if (session.status === 'unavailable') {
    await session.load()
    if (session.role) {
      await router.push('/')
      // The guard may fail to confirm it and bring the visitor back here.
      busy.value = false
      return
    }
  }
  const reason = await session.login()
  // Without a reason the browser is leaving for Spotify.
  if (reason) {
    refusal.value = reason
    busy.value = false
    if (reason === 'intentos') {
      retry = setTimeout(() => (refusal.value = null), session.retryAfter * 1000)
    }
  }
}

let retry: ReturnType<typeof setTimeout> | undefined
onUnmounted(() => clearTimeout(retry))

// Coming back from Spotify with the back button restores the page as it was left.
const restore = () => (busy.value = false)
onMounted(() => window.addEventListener('pageshow', restore))
onUnmounted(() => window.removeEventListener('pageshow', restore))
</script>

<template>
  <main class="flex flex-col gap-8">
    <div class="flex flex-col gap-4">
      <PhaseStrip />
      <h1 class="text-[1.75rem] leading-tight font-bold text-balance">{{ t('access.title') }}</h1>
      <p class="text-muted">{{ t('access.intro') }}</p>
    </div>
    <AppNotice
      v-if="state"
      :key="state"
      :kind="kinds[state]"
      :title="t(`access.states.${state}.title`)"
      :text="t(`access.states.${state}.text`)"
    />
    <div class="flex flex-col gap-2">
      <button
        type="button"
        class="btn btn-primary w-full"
        :aria-disabled="busy || state === 'intentos'"
        @click="enter"
      >
        {{ t(action) }}
      </button>
      <p v-if="withPrivacy" class="text-sm text-muted">{{ t('access.privacy') }}</p>
    </div>
  </main>
</template>

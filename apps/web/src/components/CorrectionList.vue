<script setup lang="ts">
import type { TrackCorrection } from '@setcraft/shared'
import { nextTick, onMounted, onUnmounted, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { useCorrectionsStore } from '../stores/corrections'
import AppNotice from './AppNotice.vue'

const { t, locale } = useI18n()
const router = useRouter()
const store = useCorrectionsStore()
const title = useTemplateRef<HTMLHeadingElement>('title')
const region = useTemplateRef<HTMLElement>('region')

/** The correction being undone: one at a time. */
const restoring = ref<string | null>(null)
/** The one that could not be undone: it is said in its row, as the list may be long. */
const failed = ref<string | null>(null)
const announcement = ref('')

// An answer that arrives after leaving must not move whoever is elsewhere.
let here = true
onUnmounted(() => (here = false))

async function load() {
  if ((await store.load()) === 'expired') await router.push('/entrar')
}

async function reload() {
  // The button goes away with the notice, so the focus goes to the title.
  title.value?.focus()
  await load()
}

async function restore(correction: TrackCorrection) {
  if (restoring.value) return
  const { trackId, title: name } = correction
  restoring.value = trackId
  failed.value = null
  announcement.value = ''
  const at = store.list.findIndex((other) => other.trackId === trackId)
  const result = await store.restore(trackId)
  if (!here) return
  restoring.value = null
  if (result === 'expired') return router.push('/entrar')
  if (result === 'failed') {
    failed.value = trackId
    // The row may be at the edge of the window.
    await nextTick()
    region.value?.querySelector('[data-failed]')?.scrollIntoView?.({ block: 'nearest' })
    return
  }
  announcement.value = t('account.corrections.restored', { name })
  await nextTick()
  // The button that was pressed is gone: the next one, the one before or the title.
  const buttons = region.value!.querySelectorAll<HTMLButtonElement>('[data-restore]')
  ;(buttons[at] ?? buttons[at - 1] ?? title.value)?.focus()
}

const written = ({ bpm, camelot }: TrackCorrection) =>
  [bpm !== null && `${bpm.toLocaleString(locale.value)} BPM`, camelot].filter(Boolean).join(', ')

onMounted(load)
</script>

<template>
  <section ref="region" class="flex flex-col gap-2">
    <h2 ref="title" tabindex="-1" class="text-xl font-semibold">{{ t('account.corrections.title') }}</h2>
    <p class="text-sm text-muted">{{ t('account.corrections.text') }}</p>

    <AppNotice
      v-if="store.status === 'error'"
      kind="error"
      :title="t('account.corrections.error.title')"
      :text="t('account.corrections.error.text')"
    >
      <div>
        <button type="button" class="btn" data-reload-corrections @click="reload">{{ t('account.corrections.error.reload') }}</button>
      </div>
    </AppNotice>
    <p v-if="store.status === 'loading' && !store.list.length" class="text-sm text-muted">{{ t('account.corrections.loading') }}</p>
    <template v-else-if="store.list.length">
      <ul class="flex flex-col divide-y divide-edge">
        <li v-for="correction in store.list" :key="correction.trackId" class="flex flex-col gap-2 py-2">
          <div class="flex items-center justify-between gap-3">
            <div class="flex min-w-0 flex-col">
              <span class="font-semibold wrap-anywhere">{{ correction.title }}</span>
              <span class="text-sm text-muted wrap-anywhere">{{ correction.artists.join(', ') }}</span>
              <span class="text-sm tabular-nums">{{ written(correction) }}</span>
            </div>
            <button
              type="button"
              class="btn shrink-0 text-sm"
              data-restore
              :aria-label="
                t('account.corrections.restoreOf', { name: correction.title, artists: correction.artists.join(', ') })
              "
              :aria-disabled="!!restoring"
              @click="restore(correction)"
            >
              {{ t('account.corrections.restore') }}
            </button>
          </div>
          <div v-if="failed === correction.trackId" data-failed>
            <AppNotice kind="error" :title="t('account.corrections.failed.title')" :text="t('account.corrections.failed.text')" />
          </div>
        </li>
      </ul>
      <p class="text-[0.8125rem] text-muted">{{ t('set.attribution') }}</p>
    </template>
    <p v-else-if="store.status === 'ready'" class="text-sm">{{ t('account.corrections.empty') }}</p>

    <p class="sr-only" aria-live="polite" data-correction-announcement>{{ announcement }}</p>
  </section>
</template>

<script setup lang="ts">
import type { Alternative, Alternatives, PhaseKey } from '@setcraft/shared'
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useSetsStore } from '../stores/sets'
import AppDialog from './AppDialog.vue'
import AppNotice from './AppNotice.vue'
import SpotifyLogo from './SpotifyLogo.vue'

/** The position asked about. Without title, a gap. */
export interface AlternativesTarget {
  setId: string
  entryId: string
  revision: number
  title: string | null
  phase: PhaseKey
}

const emit = defineEmits<{
  use: [entryId: string, alternative: Alternative]
  /** The set is no longer as it was read. */
  stale: []
  expired: []
}>()

const { t } = useI18n()
const store = useSetsStore()
const dialog = useTemplateRef('dialog')
const results = useTemplateRef<HTMLElement>('results')

const target = ref<AlternativesTarget | null>(null)
/** The last page read: a failure to read another one leaves it there. */
const found = ref<Alternatives | null>(null)
const page = ref(0)
/** The page that could not be read. */
const failed = ref<{ page: number; reason: 'catalog' | 'failed' } | null>(null)
const loading = ref(false)
/** An answer is only for the request that is still wanted. */
let asked = 0

const title = computed(() => {
  if (!target.value) return ''
  const { title } = target.value
  return title === null ? t('set.alternatives.gapTitle') : t('set.alternatives.title', { title })
})

function open(position: AlternativesTarget) {
  asked++
  target.value = position
  found.value = failed.value = null
  loading.value = false
  dialog.value?.open()
  void read(0)
}
defineExpose({ open })

/** Closed by whatever way: what is on its way is no longer wanted. */
function closed() {
  asked++
}

async function read(wanted: number) {
  if (loading.value) return
  const request = ++asked
  const { setId, entryId, revision } = target.value!
  loading.value = true
  const result = await store.alternatives(setId, entryId, { revision, page: wanted })
  if (request !== asked) return
  loading.value = false
  if (result === 'stale' || result === 'expired') {
    dialog.value?.close()
    if (result === 'stale') emit('stale')
    else emit('expired')
    return
  }
  if (result === 'catalog' || result === 'failed') {
    failed.value = { page: wanted, reason: result }
    return
  }
  const retried = !!failed.value
  failed.value = null
  found.value = result
  page.value = wanted
  if (!retried) return
  // The button to try again is gone.
  await nextTick()
  results.value?.focus()
}

function use(alternative: Alternative) {
  dialog.value?.close()
  emit('use', target.value!.entryId, alternative)
}
</script>

<template>
  <AppDialog ref="dialog" :title="title" @close="closed">
    <template v-if="target">
      <p class="text-13 text-muted">{{ t('set.alternatives.text', { phase: t(`phases.${target.phase}`) }) }}</p>
      <p role="status" class="text-13" :class="!loading && 'sr-only'">
        <template v-if="loading">{{ t('set.alternatives.searching') }}</template>
        <template v-else-if="found?.alternatives.length">
          {{ t('set.alternatives.shown', { n: found.alternatives.length, page: page + 1 }) }}
        </template>
      </p>
      <progress v-if="loading && !found" class="h-2.5 w-full accent-solid" />

      <template v-if="failed">
        <AppNotice
          kind="error"
          :title="t(`set.alternatives.${failed.reason}.title`)"
          :text="t(`set.alternatives.${failed.reason}.text`)"
        >
          <div>
            <button type="button" class="btn" :aria-disabled="loading" @click="read(failed.page)">
              {{ t('set.alternatives.retry') }}
            </button>
          </div>
        </AppNotice>
      </template>

      <div v-if="found" ref="results" tabindex="-1" class="flex flex-col gap-4">
        <AppNotice
          v-if="found.missingArtists.length"
          kind="warning"
          :title="t('set.incomplete.title')"
          :text="t('set.alternatives.incomplete', { artists: found.missingArtists.join(', ') })"
        />
        <p v-if="!found.alternatives.length">{{ t('set.alternatives.none') }}</p>
        <template v-else>
          <ul class="flex flex-col gap-2">
            <li
              v-for="alternative in found.alternatives"
              :key="alternative.trackId"
              class="flex items-center justify-between gap-3 rounded-lg border border-hair px-3 py-2"
            >
              <div class="flex min-w-0 flex-col gap-0.5">
                <span class="font-strong wrap-anywhere">{{ alternative.title }}</span>
                <span class="text-13 text-muted wrap-anywhere">{{ alternative.artists.join(', ') }}</span>
                <span class="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span class="text-20 font-[750] tabular-nums">
                    {{ Math.round(alternative.bpm) }}<span class="ml-1 text-12 font-strong text-muted">BPM</span>
                  </span>
                  <span v-if="alternative.camelot" class="rounded-sm border border-line px-1.5 text-13 font-heavy tabular-nums">
                    <span class="sr-only">{{ t('set.key') }} </span>{{ alternative.camelot }}
                  </span>
                  <span v-if="alternative.corrected" class="text-13 font-strong text-muted">
                    {{ t('set.correct.mark') }}
                  </span>
                </span>
                <span v-if="!alternative.warnings.length" class="text-13">{{ t('set.alternatives.fits') }}</span>
                <span v-for="warning in alternative.warnings" :key="warning" class="text-13 font-strong text-warn">
                  <span aria-hidden="true">! </span>{{ t(`set.warnings.${warning}`) }}
                </span>
              </div>
              <div class="flex shrink-0 flex-col items-center">
                <button
                  type="button"
                  class="btn"
                  :aria-label="t('set.alternatives.useOf', { title: alternative.title, artists: alternative.artists.join(', ') })"
                  @click="use(alternative)"
                >
                  {{ t('set.alternatives.use') }}
                </button>
                <a
                  :href="alternative.url"
                  rel="noreferrer"
                  class="inline-flex min-h-11 items-center text-13 text-solid underline underline-offset-3"
                  :aria-label="t('set.openOf', { title: alternative.title })"
                >
                  {{ t('set.open') }}
                </a>
              </div>
            </li>
          </ul>
          <button
            type="button"
            class="btn"
            :aria-disabled="loading || !found.more"
            :aria-describedby="found.more ? undefined : 'no-more-alternatives'"
            @click="found.more && read(page + 1)"
          >
            {{ t('set.alternatives.more') }}
          </button>
          <p v-if="!found.more" id="no-more-alternatives" class="text-13 text-muted">{{ t('set.alternatives.noMore') }}</p>
          <div class="flex flex-wrap items-center gap-3">
            <SpotifyLogo />
            <p class="text-13 text-muted">{{ t('set.attribution') }}</p>
          </div>
        </template>
      </div>
    </template>
  </AppDialog>
</template>

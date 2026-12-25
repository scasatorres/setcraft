<script setup lang="ts">
import type { SetDetail } from '@setcraft/shared'
import { computed, nextTick, onMounted, ref, useTemplateRef, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import AppNotice from '../components/AppNotice.vue'
import PhaseLegend from '../components/PhaseLegend.vue'
import PhaseStrip from '../components/PhaseStrip.vue'
import TransitionRow from '../components/TransitionRow.vue'
import { phaseColor } from '../phases'
import { useSetsStore } from '../stores/sets'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const store = useSetsStore()

const set = ref<SetDetail | null>(null)
const status = ref<'loading' | 'ready' | 'missing' | 'failed'>('loading')
const title = useTemplateRef<HTMLHeadingElement>('title')
const region = useTemplateRef<HTMLElement>('region')

const entries = computed(() => set.value?.phases.flatMap((phase) => phase.entries) ?? [])
const tracks = computed(() => entries.value.flatMap((entry) => (entry.type === 'track' ? [entry] : [])))
const gaps = computed(() => entries.value.length - tracks.value.length)
const warnings = computed(() => tracks.value.filter((track) => track.transition?.warnings.length).length)
const noData = computed(() => tracks.value.filter((track) => track.bpm === null).length)

watchEffect(() => {
  if (set.value) document.title = `${set.value.name} | setcraft`
})

async function load() {
  status.value = 'loading'
  const result = await store.get(String(route.params.id))
  if (result === 'expired') return router.push('/entrar')
  if (result === 'missing' || result === 'failed') {
    status.value = result
    return
  }
  set.value = result
  status.value = 'ready'
}

async function reload() {
  // The button goes away with the notice.
  region.value?.focus()
  await load()
  await nextTick()
  title.value?.focus()
}

onMounted(async () => {
  await load()
  await nextTick()
  // Whoever arrives from a control that is gone, as after creating, lands on the name.
  if (document.activeElement === document.body) title.value?.focus()
})
</script>

<template>
  <main ref="region" tabindex="-1">
    <div v-if="status === 'loading'" role="status" class="flex flex-col gap-2">
      <span class="sr-only">{{ t('set.loading') }}</span>
      <div class="h-8 w-3/5 rounded-md bg-raise motion-safe:animate-pulse" />
      <div class="h-32 rounded-md bg-raise motion-safe:animate-pulse" />
      <div v-for="n in 4" :key="n" class="h-16 rounded-md bg-raise motion-safe:animate-pulse" />
    </div>

    <AppNotice v-else-if="status === 'missing'" kind="error" :title="t('set.missing.title')" :text="t('set.missing.text')">
      <div><RouterLink to="/" class="btn">{{ t('set.toList') }}</RouterLink></div>
    </AppNotice>

    <AppNotice v-else-if="status === 'failed'" kind="error" :title="t('set.failed.title')" :text="t('set.failed.text')">
      <div><button type="button" class="btn" @click="reload">{{ t('set.failed.reload') }}</button></div>
    </AppNotice>

    <div v-else-if="set" class="grid items-start gap-8 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:gap-10">
      <section class="flex min-w-0 flex-col gap-4 lg:sticky lg:top-4" :aria-label="t('set.summaryLabel')">
        <div class="flex flex-col gap-2">
          <h1 ref="title" tabindex="-1" class="text-[1.75rem] leading-tight font-bold wrap-anywhere">{{ set.name }}</h1>
          <p class="text-sm text-muted tabular-nums">
            {{ t('set.summary', { profile: t(`profiles.short.${set.profile}`), duration: set.duration, bpm: set.bpm }) }}.
            {{ t('set.tracks', tracks.length) + (gaps ? ` ${t('set.andGaps', gaps)}` : '') }}.
          </p>
        </div>
        <PhaseStrip :phases="set.phases" />
        <PhaseLegend :phases="set.phases" />
        <p v-if="warnings || noData" class="text-sm">
          <strong v-if="warnings" class="text-warn">! {{ t('set.withWarning', warnings) }}. </strong>
          <template v-if="noData">{{ t('set.withoutData', noData) }}.</template>
        </p>
        <AppNotice
          v-if="set.missingArtists.length"
          kind="warning"
          :title="t('set.incomplete.title')"
          :text="t('set.incomplete.text', { artists: set.missingArtists.join(', ') })"
        />
        <p class="text-[0.8125rem] text-muted">{{ t('set.attribution') }}</p>
      </section>

      <section class="flex min-w-0 flex-col" :aria-label="t('set.list')">
        <h2 class="sr-only">{{ t('set.list') }}</h2>
        <template v-for="phase in set.phases" :key="phase.key">
          <TransitionRow
            v-if="phase.entries[0]?.type === 'track' && phase.entries[0].transition"
            :transition="phase.entries[0].transition"
          />
          <div class="flex flex-wrap items-baseline justify-between gap-x-4 border-b-2 pt-5 pb-2" :class="phaseColor[phase.key].border">
            <h3 class="font-semibold">{{ t(`phases.${phase.key}`) }}</h3>
            <span class="text-sm text-muted tabular-nums">
              {{ t('set.phase', { minutes: phase.minutes, from: phase.bpmFrom, to: phase.bpmTo }) }}
            </span>
          </div>
          <ol class="flex flex-col">
            <li v-for="(entry, index) in phase.entries" :key="entry.position">
              <!-- The one before the first track goes above the name of the phase. -->
              <TransitionRow v-if="index && entry.type === 'track' && entry.transition" :transition="entry.transition" />
              <div v-if="entry.type === 'track'" class="flex flex-col gap-1 border-l-4 py-2.5 pl-3" :class="phaseColor[phase.key].border">
                <span class="font-semibold wrap-anywhere">{{ entry.title }}</span>
                <span class="text-sm text-muted wrap-anywhere">{{ entry.artists.join(', ') }}</span>
                <span class="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span v-if="entry.bpm !== null" class="text-xl font-[750] tabular-nums">
                    {{ Math.round(entry.bpm) }}<span class="ml-1 text-xs font-medium text-muted">BPM</span>
                  </span>
                  <span v-if="entry.camelot" class="rounded-sm border border-line px-1.5 text-sm font-bold tabular-nums">
                    <span class="sr-only">{{ t('set.key') }} </span>{{ entry.camelot }}
                  </span>
                  <span v-if="entry.bpm === null" class="text-[0.8125rem] font-semibold text-warn">
                    <span aria-hidden="true">! </span>{{ t(entry.camelot ? 'set.noBpm' : 'set.noData') }}
                  </span>
                </span>
                <a
                  :href="entry.url"
                  rel="noreferrer"
                  class="inline-flex min-h-11 items-center self-start text-sm text-neon underline underline-offset-3"
                  :aria-label="t('set.openOf', { title: entry.title })"
                >
                  {{ t('set.open') }}
                </a>
              </div>
              <div v-else class="my-1 flex flex-col gap-2 rounded-lg border-2 border-dashed border-line p-3.5">
                <strong>{{ t('set.gap.title') }}</strong>
                <p class="text-sm text-muted">{{ t(`set.gap.${entry.reason}`, { from: entry.bpmFrom, to: entry.bpmTo }) }}</p>
                <div>
                  <RouterLink
                    :to="{ path: '/crear', query: { profile: set.profile, duration: set.duration, bpm: set.bpm } }"
                    class="btn"
                  >{{ t('set.gap.change') }}
                  </RouterLink>
                </div>
              </div>
            </li>
          </ol>
        </template>
      </section>
    </div>
  </main>
</template>

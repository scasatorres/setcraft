<script setup lang="ts">
import { nextTick, onMounted, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import AppNotice from '../components/AppNotice.vue'
import PhaseStrip from '../components/PhaseStrip.vue'
import { samplePhases } from '../phases'
import { useSetsStore } from '../stores/sets'
import SkeletonBlock from '../components/SkeletonBlock.vue'

const { t, locale } = useI18n()
const router = useRouter()
const store = useSetsStore()
const title = useTemplateRef<HTMLHeadingElement>('title')

const day = (date: string) =>
  new Intl.DateTimeFormat(locale.value, { day: 'numeric', month: 'short' }).format(new Date(date))

async function load() {
  if ((await store.load()) === 'expired') await router.push('/entrar')
}

async function reload() {
  // The button goes away with the notice, so the focus goes to the title.
  title.value?.focus()
  await load()
  await nextTick()
}

onMounted(() => {
  if (store.removed) {
    store.removed = false
    title.value?.focus()
  }
  return load()
})
</script>

<template>
  <main class="flex flex-col gap-3">
    <div class="flex min-h-11 flex-wrap items-center justify-between gap-2">
      <h1 ref="title" tabindex="-1" class="text-28 leading-tight font-heavy tracking-display">{{ t('sessions.title') }}</h1>
      <RouterLink v-if="store.list.length" to="/crear" class="btn btn-primary">{{ t('sessions.create') }}</RouterLink>
    </div>

    <AppNotice
      v-if="store.status === 'error'"
      kind="error"
      :title="t('sessions.error.title')"
      :text="t('sessions.error.text')"
    >
      <div>
        <button type="button" class="btn btn-line" @click="reload">{{ t('sessions.error.reload') }}</button>
      </div>
    </AppNotice>

    <div v-if="store.status === 'loading' && !store.list.length" role="status" class="grid gap-2 md:grid-cols-2 md:gap-3">
      <span class="sr-only">{{ t('sessions.loading') }}</span>
      <SkeletonBlock v-for="n in 3" :key="n" class="h-28" />
    </div>

    <ul v-else-if="store.list.length" class="grid grid-cols-1 gap-2 md:grid-cols-2 md:gap-3">
      <li v-for="set in store.list" :key="set.id" class="min-w-0">
        <RouterLink :to="`/sesiones/${set.id}`" class="glass-card h-full">
          <div class="flex min-h-11 flex-wrap items-center justify-between gap-2">
            <h2 class="min-w-0 text-17 font-strong tracking-title wrap-anywhere">{{ set.name }}</h2>
            <span class="text-13 text-muted">{{ day(set.createdAt) }}</span>
          </div>
          <PhaseStrip :phases="set.phases" size="thin" />
          <span class="text-13 tabular-nums">
            {{ t('set.summary', { profile: t(`profiles.short.${set.profile}`), duration: set.duration, bpm: set.bpm }) }}
          </span>
        </RouterLink>
      </li>
    </ul>

    <div v-else-if="store.status === 'ready'" class="glass-card items-start">
      <PhaseStrip :phases="samplePhases" size="thin" class="self-stretch" />
      <h2 class="text-17 font-strong tracking-title">{{ t('sessions.emptyTitle') }}</h2>
      <p>{{ t('sessions.emptyText') }}</p>
      <RouterLink to="/crear" class="btn btn-primary">{{ t('sessions.createFirst') }}</RouterLink>
    </div>
  </main>
</template>

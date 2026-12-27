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
  <main class="flex flex-col gap-8">
    <div class="flex flex-wrap items-center justify-between gap-4">
      <h1 ref="title" tabindex="-1" class="text-[1.75rem] leading-tight font-bold">{{ t('sessions.title') }}</h1>
      <RouterLink v-if="store.list.length" to="/crear" class="btn btn-primary">{{ t('sessions.create') }}</RouterLink>
    </div>

    <AppNotice
      v-if="store.status === 'error'"
      kind="error"
      :title="t('sessions.error.title')"
      :text="t('sessions.error.text')"
    >
      <div>
        <button type="button" class="btn" @click="reload">{{ t('sessions.error.reload') }}</button>
      </div>
    </AppNotice>

    <div v-if="store.status === 'loading' && !store.list.length" role="status" class="grid gap-2 md:grid-cols-2">
      <span class="sr-only">{{ t('sessions.loading') }}</span>
      <SkeletonBlock v-for="n in 3" :key="n" class="h-28" />
    </div>

    <ul v-else-if="store.list.length" class="grid gap-2 md:grid-cols-2">
      <li v-for="set in store.list" :key="set.id" class="min-w-0">
        <RouterLink
          :to="`/sesiones/${set.id}`"
          class="flex h-full flex-col gap-2.5 rounded-xl border border-edge bg-deck p-4 hover:border-line hover:bg-raise"
        >
          <span class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="min-w-0 text-xl font-semibold wrap-anywhere">{{ set.name }}</h2>
            <span class="text-sm text-muted">{{ day(set.createdAt) }}</span>
          </span>
          <PhaseStrip :phases="set.phases" thin />
          <span class="text-sm tabular-nums">
            {{ t('set.summary', { profile: t(`profiles.short.${set.profile}`), duration: set.duration, bpm: set.bpm }) }}
          </span>
        </RouterLink>
      </li>
    </ul>

    <div v-else-if="store.status === 'ready'" class="flex max-w-[30rem] flex-col gap-4">
      <PhaseStrip :phases="samplePhases" />
      <h2 class="text-xl font-semibold">{{ t('sessions.emptyTitle') }}</h2>
      <p>{{ t('sessions.emptyText') }}</p>
      <div>
        <RouterLink to="/crear" class="btn btn-primary">{{ t('sessions.createFirst') }}</RouterLink>
      </div>
    </div>
  </main>
</template>

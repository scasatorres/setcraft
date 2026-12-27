<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useHealthStore, type Status } from '../stores/health'

const { t } = useI18n()
const health = useHealthStore()

const services = computed(() => [
  { id: 'api', status: health.api },
  { id: 'database', status: health.database },
])
const failed = computed(() => services.value.some((service) => service.status === 'down'))
const checking = computed(() => health.api === 'checking')

const dot: Record<Status, string> = {
  checking: 'bg-muted motion-safe:animate-pulse',
  up: 'bg-up',
  down: 'bg-down',
  unknown: 'bg-muted',
}

function retry() {
  if (!checking.value) health.check()
}

onMounted(health.check)
</script>

<template>
  <main class="flex flex-col gap-4">
    <h1 class="text-2xl font-semibold">{{ t('status.title') }}</h1>
    <ul aria-live="polite" class="divide-y divide-edge rounded-xl border border-edge bg-deck">
      <li
        v-for="service in services"
        :key="service.id"
        :data-testid="`status-${service.id}`"
        class="flex items-center justify-between px-4 py-4"
      >
        <span>{{ t(`status.services.${service.id}`) }}</span>
        <span class="flex items-center gap-2 text-sm">
          <span aria-hidden="true" class="size-2.5 rounded-full" :class="dot[service.status]" />
          {{ t(`status.values.${service.status}`) }}
        </span>
      </li>
    </ul>
    <p v-if="failed" role="alert" class="rounded-xl border border-down px-4 py-3 text-down">
      {{ t('status.error') }}
    </p>
    <button
      type="button"
      :aria-disabled="checking"
      class="min-h-11 rounded-lg bg-neon px-4 font-semibold text-booth aria-disabled:opacity-50"
      @click="retry"
    >
      {{ t('status.retry') }}
    </button>
  </main>
</template>

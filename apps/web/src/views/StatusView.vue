<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import AppNotice from '../components/AppNotice.vue'
import { useHealthStore, type Status } from '../stores/health'

const { t } = useI18n()
const health = useHealthStore()

const services = computed(() => [
  { id: 'api', status: health.api },
  { id: 'database', status: health.database },
])
// Without an answer of the API nothing is known about the database.
const failed = computed(() => services.value.find((service) => service.status === 'down')?.id)
const checking = computed(() => health.api === 'checking')

// Each state has its own shape, so it does not rely on colour: ring, disc, square and dash.
const mark: Record<Status, string> = {
  checking: 'size-2 rounded-full border-2 border-current',
  up: 'size-2 rounded-full bg-current',
  down: 'size-2 border-2 border-current',
  unknown: 'h-0 w-2 border-t-2 border-current',
}

function retry() {
  if (!checking.value) health.check()
}

onMounted(health.check)
</script>

<template>
  <main class="flex flex-col gap-3">
    <h1 class="text-28 leading-tight font-heavy tracking-display">{{ t('status.title') }}</h1>
    <ul aria-live="polite" class="glass-card">
      <li
        v-for="service in services"
        :key="service.id"
        :data-testid="`status-${service.id}`"
        class="flex min-h-11 flex-wrap items-center justify-between gap-2"
      >
        <span>{{ t(`status.services.${service.id}`) }}</span>
        <span
          class="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-12 font-strong whitespace-nowrap"
          :class="service.status === 'down' ? 'border-danger text-danger' : 'border-line'"
        >
          <span aria-hidden="true" :data-mark="service.status" :class="mark[service.status]" />
          {{ t(`status.values.${service.status}`) }}
        </span>
      </li>
    </ul>
    <AppNotice v-if="failed" kind="error" :title="t(`status.failed.${failed}`)" :text="t('status.error')" />
    <button
      type="button"
      :aria-disabled="checking"
      class="btn btn-primary"
      @click="retry"
    >
      {{ t('status.retry') }}
    </button>
  </main>
</template>

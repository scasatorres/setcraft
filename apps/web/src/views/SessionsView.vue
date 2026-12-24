<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import PhaseStrip from '../components/PhaseStrip.vue'

const { t } = useI18n()
</script>

<template>
  <main class="flex flex-col gap-8">
    <h1 class="text-[1.75rem] leading-tight font-bold">{{ t('sessions.title') }}</h1>
    <div class="flex max-w-[30rem] flex-col gap-4">
      <PhaseStrip />
      <h2 class="text-xl font-semibold">{{ t('sessions.emptyTitle') }}</h2>
      <p class="text-muted">{{ t('sessions.emptyText') }}</p>
    </div>
  </main>
</template>

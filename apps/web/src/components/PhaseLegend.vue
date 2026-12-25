<script setup lang="ts">
import type { PhaseKey } from '@setcraft/shared'
import { useI18n } from 'vue-i18n'
import { phaseColor } from '../phases'

defineProps<{ phases: { key: PhaseKey; minutes: number }[] }>()

const { t } = useI18n()
</script>

<template>
  <ul class="flex flex-wrap gap-x-4 gap-y-1 text-sm">
    <li v-for="phase in phases" :key="phase.key" class="flex items-center gap-1.5">
      <span aria-hidden="true" class="size-2.5 shrink-0 rounded-xs" :class="phaseColor[phase.key].fill" />
      {{ t(`phases.${phase.key}`) }}
      <span class="text-muted tabular-nums">{{ t('minutes', { n: phase.minutes }) }}</span>
    </li>
  </ul>
</template>

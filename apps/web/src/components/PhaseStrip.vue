<script setup lang="ts">
import type { PhaseKey } from '@setcraft/shared'
import { phaseColor } from '../phases'

withDefaults(defineProps<{ phases: { key: PhaseKey; minutes: number }[]; size?: 'thin' | 'medium' | 'tall' }>(), {
  size: 'tall',
})
</script>

<template>
  <!-- Decoration: the phases of a set, sized by their minutes. -->
  <div class="flex gap-0.5" :class="{ thin: 'h-2', medium: 'h-6', tall: 'h-8' }[size]" aria-hidden="true">
    <span
      v-for="phase in phases"
      :key="phase.key"
      class="basis-0 rounded-sm"
      :class="phaseColor[phase.key].fill"
      :style="{ flexGrow: phase.minutes }"
    />
  </div>
</template>

<script setup lang="ts">
import type { PhaseKey } from '@setcraft/shared'
import { phaseColor } from '../phases'

defineProps<{ phases: { key: PhaseKey; minutes: number }[]; thin?: boolean }>()
</script>

<template>
  <!-- Decoration: the phases of a set, sized by their minutes. -->
  <div class="flex gap-0.5 overflow-hidden rounded-xs" :class="thin ? 'h-2' : 'h-8'" aria-hidden="true">
    <span
      v-for="phase in phases"
      :key="phase.key"
      class="basis-0"
      :class="phaseColor[phase.key].fill"
      :style="{ flexGrow: phase.minutes }"
    />
  </div>
</template>

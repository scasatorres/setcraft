<script setup lang="ts">
import type { VoteValue } from '@setcraft/shared'

/** The thumb of a vote: up for a liked song, down for a disliked one. Filled once cast. */
defineProps<{ value: VoteValue; filled?: boolean }>()
</script>

<template>
  <svg aria-hidden="true" viewBox="0 0 24 24" :fill="filled ? 'currentColor' : 'none'" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path
      :d="
        value > 0
          ? 'M7 10v10H4V10zM7 10l4-7c1.5 0 2.5 1 2.5 2.5V9h5a2 2 0 0 1 2 2.3l-1.2 7A2 2 0 0 1 17.3 20H7'
          : 'M7 14V4H4v10zM7 14l4 7c1.5 0 2.5-1 2.5-2.5V15h5a2 2 0 0 0 2-2.3l-1.2-7A2 2 0 0 0 17.3 4H7'
      "
    />
  </svg>
</template>

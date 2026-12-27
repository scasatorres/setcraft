<script setup lang="ts">
/** Minus or plus: only a drawing, so it says what it does in its name. */
defineProps<{ label: string; up?: boolean }>()
</script>

<template>
  <button type="button" class="btn btn-line w-11 shrink-0 px-0" :aria-label="label" :data-tip="label">
    <svg aria-hidden="true" viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
      <path :d="up ? 'M12 5v14M5 12h14' : 'M5 12h14'" />
    </svg>
  </button>
</template>

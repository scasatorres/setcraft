<script setup lang="ts">
/** What is true of a set and stays true: a fixed line in the page, not a notification. */
defineProps<{ title: string; text: string }>()
</script>

<template>
  <p role="status" class="flex items-center gap-2.5 rounded-row border border-l-3 border-hair border-l-ink bg-surface px-3 py-2 text-13 leading-tight wrap-anywhere">
    <span aria-hidden="true" class="grid size-5 shrink-0 place-items-center rounded-full bg-alert text-13 font-heavy text-on-alert">!</span>
    <span class="min-w-0"><strong class="font-strong">{{ title }}</strong>. {{ text }}</span>
  </p>
</template>

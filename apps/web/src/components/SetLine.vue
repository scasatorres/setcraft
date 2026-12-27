<script setup lang="ts">
/** What stays true: a fixed line in the page, not a notification. The slot takes its one action. */
defineProps<{ title: string; text: string }>()
</script>

<template>
  <div role="status" class="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 rounded-row border border-l-3 border-hair border-l-ink bg-surface px-3 py-2 text-13 leading-tight wrap-anywhere">
    <span aria-hidden="true" class="grid size-5 shrink-0 place-items-center rounded-full bg-alert text-13 font-heavy text-on-alert">!</span>
    <p class="min-w-0 flex-1" :class="$slots.default ? 'basis-64' : 'basis-32'"><strong class="font-strong">{{ title }}</strong>. {{ text }}</p>
    <slot />
  </div>
</template>

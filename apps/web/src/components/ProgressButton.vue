<script setup lang="ts">
/** The main action of a form: while it is under way it closes into a circle that spins. */
defineProps<{ label: string; busy: boolean }>()
</script>

<template>
  <button
    type="submit"
    data-morph="action"
    class="btn btn-primary relative h-13 shrink-0 self-center overflow-hidden whitespace-nowrap transition-[width,scale] duration-(--dur-520)"
    :class="busy ? 'w-13 px-0 opacity-100!' : 'w-full'"
    :aria-busy="busy"
  >
    <!-- Still there while unseen: the button keeps its name. -->
    <span :class="{ 'opacity-0': busy }">{{ label }}</span>
    <span v-if="busy" data-spinner aria-hidden="true" class="absolute size-5 rounded-full border-3 border-current border-r-transparent motion-safe:animate-spin" />
  </button>
</template>

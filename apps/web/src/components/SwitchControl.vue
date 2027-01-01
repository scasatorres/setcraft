<script setup lang="ts">
/** For something that applies at once. Two named options go in a SegmentedControl. */
defineProps<{ label: string }>()
const on = defineModel<boolean>({ required: true })
</script>

<template>
  <button
    type="button"
    role="switch"
    :aria-checked="on"
    class="group inline-flex min-h-11 items-center gap-2 font-strong disabled:opacity-50 aria-disabled:opacity-50"
    @click="on = !on"
  >
    <span aria-hidden="true" class="relative h-7.5 w-13 shrink-0 rounded-full border border-line bg-soft group-aria-checked:bg-ink">
      <span class="absolute top-0.75 left-0.75 size-5.5 rounded-full bg-ink transition-[translate] duration-(--dur-240) ease-spring group-aria-checked:translate-x-5.5 group-aria-checked:bg-surface" />
    </span>
    {{ label }}
  </button>
</template>

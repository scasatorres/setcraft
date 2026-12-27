<script setup lang="ts" generic="T extends string">
import { computed, ref, useId, watch } from 'vue'

/** Two or three short options that exclude each other. */
const props = defineProps<{
  label: string
  options: { value: T; label: string; lang?: string }[]
  /** When a heading above already says it: the name is still read. */
  hideLabel?: boolean
}>()
const chosen = defineModel<T>({ required: true })

const name = useId()
const index = computed(() => props.options.findIndex((option) => option.value === chosen.value))
// The thumb stretches: the edge in front leaves first. The chosen label paints the same
// fill once it has landed, so its text has its own ground.
const back = ref(false)
watch(index, (next, previous) => (back.value = next < previous))

const thumb = computed(() => {
  const each = `(100% - 4px) / ${props.options.length}`
  return {
    left: `calc(2px + ${index.value} * ${each})`,
    right: `calc(2px + ${props.options.length - 1 - index.value} * ${each})`,
  }
})
</script>

<template>
  <fieldset class="min-w-0">
    <legend :class="hideLabel ? 'sr-only' : 'mb-2 text-17 font-strong tracking-title'">{{ label }}</legend>
    <div class="relative grid auto-cols-fr grid-flow-col rounded-full bg-soft p-0.5">
      <span
        aria-hidden="true"
        data-thumb
        class="absolute inset-y-0.5 rounded-full bg-solid transition-[left,right] ease-spring"
        :class="back ? '[transition-duration:var(--dur-240),var(--dur-520)]' : '[transition-duration:var(--dur-520),var(--dur-240)]'"
        :style="thumb"
      />
      <label
        v-for="option in options"
        :key="option.value"
        :lang="option.lang"
        class="relative z-1 flex min-h-11 cursor-pointer items-center justify-center rounded-full px-2 text-center text-13 leading-tight font-strong text-muted has-checked:bg-solid has-checked:text-on-solid has-checked:transition-colors has-checked:delay-(--dur-320) has-focus-visible:outline-3 has-focus-visible:outline-ink has-focus-visible:outline-solid"
      >
        <input
          v-model="chosen"
          type="radio"
          class="absolute inset-0 m-0 cursor-pointer appearance-none rounded-full opacity-0"
          :name="name"
          :value="option.value"
        />
        {{ option.label }}
      </label>
    </div>
  </fieldset>
</template>

<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { fieldError } from './fields'
import StepButton from './StepButton.vue'

/** A whole number as a large figure, which can also be typed or pasted, with buttons and a slider. */
const props = defineProps<{
  id: string
  label: string
  /** The name without its unit, for the slider. */
  name: string
  unit: string
  limits: { min: number; max: number }
  step: number
  /** Null while what is written cannot be read. */
  value: number | null
  /** Where the buttons and the slider start from then. */
  fallback: number
  lower: string
  raise: string
  error: string
}>()
/** As written in the field. */
const text = defineModel<string>({ required: true })

const { t } = useI18n()
const field = useTemplateRef<HTMLInputElement>('field')
defineExpose({ focus: () => field.value?.focus() })

const shown = computed(() => props.value ?? props.fallback)
const part = computed(() => (shown.value - props.limits.min) / (props.limits.max - props.limits.min))

function nudge(by: number) {
  const { min, max } = props.limits
  text.value = String(Math.min(max, Math.max(min, shown.value + by)))
}
</script>

<template>
  <div class="flex flex-col gap-2">
    <div class="flex flex-wrap items-center justify-center gap-2 lg:justify-end">
      <label :for="id" class="mr-auto font-strong max-lg:sr-only">{{ label }}</label>
      <div class="flex items-center gap-2">
        <StepButton :label="lower" @click="nudge(-step)" />
        <input
          :id="id"
          ref="field"
          v-model="text"
          inputmode="numeric"
          autocomplete="off"
          class="min-h-11 w-20 rounded-full border border-line bg-glass-in text-center text-28 leading-(--lh-solid) font-heavy tracking-display tabular-nums aria-invalid:border-2 aria-invalid:border-danger"
          :aria-invalid="value === null"
          :aria-describedby="value === null ? `${id}-error` : undefined"
        />
        <span aria-hidden="true" class="text-12 font-strong text-muted">{{ unit }}</span>
        <StepButton up :label="raise" @click="nudge(step)" />
      </div>
    </div>
    <input
      type="range"
      class="slider"
      :style="{ '--p': part }"
      :min="limits.min"
      :max="limits.max"
      :step="step"
      :value="shown"
      :aria-label="t('create.slider', { name })"
      :aria-valuetext="`${shown} ${unit}`"
      @input="text = ($event.target as HTMLInputElement).value"
    />
    <span v-if="value === null" :id="`${id}-error`" :class="fieldError">{{ error }}</span>
  </div>
</template>

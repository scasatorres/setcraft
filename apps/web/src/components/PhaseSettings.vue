<script setup lang="ts">
import { SET_LIMITS } from '@setcraft/shared'
import { computed, nextTick, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { phaseColor } from '../phases'
import type { phaseForms } from '../tuning'
import { field, fieldError } from './fields'
import PopularitySlider from './PopularitySlider.vue'
import StepButton from './StepButton.vue'

/** The settings of one phase. */
const props = defineProps<{
  phase: ReturnType<typeof phaseForms>[number] & { minutes: number }
  /** What the shares add up to when it is not 100; null when there is nothing to say. */
  total: number | null
  /** The last one stays. */
  last: boolean
  /** It is in a sheet, which names the phase. */
  phone: boolean
}>()
const emit = defineEmits<{
  share: [text: string]
  bpm: [text: string]
  popularity: [value: number]
  /** Back to what the profile gives. */
  reset: [field: 'bpm' | 'popularity']
  remove: []
}>()

const { t } = useI18n()
const name = computed(() => t(`phases.${props.phase.key}`))

const root = useTemplateRef<HTMLElement>('root')

async function reset(field: 'bpm' | 'popularity') {
  emit('reset', field)
  await nextTick()
  // The button goes away. On a phone, focusing the text field would bring the keyboard up.
  const to = field === 'bpm' && props.phone ? 'phase' : field
  root.value?.querySelector<HTMLElement>(`#${to}-${props.phase.key}`)?.focus()
}

const text = (event: Event) => (event.target as HTMLInputElement).value

function step(by: number) {
  const { min, max } = SET_LIMITS.share
  emit('share', String(Math.min(max, Math.max(min, (props.phase.shareValue ?? props.phase.weight) + by))))
}
</script>

<template>
  <li
    :id="`editor-${phase.key}`"
    ref="root"
    :data-phase="phase.key"
    class="flex min-w-0 flex-col gap-3 lg:glass-card lg:border-l-3"
    :class="phaseColor[phase.key].edge"
  >
    <div class="flex flex-wrap items-baseline justify-between gap-x-4">
      <h2 :id="`phase-name-${phase.key}`" class="text-17 font-strong tracking-title max-lg:sr-only">{{ name }}</h2>
      <span class="text-13 text-muted tabular-nums">{{ t('minutes', { n: phase.minutes }) }}</span>
    </div>
    <div :id="`phase-${phase.key}`" role="group" tabindex="-1" :aria-labelledby="`phase-name-${phase.key}`" class="flex flex-col gap-3">
      <div class="flex flex-col gap-1">
        <label :for="`share-${phase.key}`" class="font-strong">{{ t('create.share') }}</label>
        <div class="flex items-center gap-2">
          <StepButton :label="t('create.shareLess', { phase: name })" @click="step(-5)" />
          <input
            :id="`share-${phase.key}`"
            :value="phase.share"
            inputmode="numeric"
            autocomplete="off"
            :class="field"
            class="text-center tabular-nums"
            :aria-invalid="phase.shareValue === null || total !== null"
            :aria-describedby="phase.shareValue === null ? `share-${phase.key}-error` : total !== null ? 'shares-error' : undefined"
            @input="emit('share', text($event))"
          />
          <StepButton up :label="t('create.shareMore', { phase: name })" @click="step(5)" />
        </div>
        <span v-if="phase.shareValue === null" :id="`share-${phase.key}-error`" :class="fieldError">
          {{ t('create.shareError', SET_LIMITS.share) }}
        </span>
        <span v-else-if="total !== null" :class="fieldError">{{ t('create.totalError', { total }) }}</span>
      </div>
      <div class="flex flex-col gap-1">
        <label :for="`bpm-${phase.key}`" class="font-strong">{{ t('create.phaseBpm') }}</label>
        <input
          :id="`bpm-${phase.key}`"
          :value="phase.bpmText ?? t('create.range', phase.bpm!)"
          autocomplete="off"
          :class="field"
          class="tabular-nums"
          :aria-invalid="!phase.bpm"
          :aria-describedby="phase.bpm ? undefined : `bpm-${phase.key}-error`"
          @input="emit('bpm', text($event))"
        />
        <span v-if="!phase.bpm" :id="`bpm-${phase.key}-error`" :class="fieldError">
          {{ t('create.phaseBpmError', SET_LIMITS.phaseBpm) }}
        </span>
        <button
          v-if="phase.bpmText !== null"
          type="button"
          class="btn btn-line self-start"
          :data-reset="`bpm-${phase.key}`"
          :aria-label="t('create.resetBpm', { phase: name })"
          @click="reset('bpm')"
        >
          {{ t('create.reset') }}
        </button>
      </div>
      <div class="flex flex-col gap-1">
        <PopularitySlider
          :id="`popularity-${phase.key}`"
          :label="t('create.phasePopularity')"
          :model-value="phase.popularity"
          @update:model-value="(value) => emit('popularity', value!)"
        />
        <button
          v-if="phase.ownPopularity"
          type="button"
          class="btn btn-line self-start"
          :data-reset="`popularity-${phase.key}`"
          :aria-label="t('create.resetPopularity', { phase: name })"
          @click="reset('popularity')"
        >
          {{ t('create.reset') }}
        </button>
      </div>
    </div>
    <p v-if="phone && last" :id="`last-${phase.key}`" class="text-13">{{ t('create.lastPhase') }}</p>
    <button
      type="button"
      class="btn btn-line self-start"
      :aria-label="t('create.removeOf', { phase: name })"
      :aria-disabled="last"
      :aria-describedby="last ? (phone ? `last-${phase.key}` : 'last-phase') : undefined"
      @click="last || emit('remove')"
    >
      {{ t('create.removePhase') }}
    </button>
  </li>
</template>

<script setup lang="ts">
import { SET_LIMITS } from '@setcraft/shared'
import { computed, onBeforeUnmount, onMounted, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { phaseColor } from '../phases'
import { phaseSummary, type phaseForms } from '../tuning'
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
  /** Picked in the column of phases: its fields are on show. */
  selected: boolean
}>()
const emit = defineEmits<{
  share: [text: string]
  bpm: [text: string]
  popularity: [value: number]
  remove: []
}>()

const { t } = useI18n()
const name = computed(() => t(`phases.${props.phase.key}`))
const summary = computed(() => phaseSummary(t, props.phase))
const invalid = computed(() => props.phase.shareValue === null || !props.phase.bpm || props.total !== null)

// A desktop shows no summary: the fields closed on a narrower screen could not be opened there.
const fields = useTemplateRef<HTMLDetailsElement>('fields')
let desktop: MediaQueryList | undefined
const reopen = () => {
  if (desktop?.matches && props.selected) fields.value!.open = true
}
onMounted(() => {
  desktop = matchMedia('(min-width: 64rem)')
  desktop.addEventListener('change', reopen)
})
onBeforeUnmount(() => desktop?.removeEventListener('change', reopen))

const text = (event: Event) => (event.target as HTMLInputElement).value

function step(by: number) {
  const { min, max } = SET_LIMITS.share
  emit('share', String(Math.min(max, Math.max(min, (props.phase.shareValue ?? props.phase.weight) + by))))
}
</script>

<template>
  <li
    :id="`editor-${phase.key}`"
    :data-phase="phase.key"
    class="glass-card border-l-3"
    :class="phaseColor[phase.key].edge"
  >
    <div class="flex flex-wrap items-baseline justify-between gap-x-4">
      <h2 :id="`phase-name-${phase.key}`" class="text-17 font-strong tracking-title">{{ name }}</h2>
      <span class="text-13 text-muted tabular-nums">{{ t('minutes', { n: phase.minutes }) }}</span>
    </div>
    <details ref="fields" :open="selected">
      <summary class="min-h-11 cursor-pointer py-2.5 text-13 wrap-anywhere lg:hidden">
        {{ summary }}
        <span class="font-strong underline underline-offset-3">{{ t('create.adjust') }}</span>
        <span v-if="invalid" class="ml-2 font-strong text-danger">! {{ t('create.check') }}</span>
      </summary>
      <div role="group" :aria-labelledby="`phase-name-${phase.key}`" class="flex flex-col gap-3 pt-1">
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
        </div>
        <PopularitySlider
          :id="`popularity-${phase.key}`"
          :label="t('create.phasePopularity')"
          :model-value="phase.popularity"
          @update:model-value="(value) => emit('popularity', value!)"
        />
      </div>
    </details>
    <button
      type="button"
      class="btn btn-line self-start"
      :aria-label="t('create.removeOf', { phase: name })"
      :aria-disabled="last"
      :aria-describedby="last ? 'last-phase' : undefined"
      @click="last || emit('remove')"
    >
      {{ t('create.removePhase') }}
    </button>
  </li>
</template>

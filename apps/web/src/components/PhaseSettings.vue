<script setup lang="ts">
import { SET_LIMITS, type PhaseKey } from '@setcraft/shared'
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { phaseColor } from '../phases'
import { popularityWord, type phaseForms } from '../tuning'
import PhaseStrip from './PhaseStrip.vue'
import PopularitySlider from './PopularitySlider.vue'

type Phase = ReturnType<typeof phaseForms>[number] & { minutes: number }

const props = defineProps<{
  phases: Phase[]
  removed: PhaseKey[]
  /** What the shares add up to when it is not 100; null when there is nothing to say. */
  total: number | null
}>()
const emit = defineEmits<{
  share: [key: PhaseKey, text: string]
  bpm: [key: PhaseKey, text: string]
  popularity: [key: PhaseKey, value: number]
  remove: [key: PhaseKey]
  restore: [key: PhaseKey]
}>()

const { t } = useI18n()
const root = useTemplateRef<HTMLFieldSetElement>('root')
const last = computed(() => props.phases.length === 1)
const said = ref('')

const text = (event: Event) => (event.target as HTMLInputElement).value
const rangeText = (phase: Phase) => phase.bpmText ?? t('create.range', phase.bpm!)
const invalid = (phase: Phase) => phase.shareValue === null || !phase.bpm

async function remove(key: PhaseKey) {
  if (last.value) return
  emit('remove', key)
  said.value = t('create.removed', { phase: t(`phases.${key}`) })
  // The button goes away with the phase: the one that undoes it takes its place.
  await nextTick()
  root.value?.querySelector<HTMLElement>(`[data-restore="${key}"]`)?.focus()
}

async function restore(key: PhaseKey) {
  emit('restore', key)
  said.value = t('create.restored', { phase: t(`phases.${key}`) })
  await nextTick()
  root.value?.querySelector<HTMLElement>(`[data-phase="${key}"] summary`)?.focus()
}

/** Takes whoever sends the form to the first wrong field, opening what hides it. */
async function focusInvalid() {
  const field = root.value?.querySelector<HTMLInputElement>('input[aria-invalid="true"]')
  if (!field) return
  field.closest('details')!.open = true
  await nextTick()
  field.focus()
}
defineExpose({ focusInvalid })
</script>

<template>
  <fieldset ref="root" class="flex min-w-0 flex-col gap-3">
    <legend class="mb-3 text-xl font-semibold">{{ t('create.phases') }}</legend>
    <PhaseStrip :phases="phases" />
    <ul class="flex flex-col gap-2">
      <li
        v-for="phase in phases"
        :key="phase.key"
        :data-phase="phase.key"
        class="flex flex-col gap-1 rounded-xl border border-l-4 bg-deck px-4 py-3"
        :class="phaseColor[phase.key].border"
      >
        <div class="flex flex-wrap items-center justify-between gap-x-4">
          <h3 :id="`phase-name-${phase.key}`" class="font-semibold">{{ t(`phases.${phase.key}`) }}</h3>
          <div class="flex items-center gap-2">
            <span class="text-sm text-muted tabular-nums">{{ t('minutes', { n: phase.minutes }) }}</span>
            <button
              type="button"
              class="btn border-transparent text-muted"
              :aria-label="t('create.removeOf', { phase: t(`phases.${phase.key}`) })"
              :aria-disabled="last"
              :aria-describedby="last ? 'last-phase' : undefined"
              @click="remove(phase.key)"
            >
              {{ t('create.remove') }}
            </button>
          </div>
        </div>
        <details>
          <summary class="min-h-11 cursor-pointer py-2.5 text-sm wrap-anywhere">
            {{
              t('create.phaseSummary', {
                share: phase.shareValue ?? phase.share,
                bpm: phase.bpm ? t('create.range', phase.bpm) : phase.bpmText,
                popularity: t(`create.popularityWords.${popularityWord(phase.popularity)}`),
              })
            }}
            <span class="font-semibold text-neon">{{ t('create.adjust') }}</span>
            <span v-if="invalid(phase) || total !== null" class="ml-2 font-semibold text-down">! {{ t('create.check') }}</span>
          </summary>
          <div role="group" :aria-labelledby="`phase-name-${phase.key}`" class="flex flex-col gap-4 pt-1">
            <div class="flex flex-col gap-1">
              <label :for="`share-${phase.key}`" class="text-[0.9375rem] font-semibold">{{ t('create.share') }}</label>
              <input
                :id="`share-${phase.key}`"
                :value="phase.share"
                inputmode="numeric"
                autocomplete="off"
                class="min-h-11 w-full rounded-lg border border-line bg-booth px-3 aria-invalid:border-2 aria-invalid:border-down"
                :aria-invalid="phase.shareValue === null || total !== null"
                :aria-describedby="phase.shareValue === null ? `share-${phase.key}-error` : total !== null ? 'shares-error' : undefined"
                @input="emit('share', phase.key, text($event))"
              />
              <span v-if="phase.shareValue === null" :id="`share-${phase.key}-error`" class="text-sm font-medium text-down">
                {{ t('create.shareError', SET_LIMITS.share) }}
              </span>
              <span v-else-if="total !== null" class="text-sm font-medium text-down">{{ t('create.totalError', { total }) }}</span>
            </div>
            <div class="flex flex-col gap-1">
              <label :for="`bpm-${phase.key}`" class="text-[0.9375rem] font-semibold">{{ t('create.phaseBpm') }}</label>
              <input
                :id="`bpm-${phase.key}`"
                :value="rangeText(phase)"
                autocomplete="off"
                class="min-h-11 w-full rounded-lg border border-line bg-booth px-3 tabular-nums aria-invalid:border-2 aria-invalid:border-down"
                :aria-invalid="!phase.bpm"
                :aria-describedby="phase.bpm ? undefined : `bpm-${phase.key}-error`"
                @input="emit('bpm', phase.key, text($event))"
              />
              <span v-if="!phase.bpm" :id="`bpm-${phase.key}-error`" class="text-sm font-medium text-down">
                {{ t('create.phaseBpmError', SET_LIMITS.phaseBpm) }}
              </span>
            </div>
            <PopularitySlider
              :id="`popularity-${phase.key}`"
              :label="t('create.phasePopularity')"
              :model-value="phase.popularity"
              @update:model-value="(value) => emit('popularity', phase.key, value!)"
            />
          </div>
        </details>
      </li>
    </ul>
    <p v-if="last" id="last-phase" class="text-sm text-muted">{{ t('create.lastPhase') }}</p>
    <!-- Always there, so that what appears in them is announced. -->
    <p id="shares-error" aria-live="polite" class="text-sm font-medium text-down" :class="{ 'sr-only': total === null }">
      {{ total === null ? '' : t('create.totalError', { total }) }}
    </p>
    <p aria-live="polite" class="text-sm text-muted" :class="{ 'sr-only': !said }">{{ said }}</p>
    <div v-if="removed.length" class="flex flex-wrap gap-2">
      <button v-for="key in removed" :key="key" type="button" class="btn" :data-restore="key" @click="restore(key)">
        {{ t('create.restore', { phase: t(`phases.${key}`) }) }}
      </button>
    </div>
  </fieldset>
</template>

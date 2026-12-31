<script setup lang="ts">
import type { PhaseKey } from '@setcraft/shared'
import { useI18n } from 'vue-i18n'
import { phaseColor } from '../phases'
import { phaseSummary, type phaseForms } from '../tuning'

/** The phases in a column, sized by their minutes, and the ones taken out. Below 64rem, a row each, with its BPM. */
const props = defineProps<{
  phases: (ReturnType<typeof phaseForms>[number] & { minutes: number })[]
  removed: PhaseKey[]
  total: number | null
  open: string
  /** Each one opens a sheet. */
  phone: boolean
}>()
const emit = defineEmits<{ open: [key: PhaseKey]; restore: [key: PhaseKey] }>()

const { t } = useI18n()
const invalid = (phase: (typeof props.phases)[number]) => phase.shareValue === null || !phase.bpm || props.total !== null
</script>

<template>
  <ul class="flex flex-1 flex-col gap-1 lg:min-h-0">
    <li
      v-for="phase in phases"
      :key="phase.key"
      :data-morph="`ph-${phase.key}`"
      class="glass-card relative min-h-11.5 flex-row flex-wrap content-center items-center justify-between gap-x-2 gap-y-0 rounded-row border-l-3 px-3 py-1 lg:min-h-13"
      :class="phaseColor[phase.key].edge"
      :style="{ flex: `${phase.minutes} 0 auto` }"
    >
      <span class="min-w-0 text-15 font-strong wrap-anywhere max-lg:mr-auto lg:text-13">{{ t(`phases.${phase.key}`) }}</span>
      <span v-if="phase.bpm" class="text-13 text-muted tabular-nums lg:hidden">{{ t('create.range', phase.bpm) }} BPM</span>
      <span class="text-17 font-heavy tabular-nums max-lg:min-w-14 max-lg:text-right">{{ t('minutes', { n: phase.minutes }) }}</span>
      <span v-if="invalid(phase)" :id="`check-${phase.key}`" class="w-full text-12 font-strong text-danger">
        ! {{ t('create.check') }}
      </span>
      <button
        type="button"
        class="absolute inset-0 rounded-row aria-expanded:inset-ring-3 aria-expanded:inset-ring-ink focus-visible:-outline-offset-3"
        :data-tape="phase.key"
        :aria-label="t('create.adjustOf', { phase: t(`phases.${phase.key}`), summary: phaseSummary(t, phase) })"
        :aria-expanded="open === phase.key"
        :aria-haspopup="phone ? 'dialog' : undefined"
        :aria-controls="`editor-${phase.key}`"
        :aria-describedby="invalid(phase) ? `check-${phase.key}` : undefined"
        @click="emit('open', phase.key)"
      />
    </li>
  </ul>
  <div v-if="removed.length" class="flex flex-wrap gap-2">
    <button v-for="key in removed" :key="key" type="button" class="btn btn-line" :data-restore="key" @click="emit('restore', key)">
      {{ t('create.restore', { phase: t(`phases.${key}`) }) }}
    </button>
  </div>
</template>

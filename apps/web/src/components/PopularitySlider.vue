<script setup lang="ts">
import { SET_LIMITS } from '@setcraft/shared'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { popularityWord } from '../tuning'

defineProps<{ id: string; label: string }>()
const value = defineModel<number>({ required: true })

const { t } = useI18n()
const word = computed(() => popularityWord(value.value))
const scale = [
  { word: 'low', key: 'create.littleKnown' },
  { word: 'mid', key: 'create.midKnown' },
  { word: 'high', key: 'create.veryKnown' },
]
</script>

<template>
  <div class="flex flex-col gap-1">
    <label :for="id" class="font-strong">{{ label }}</label>
    <input
      :id="id"
      type="range"
      class="slider"
      :style="{ '--p': value / 100 }"
      :min="SET_LIMITS.popularity.min"
      :max="SET_LIMITS.popularity.max"
      :value="value"
      :aria-valuetext="t(`create.popularityWords.${word}`)"
      @input="value = Number(($event.target as HTMLInputElement).value)"
    />
    <span class="flex justify-between gap-4 text-12 text-muted" aria-hidden="true">
      <span v-for="step in scale" :key="step.word" :class="{ 'font-heavy text-ink': step.word === word }">{{ t(step.key) }}</span>
    </span>
  </div>
</template>

<script setup lang="ts">
import { SET_LIMITS } from '@setcraft/shared'
import { useI18n } from 'vue-i18n'
import { popularityWord } from '../tuning'

defineProps<{ id: string; label: string }>()
const value = defineModel<number>({ required: true })

const { t } = useI18n()
</script>

<template>
  <div class="flex flex-col gap-1">
    <label :for="id" class="text-[0.9375rem] font-semibold">{{ label }}</label>
    <input
      :id="id"
      type="range"
      class="min-h-11 w-full accent-neon"
      :min="SET_LIMITS.popularity.min"
      :max="SET_LIMITS.popularity.max"
      :value="value"
      :aria-valuetext="t(`create.popularityWords.${popularityWord(value)}`)"
      @input="value = Number(($event.target as HTMLInputElement).value)"
    />
    <span class="flex justify-between gap-4 text-[0.8125rem] text-muted" aria-hidden="true">
      <span>{{ t('create.littleKnown') }}</span>
      <span class="text-right">{{ t('create.veryKnown') }}</span>
    </span>
  </div>
</template>

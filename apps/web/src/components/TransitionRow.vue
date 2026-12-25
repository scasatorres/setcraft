<script setup lang="ts">
import type { Transition } from '@setcraft/shared'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps<{ transition: Transition }>()

const { t, locale } = useI18n()

const percent = computed(() => {
  const value = props.transition.percent
  if (value === null) return null
  return new Intl.NumberFormat(locale.value, {
    style: 'percent',
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
    signDisplay: 'exceptZero',
  }).format(value / 100)
})

const text = computed(() => {
  const { from, to, warnings } = props.transition
  const parts = warnings.map((warning) => t(`set.warnings.${warning}`))
  if (percent.value === null) return [t('set.unchecked'), ...parts].join('. ')
  const change = t(from && to ? 'set.change' : 'set.changeBpm', {
    percent: percent.value,
    ideal: warnings.includes('bpm') ? ` ${t('set.ideal')}` : '',
    from,
    to,
  })
  return parts.length ? `${parts.join('. ')}: ${change}` : change
})

/** Where the mark falls on a pitch fader of ±6 %. */
const mark = computed(() => 33.5 + (Math.max(-6, Math.min(6, props.transition.percent ?? 0)) / 6) * 30)
</script>

<template>
  <div
    class="flex items-center gap-x-3 border-l-4 py-1 pl-4 text-[0.8125rem]"
    :class="transition.warnings.length ? 'border-warn bg-warn/10 py-1.5 font-semibold text-warn' : 'border-edge text-muted'"
  >
    <svg v-if="percent !== null" aria-hidden="true" viewBox="0 0 72 12" class="h-3 w-18 shrink-0">
      <path d="M1 6H71M6 2v8M21 3v6M36 0v12M51 3v6M66 2v8" stroke="currentColor" stroke-width="1" opacity=".55" />
      <rect :x="mark" y="0" width="5" height="12" rx="1" fill="currentColor" />
    </svg>
    <span class="min-w-0"><span v-if="transition.warnings.length" aria-hidden="true">! </span>{{ text }}</span>
  </div>
</template>

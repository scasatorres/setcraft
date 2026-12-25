<script setup lang="ts">
import type { SetDetail } from '@setcraft/shared'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { CURVE, curve } from '../curve'
import { phaseColor } from '../phases'
import PhaseLegend from './PhaseLegend.vue'

const props = defineProps<{ phases: SetDetail['phases']; bpm: number }>()

const { t } = useI18n()

const drawn = computed(() => curve(props.phases, props.bpm))

/** The same the drawing shows, in words. */
const description = computed(() => {
  const { energy, bpm, phases, warnings, gaps, noBpm, noEnergy } = drawn.value
  const byPhase = phases.map((phase) =>
    phase.energy === null
      ? t('set.curve.phaseUnknown', { phase: t(`phases.${phase.key}`) })
      : `${t(`phases.${phase.key}`)} ${phase.energy}`,
  )
  return [
    t('set.curve.label'),
    ...(energy
      ? [t('set.curve.energy', energy), t('set.curve.byPhase', { phases: byPhase.join(', ') })]
      : [t('set.curve.noEnergyAtAll')]),
    bpm ? t('set.curve.bpm', bpm) : t('set.curve.noBpmAtAll'),
    ...(warnings ? [t('set.withWarning', warnings)] : []),
    ...(gaps ? [t('set.curve.gaps', gaps)] : []),
    ...(noBpm ? [t('set.curve.noBpm', noBpm)] : []),
    ...(noEnergy ? [t('set.curve.noEnergy', noEnergy)] : []),
  ]
    .map((sentence) => `${sentence}.`)
    .join(' ')
})
</script>

<template>
  <figure class="flex flex-col gap-2">
    <div class="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2">
      <svg
        :viewBox="`0 0 ${CURVE.width} ${CURVE.height}`"
        preserveAspectRatio="none"
        role="img"
        :aria-label="description"
        class="block h-32 w-full"
      >
        <rect
          v-for="bar in drawn.bars"
          :key="bar.position"
          data-curve="bar"
          :class="phaseColor[bar.phase].svg"
          opacity=".72"
          :x="bar.x"
          :y="bar.y"
          :width="bar.width"
          :height="bar.height"
        />
        <rect
          v-for="box in drawn.boxes"
          :key="box.position"
          data-curve="box"
          class="fill-none stroke-muted"
          stroke-dasharray="3 3"
          vector-effect="non-scaling-stroke"
          :x="box.x"
          :y="box.y"
          :width="box.width"
          :height="box.height"
        />
        <polyline
          v-for="points in drawn.lines"
          :key="points"
          class="fill-none stroke-ink"
          stroke-width="2"
          stroke-linejoin="round"
          vector-effect="non-scaling-stroke"
          :points="points"
        />
      </svg>
      <div aria-hidden="true" class="flex flex-col justify-between text-right text-xs text-muted tabular-nums">
        <span>{{ bpm + drawn.range }}</span>
        <span>{{ bpm }} BPM</span>
        <span>{{ bpm - drawn.range }}</span>
      </div>
      <div aria-hidden="true" class="grid h-4 auto-cols-[minmax(0,1fr)] grid-flow-col text-xs leading-4 font-extrabold text-warn">
        <span v-for="item in drawn.marks" :key="item.position" data-curve="mark" class="flex min-w-0 justify-center px-[0.25px]">
          <!-- Narrowed to its column, not shrunk: in a long set a column is a few pixels. -->
          <svg v-if="item.mark" viewBox="0 0 8 12" preserveAspectRatio="none" class="h-3 w-full max-w-2 fill-current">
            <text x="4" y="10" text-anchor="middle">{{ item.mark }}</text>
          </svg>
        </span>
      </div>
    </div>
    <figcaption class="flex flex-col gap-2">
      <div class="flex flex-wrap gap-x-4 gap-y-1 text-[0.8125rem] text-muted">
        <span>{{ t('set.curve.bars') }}</span>
        <span>{{ t('set.curve.line') }}</span>
        <span>{{ t('set.curve.warningMark') }}</span>
        <span>{{ t('set.curve.gapMark') }}</span>
      </div>
      <PhaseLegend :phases="phases" />
    </figcaption>
  </figure>
</template>

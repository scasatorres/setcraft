<script setup lang="ts">
import type { SetDetail } from '@setcraft/shared'
import { useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { placeOf, step, type TrackEntry } from '../entries'
import AppDialog from './AppDialog.vue'
import SpotifyLogo from './SpotifyLogo.vue'

/** What can be done with a track. Whoever uses it closes it. */
const props = defineProps<{ entry: TrackEntry | undefined; phases: SetDetail['phases'] }>()

const emit = defineEmits<{
  correct: []
  move: [direction: -1 | 1]
  toPhase: []
  remove: []
  ban: []
}>()

const { t } = useI18n()
const dialog = useTemplateRef('dialog')

/** At the end of a phase, the step says which one it goes into. */
function stepLabel(direction: -1 | 1) {
  const to = step(props.phases, props.entry!.id, direction)
  if (!to || to.phase === placeOf(props.phases, props.entry!.id).phase) return t(direction < 0 ? 'set.edit.up' : 'set.edit.down')
  return t(direction < 0 ? 'set.edit.upTo' : 'set.edit.downTo', { phase: t(`phases.${props.phases[to.phase]!.key}`) })
}

defineExpose({ open: () => dialog.value?.open(), close: () => dialog.value?.close() })
</script>

<template>
  <AppDialog ref="dialog" :title="entry?.title ?? ''">
    <template v-if="entry">
      <SpotifyLogo />
      <p class="text-13 text-muted wrap-anywhere">
        {{ [entry.artists.join(', '), entry.bpm !== null && `${Math.round(entry.bpm)} BPM`, entry.camelot].filter(Boolean).join(', ') }}
      </p>
      <ul class="flex flex-col gap-1.5">
        <li>
          <button type="button" class="btn btn-line w-full" :aria-disabled="!step(phases, entry.id, -1)" @click="emit('move', -1)">
            {{ stepLabel(-1) }}
          </button>
        </li>
        <li>
          <button type="button" class="btn btn-line w-full" :aria-disabled="!step(phases, entry.id, 1)" @click="emit('move', 1)">
            {{ stepLabel(1) }}
          </button>
        </li>
        <li v-if="phases.length > 1">
          <button type="button" class="btn btn-line w-full" data-to-phase @click="emit('toPhase')">
            {{ t('set.edit.toPhase.open') }}
          </button>
        </li>
        <li>
          <button type="button" class="btn btn-line w-full" data-correct @click="emit('correct')">
            {{ t('set.correct.open') }}
          </button>
        </li>
        <li class="mt-1.5 border-t border-hair pt-3">
          <button type="button" class="btn btn-danger w-full" @click="emit('remove')">
            {{ t('set.edit.removeHere') }}
          </button>
        </li>
        <li>
          <button type="button" class="btn btn-danger w-full" data-ban @click="emit('ban')">
            {{ t('set.ban.open') }}
          </button>
        </li>
      </ul>
    </template>
  </AppDialog>
</template>

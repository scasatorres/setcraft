<script setup lang="ts">
import type { SetDetail } from '@setcraft/shared'
import { useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { step, type TrackEntry } from '../entries'
import AppDialog from './AppDialog.vue'

/** What can be done with a track. Whoever uses it closes it. */
defineProps<{ entry: TrackEntry | undefined; phases: SetDetail['phases'] }>()

const emit = defineEmits<{
  alternatives: []
  correct: []
  move: [direction: -1 | 1]
  remove: []
  ban: []
}>()

const { t } = useI18n()
const dialog = useTemplateRef('dialog')

defineExpose({ open: () => dialog.value?.open(), close: () => dialog.value?.close() })
</script>

<template>
  <AppDialog ref="dialog" :title="entry?.title ?? ''">
    <template v-if="entry">
      <p class="text-sm text-muted wrap-anywhere">
        {{ [entry.artists.join(', '), entry.bpm !== null && `${Math.round(entry.bpm)} BPM`, entry.camelot].filter(Boolean).join(', ') }}
      </p>
      <ul class="flex flex-col gap-1.5">
        <li>
          <button type="button" class="btn w-full justify-start" @click="emit('alternatives')">
            {{ t('set.alternatives.ask') }}
          </button>
        </li>
        <li>
          <button type="button" class="btn w-full justify-start" data-correct @click="emit('correct')">
            {{ t('set.correct.open') }}
          </button>
        </li>
        <li>
          <button type="button" class="btn w-full justify-start" :aria-disabled="!step(phases, entry.id, -1)" @click="emit('move', -1)">
            {{ t('set.edit.up') }}
          </button>
        </li>
        <li>
          <button type="button" class="btn w-full justify-start" :aria-disabled="!step(phases, entry.id, 1)" @click="emit('move', 1)">
            {{ t('set.edit.down') }}
          </button>
        </li>
        <li>
          <button type="button" class="btn btn-danger w-full justify-start" @click="emit('remove')">
            {{ t('set.edit.removeHere') }}
          </button>
        </li>
        <li>
          <button type="button" class="btn btn-danger w-full justify-start" data-ban @click="emit('ban')">
            {{ t('set.ban.open') }}
          </button>
        </li>
      </ul>
    </template>
  </AppDialog>
</template>

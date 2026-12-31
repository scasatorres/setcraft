<script setup lang="ts">
import type { SetDetail } from '@setcraft/shared'
import { computed, ref, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { placeOf, type Place, type TrackEntry } from '../entries'
import AppDialog from './AppDialog.vue'

/** Moving a track to the start or the end of another phase. */
const emit = defineEmits<{ confirm: [id: string, place: Place] }>()

const { t } = useI18n()
const id = useId()
const dialog = useTemplateRef('dialog')
const moving = ref<{ entry: TrackEntry; phases: SetDetail['phases'] } | null>(null)
const phase = ref(0)
const where = ref<'start' | 'end'>('start')

const others = computed(() => {
  const { entry, phases } = moving.value!
  const own = placeOf(phases, entry.id).phase
  return phases.flatMap(({ key, entries }, index) =>
    index === own ? [] : [{ index, key, songs: entries.filter((e) => e.type === 'track').length }],
  )
})

function open(entry: TrackEntry, phases: SetDetail['phases']) {
  moving.value = { entry, phases }
  phase.value = others.value[0]!.index
  where.value = 'start'
  dialog.value?.open()
}

function confirm() {
  const { entry, phases } = moving.value!
  dialog.value?.close()
  emit('confirm', entry.id, { phase: phase.value, index: where.value === 'start' ? 0 : phases[phase.value]!.entries.length })
}

defineExpose({ open })
</script>

<template>
  <AppDialog ref="dialog" :title="moving ? t('set.edit.toPhase.title', { title: moving.entry.title }) : ''">
    <form v-if="moving" class="flex flex-col gap-4" @submit.prevent="confirm">
      <fieldset class="flex flex-col gap-1">
        <legend class="text-13 font-strong">{{ t('set.edit.toPhase.phase') }}</legend>
        <label v-for="other in others" :key="other.index" class="flex min-h-11 cursor-pointer items-center gap-3">
          <input v-model="phase" type="radio" name="phase" :value="other.index" class="size-5 shrink-0 accent-ink" />
          <span class="min-w-0 flex-1">{{ t(`phases.${other.key}`) }}</span>
          <span class="text-13 text-muted">{{ t('set.tracks', other.songs) }}</span>
        </label>
      </fieldset>
      <div class="flex flex-col gap-1">
        <label :for="`${id}-position`" class="text-13 font-strong">{{ t('set.edit.toPhase.position') }}</label>
        <select :id="`${id}-position`" v-model="where" name="position" class="h-11 w-full [-webkit-appearance:menulist-button] rounded-lg border border-line bg-surface px-3">
          <option value="start">{{ t('set.edit.toPhase.start') }}</option>
          <option value="end">{{ t('set.edit.toPhase.end') }}</option>
        </select>
      </div>
      <div class="flex flex-wrap gap-2">
        <button type="submit" class="btn btn-primary">{{ t('set.edit.toPhase.confirm') }}</button>
        <button type="button" class="btn btn-line" @click="dialog?.close()">{{ t('set.edit.toPhase.cancel') }}</button>
      </div>
    </form>
  </AppDialog>
</template>

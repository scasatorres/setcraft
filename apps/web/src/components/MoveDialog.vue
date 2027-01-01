<script setup lang="ts">
import type { SetDetail } from '@setcraft/shared'
import { computed, ref, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { placeOf, type Place, type TrackEntry } from '../entries'
import AppDialog from './AppDialog.vue'
import SpotifyLogo from './SpotifyLogo.vue'

// The phases as they are now: "Deshacer" can change them with the dialog open.
const props = defineProps<{ phases: SetDetail['phases'] }>()
/** Moving a track to the start or the end of another phase. */
const emit = defineEmits<{ confirm: [id: string, place: Place] }>()

const { t } = useI18n()
const id = useId()
const dialog = useTemplateRef('dialog')
const moving = ref<TrackEntry | null>(null)
const chosen = ref(0)
const where = ref<'start' | 'end'>('start')

// It can leave the set afterwards: removed, banned or replaced.
const present = computed(() => props.phases.some((p) => p.entries.some((entry) => entry.id === moving.value?.id)))

const others = computed(() => {
  const own = placeOf(props.phases, moving.value!.id).phase
  return props.phases.flatMap(({ key, entries }, index) =>
    index === own ? [] : [{ index, key, songs: entries.filter((e) => e.type === 'track').length }],
  )
})

// The chosen one, unless the track is in it by now.
const phase = computed({
  get: () => (others.value.some((other) => other.index === chosen.value) ? chosen.value : others.value[0]!.index),
  set: (index) => (chosen.value = index),
})

function open(entry: TrackEntry) {
  moving.value = entry
  chosen.value = others.value[0]!.index
  where.value = 'start'
  dialog.value?.open()
}

function confirm() {
  const place = { phase: phase.value, index: where.value === 'start' ? 0 : props.phases[phase.value]!.entries.length }
  dialog.value?.close()
  emit('confirm', moving.value!.id, place)
}

defineExpose({ open })
</script>

<template>
  <AppDialog ref="dialog" :title="moving ? t('set.edit.toPhase.title', { title: moving.title }) : ''">
    <form v-if="moving && present" class="flex flex-col gap-4" @submit.prevent="confirm">
      <SpotifyLogo />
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

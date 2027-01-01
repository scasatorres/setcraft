<script setup lang="ts">
import { CAMELOT_KEYS, TRACK_BPM, type CorrectEntry, type SetEntry } from '@setcraft/shared'
import { computed, nextTick, ref, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import AppDialog from './AppDialog.vue'
import SpotifyLogo from './SpotifyLogo.vue'

export type Written = Pick<CorrectEntry, 'bpm' | 'camelot'>
type Track = Extract<SetEntry, { type: 'track' }>

/** Both null: back to the original data. */
const emit = defineEmits<{ save: [entryId: string, written: Written] }>()

const { t, locale } = useI18n()
const id = useId()
const dialog = useTemplateRef('dialog')
const bpmField = useTemplateRef<HTMLInputElement>('bpmField')

const track = ref<Track | null>(null)
const bpm = ref('')
const camelot = ref('')
const error = ref<'invalid' | 'nothing' | null>(null)

const original = computed(() => track.value?.correction?.original ?? track.value)
const originalText = computed(() => {
  if (!original.value) return ''
  const { bpm, camelot } = original.value
  const parts = [bpm !== null && `${bpm.toLocaleString(locale.value)} BPM`, camelot].filter(Boolean)
  return t('set.correct.original', { data: parts.join(', ') || t('set.correct.noData') })
})

function open(entry: Track) {
  track.value = entry
  bpm.value = entry.correction?.bpm?.toLocaleString(locale.value) ?? ''
  camelot.value = entry.correction?.camelot ?? ''
  error.value = null
  dialog.value?.open()
}
defineExpose({ open })

/** A decimal comma or point, with or without the unit. Undefined if it is not a BPM. */
function parse(text: string) {
  const written = text.trim().replace(/\s*bpm$/i, '').replace(',', '.')
  if (!written) return null
  if (!/^\d+(\.\d+)?$/.test(written)) return undefined
  const value = Number(written)
  return value >= TRACK_BPM.min && value <= TRACK_BPM.max ? value : undefined
}

function send(written: Written) {
  dialog.value?.close()
  emit('save', track.value!.id, written)
}

async function save() {
  const value = parse(bpm.value)
  if (value === undefined) error.value = 'invalid'
  else if (value === null && !camelot.value && !track.value!.correction) error.value = 'nothing'
  else return send({ bpm: value, camelot: camelot.value || null })
  // Once the message is there, to be read with the field.
  await nextTick()
  bpmField.value?.focus()
}
</script>

<template>
  <AppDialog ref="dialog" :title="t('set.correct.open')">
    <form v-if="track" class="flex flex-col gap-4" novalidate @submit.prevent="save">
      <SpotifyLogo />
      <p class="text-13 text-muted wrap-anywhere">
        {{ t('set.correct.text', { title: track.title, artists: track.artists.join(', ') }) }}
      </p>
      <p class="text-13 text-muted tabular-nums">{{ originalText }}</p>
      <div class="flex flex-col gap-1">
        <label :for="`${id}-bpm`" class="font-strong">{{ t('set.correct.bpm') }}</label>
        <input
          :id="`${id}-bpm`"
          ref="bpmField"
          v-model="bpm"
          name="bpm"
          type="text"
          inputmode="decimal"
          autocomplete="off"
          class="min-h-11 w-full rounded-lg border border-line bg-canvas px-3 aria-invalid:border-danger"
          :aria-invalid="!!error"
          :aria-describedby="error ? `${id}-hint ${id}-error` : `${id}-hint`"
        />
        <p :id="`${id}-hint`" class="text-13 text-muted">{{ t('set.correct.bpmHint') }}</p>
        <p v-if="error" :id="`${id}-error`" role="alert" class="text-13 text-danger">
          {{ t(`set.correct.${error}`, { ...TRACK_BPM }) }}
        </p>
      </div>
      <div class="flex flex-col gap-1">
        <label :for="`${id}-key`" class="font-strong">{{ t('set.correct.camelot') }}</label>
        <select :id="`${id}-key`" v-model="camelot" name="camelot" class="h-11 w-full [-webkit-appearance:menulist-button] rounded-lg border border-line bg-canvas px-3">
          <option value="">
            {{ original?.camelot ? t('set.correct.originalKey', { camelot: original.camelot }) : t('set.correct.noKey') }}
          </option>
          <option v-for="key in CAMELOT_KEYS" :key="key" :value="key">{{ key }}</option>
        </select>
      </div>
      <div class="flex flex-wrap gap-2">
        <button type="submit" class="btn btn-primary">{{ t('set.correct.save') }}</button>
        <button type="button" class="btn btn-line" @click="dialog?.close()">{{ t('set.correct.cancel') }}</button>
        <button v-if="track.correction" type="button" class="btn" data-restore @click="send({ bpm: null, camelot: null })">
          {{ t('set.correct.restore') }}
        </button>
      </div>
    </form>
  </AppDialog>
</template>

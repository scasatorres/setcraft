<script setup lang="ts">
import { ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import type { TrackEntry } from '../entries'
import AppDialog from './AppDialog.vue'
import SpotifyLogo from './SpotifyLogo.vue'

/** Banning a track or one of its artists. Whoever uses it closes it on confirm. */
const emit = defineEmits<{ confirm: [track: TrackEntry, artistId: string] }>()

const { t } = useI18n()
const dialog = useTemplateRef('dialog')
/** The track the dialog is about. */
const banning = ref<TrackEntry | null>(null)
/** `''` for the track, or the ID of one of its artists. */
const banChoice = ref('')

function open(track: TrackEntry) {
  banning.value = track
  banChoice.value = ''
  dialog.value?.open()
}

defineExpose({ open, close: () => dialog.value?.close() })
</script>

<template>
  <AppDialog ref="dialog" :title="t('set.ban.title')">
    <template v-if="banning">
      <SpotifyLogo />
      <p>{{ t('set.ban.text') }}</p>
      <fieldset class="flex flex-col gap-1">
        <legend class="sr-only">{{ t('set.ban.what') }}</legend>
        <label class="flex min-h-11 cursor-pointer items-center gap-3">
          <input v-model="banChoice" type="radio" name="ban" value="" class="size-5 shrink-0 accent-solid" />
          <span class="min-w-0 wrap-anywhere">{{ t('set.ban.track', { title: banning.title }) }}</span>
        </label>
        <label
          v-for="(artistId, i) in banning.artistIds"
          :key="artistId"
          class="flex min-h-11 cursor-pointer items-center gap-3"
        >
          <input v-model="banChoice" type="radio" name="ban" :value="artistId" class="size-5 shrink-0 accent-solid" />
          <span class="min-w-0 wrap-anywhere">{{ t('set.ban.artist', { name: banning.artists[i] }) }}</span>
        </label>
      </fieldset>
      <div class="flex flex-wrap gap-2">
        <button type="button" class="btn btn-danger-solid" data-confirm @click="emit('confirm', banning, banChoice)">
          {{ t('set.ban.confirm') }}
        </button>
        <button type="button" class="btn btn-line" @click="dialog?.close()">{{ t('set.ban.cancel') }}</button>
      </div>
    </template>
  </AppDialog>
</template>

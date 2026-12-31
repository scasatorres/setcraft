<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { LocationQueryRaw } from 'vue-router'
import type { GapEntry } from '../entries'

/** A place of the set that no track filled. */
defineProps<{
  entry: GapEntry
  /** How long each song of the set lasts. */
  minutes: number
  allowRepeated: boolean | undefined
  /** To make another set from the settings of this one. */
  settings: LocationQueryRaw
  editing: boolean
}>()

const emit = defineEmits<{ alternatives: []; mustHave: []; remove: [] }>()

const { t, locale } = useI18n()
</script>

<template>
  <div class="flex min-w-0 flex-col gap-2 rounded-row border-2 border-dashed border-line p-3 wrap-anywhere">
    <strong>{{ t('set.gap.title', { n: minutes.toLocaleString(locale) }) }}</strong>
    <p class="text-13">{{ t(`set.gap.${entry.reason === 'used' && allowRepeated ? 'usedHere' : entry.reason}`, { from: entry.bpmFrom, to: entry.bpmTo }) }}</p>
    <div class="flex flex-wrap gap-2">
      <button
        type="button"
        data-action="alternatives"
        class="btn"
        aria-haspopup="dialog"
        :aria-disabled="editing"
        @click="emit('alternatives')"
      >
        {{ t('set.gap.candidates') }}
      </button>
      <button
        type="button"
        data-action="must-have"
        class="btn"
        aria-haspopup="dialog"
        :aria-disabled="editing"
        @click="emit('mustHave')"
      >
        {{ t('set.mustHave.open') }}
      </button>
      <RouterLink
        :to="{ path: '/crear', query: settings }"
        class="btn"
      >{{ t('set.gap.change') }}
      </RouterLink>
      <button
        type="button"
        data-action="remove"
        class="btn btn-danger"
        :aria-disabled="editing"
        @click="emit('remove')"
      >
        {{ t('set.edit.removeGap') }}
      </button>
    </div>
  </div>
</template>

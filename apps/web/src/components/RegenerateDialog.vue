<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import AppDialog from './AppDialog.vue'

/** Confirms making the set again. Whoever uses it closes it on confirm. */
const props = defineProps<{ tracks: number; pinned: number; gaps: number }>()

const emit = defineEmits<{ confirm: [] }>()

const { t } = useI18n()
const dialog = useTemplateRef('dialog')

/** What the confirmation says, sentence by sentence: the template would glue them. */
const text = computed(() => {
  const changing = props.tracks - props.pinned
  return [
    changing && t('set.regenerate.changes', changing),
    props.pinned && t('set.regenerate.keeps', props.pinned),
    props.gaps && t('set.regenerate.gaps'),
    t('set.regenerate.text'),
  ]
    .filter(Boolean)
    .join(' ')
})

defineExpose({ open: () => dialog.value?.open(), close: () => dialog.value?.close() })
</script>

<template>
  <AppDialog ref="dialog" :title="t('set.regenerate.title')">
    <p>{{ text }}</p>
    <div class="flex flex-wrap gap-2">
      <button type="button" class="btn btn-primary" data-confirm @click="emit('confirm')">{{ t('set.regenerate.confirm') }}</button>
      <button type="button" class="btn btn-line" @click="dialog?.close()">{{ t('set.regenerate.cancel') }}</button>
    </div>
  </AppDialog>
</template>

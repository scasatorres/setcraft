<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import AppDialog from './AppDialog.vue'

/** Confirms making the set again. Whoever uses it closes it on confirm. */
const props = defineProps<{ tracks: number; pinned: number; mustHaves: number; gaps: number }>()

const emit = defineEmits<{ confirm: [] }>()

const { t } = useI18n()
const dialog = useTemplateRef('dialog')

/** Those that stay, the pinned ones and the must-haves each counted apart. */
function stay() {
  const { pinned, mustHaves } = props
  if (!mustHaves) return pinned && t('set.regenerate.keeps', pinned)
  if (!pinned) return t('set.regenerate.keepsMustHaves', mustHaves)
  return t('set.regenerate.keepsBoth', {
    pinned: t('set.regenerate.pinnedCount', pinned),
    mustHaves: t('set.regenerate.mustHaveCount', mustHaves),
  })
}

/** What the confirmation says, sentence by sentence: the template would glue them. */
const text = computed(() => {
  const changing = props.tracks - props.pinned - props.mustHaves
  return [
    changing && t('set.regenerate.changes', changing),
    stay(),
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

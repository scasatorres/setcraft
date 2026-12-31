<script setup lang="ts">
import { renameSetSchema, type SetDetail } from '@setcraft/shared'
import { nextTick, onUnmounted, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useSetsStore } from '../stores/sets'
import AppDialog from './AppDialog.vue'
import AppNotice from './AppNotice.vue'

const props = defineProps<{ set: SetDetail }>()

const emit = defineEmits<{ renamed: [name: string]; expired: []; missing: [] }>()

const { t } = useI18n()
const store = useSetsStore()

const dialog = useTemplateRef('dialog')
const nameField = useTemplateRef<HTMLInputElement>('nameField')
const name = ref('')
const invalidName = ref(false)
/** A change that was asked for and not answered yet. */
const pending = ref(false)
const renameFailed = ref(false)

// An answer that arrives after leaving must not move whoever is elsewhere.
let here = true
onUnmounted(() => (here = false))

function open() {
  name.value = props.set.name
  invalidName.value = renameFailed.value = false
  dialog.value?.open()
}

async function rename() {
  if (pending.value) return
  const input = renameSetSchema.safeParse({ name: name.value })
  invalidName.value = !input.success
  if (!input.success) {
    // Once the message is there, to be read with the field.
    await nextTick()
    return nameField.value?.focus()
  }
  const asked = props.set
  pending.value = true
  renameFailed.value = false
  const result = await store.rename(asked.id, input.data.name)
  pending.value = false
  if (result === 'failed') {
    renameFailed.value = true
    return
  }
  // The set may have been read again meanwhile.
  if (result === 'done') emit('renamed', input.data.name)
  if (!here) return
  dialog.value?.close()
  if (result === 'expired') return emit('expired')
  if (result === 'missing') emit('missing')
}

defineExpose({ open })
</script>

<template>
  <AppDialog ref="dialog" :title="t('set.rename.open')" :busy="pending">
    <form class="flex flex-col gap-4" novalidate @submit.prevent="rename">
      <div class="flex flex-col gap-1">
        <label for="set-name" class="font-strong">{{ t('set.rename.label') }}</label>
        <input
          id="set-name"
          ref="nameField"
          v-model="name"
          type="text"
          autocomplete="off"
          autofocus
          class="min-h-11 w-full rounded-lg border border-line bg-canvas px-3 aria-invalid:border-danger"
          :readonly="pending"
          :aria-invalid="invalidName"
          :aria-describedby="invalidName ? 'set-name-error' : undefined"
        />
        <p v-if="invalidName" id="set-name-error" role="alert" class="text-13 text-danger">{{ t('set.rename.invalid') }}</p>
      </div>
      <AppNotice v-if="renameFailed" kind="error" :title="t('set.rename.failed.title')" :text="t('set.rename.failed.text')" />
      <div class="flex flex-wrap gap-2">
        <button type="submit" class="btn btn-primary" :aria-disabled="pending">{{ t('set.rename.confirm') }}</button>
        <button type="button" class="btn btn-line" :aria-disabled="pending" @click="pending || dialog?.close()">
          {{ t('set.rename.cancel') }}
        </button>
      </div>
    </form>
  </AppDialog>
</template>

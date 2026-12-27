<script setup lang="ts">
import type { SetDetail } from '@setcraft/shared'
import { onUnmounted, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { useSetsStore } from '../stores/sets'
import { useToastsStore } from '../stores/toasts'
import AppDialog from './AppDialog.vue'
import AppNotice from './AppNotice.vue'

const props = defineProps<{ set: SetDetail }>()

const { t } = useI18n()
const router = useRouter()
const store = useSetsStore()
const toasts = useToastsStore()

const dialog = useTemplateRef('dialog')
/** A change that was asked for and not answered yet. */
const pending = ref(false)
const deleteFailed = ref(false)

// An answer that arrives after leaving must not move whoever is elsewhere.
let here = true
onUnmounted(() => (here = false))

function open() {
  deleteFailed.value = false
  dialog.value?.open()
}

async function remove() {
  if (pending.value) return
  pending.value = true
  deleteFailed.value = false
  const result = await store.remove(props.set.id)
  pending.value = false
  if (result === 'failed') {
    deleteFailed.value = true
    return
  }
  if (!here) return
  dialog.value?.close()
  // Only for the list that is reached from here: one already shown has nothing to focus.
  if (result === 'done') {
    store.removed = true
    toasts.notify({ kind: 'done', text: t('set.delete.done', { name: props.set.name }) })
  }
  // Without going back to a set that is gone.
  await (result === 'expired' ? router.push('/entrar') : router.replace('/'))
}

defineExpose({ open })
</script>

<template>
  <AppDialog ref="dialog" :title="t('set.delete.title', { name: set.name })" :busy="pending">
    <p>{{ t('set.delete.text') }}</p>
    <AppNotice v-if="deleteFailed" kind="error" :title="t('set.delete.failed.title')" :text="t('set.delete.failed.text')" />
    <div class="flex flex-wrap gap-2">
      <button
        type="button"
        class="btn btn-danger-solid"
        :aria-disabled="pending"
        @click="remove"
      >
        {{ t('set.delete.confirm') }}
      </button>
      <button type="button" class="btn btn-line" :aria-disabled="pending" @click="pending || dialog?.close()">
        {{ t('set.delete.cancel') }}
      </button>
    </div>
  </AppDialog>
</template>

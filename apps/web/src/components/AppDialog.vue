<script setup lang="ts">
import { useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

/** A modal sheet. While `busy` it cannot be dismissed. */
const props = defineProps<{ title: string; busy?: boolean }>()

const { t } = useI18n()
const titleId = useId()
const dialog = useTemplateRef<HTMLDialogElement>('dialog')

const open = () => dialog.value?.showModal()
const close = () => dialog.value?.close()
defineExpose({ open, close })

function cancel(event: Event) {
  if (props.busy) event.preventDefault()
}
</script>

<template>
  <dialog
    ref="dialog"
    :aria-labelledby="titleId"
    class="mx-auto mt-auto mb-0 max-h-[85dvh] w-full max-w-full overscroll-contain rounded-t-2xl border border-line bg-deck px-4 py-5 text-ink backdrop:bg-black/75 md:my-auto md:max-w-[30rem] md:rounded-xl motion-safe:open:animate-rise"
    @cancel="cancel"
  >
    <div class="flex flex-col gap-4">
      <div class="flex items-center justify-between gap-2">
        <h2 :id="titleId" class="text-xl font-semibold wrap-anywhere">{{ title }}</h2>
        <button
          type="button"
          class="btn border-transparent px-0 text-muted"
          :aria-label="t('dialog.close')"
          :aria-disabled="busy"
          @click="busy || close()"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>
      <slot />
    </div>
  </dialog>
</template>

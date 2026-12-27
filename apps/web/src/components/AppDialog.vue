<script setup lang="ts">
import { onBeforeUnmount, onMounted, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useBackdropClose } from './useBackdropClose'

/** A modal sheet. While `busy` it cannot be dismissed. */
const props = defineProps<{ title: string; busy?: boolean }>()

const { t } = useI18n()
const titleId = useId()
const dialog = useTemplateRef<HTMLDialogElement>('dialog')

const open = () => dialog.value?.showModal()
const close = () => dialog.value?.close()
defineExpose({ open, close })

const dismiss = () => props.busy || close()
const backdrop = useBackdropClose(dismiss)

function cancel(event: Event) {
  if (props.busy) event.preventDefault()
}

// Chrome stops honouring a cancelled `cancel` when Escape is repeated: the key itself is
// stopped. On the document, since the focus falls to it when the pressed button goes away.
function keydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && props.busy && dialog.value?.open) event.preventDefault()
}
onMounted(() => document.addEventListener('keydown', keydown, true))
onBeforeUnmount(() => document.removeEventListener('keydown', keydown, true))
</script>

<template>
  <dialog
    ref="dialog"
    :aria-labelledby="titleId"
    :closedby="busy ? 'none' : undefined"
    class="glass-strip mx-auto mt-auto mb-0 max-h-[85dvh] w-full max-w-full overscroll-contain rounded-t-sheet p-0 text-ink shadow-float backdrop:bg-scrim md:my-auto md:w-104 md:rounded-sheet motion-safe:open:animate-rise"
    @cancel="cancel"
    @pointerdown="backdrop.down"
    @click="backdrop.click"
  >
    <div class="flex flex-col gap-4 p-5">
      <div class="flex items-start justify-between gap-2">
        <h2 :id="titleId" class="min-w-0 self-center text-20 font-strong tracking-title wrap-anywhere">{{ title }}</h2>
        <button
          type="button"
          class="btn btn-line w-11 shrink-0 px-0"
          :aria-label="t('dialog.close')"
          :data-tip="t('dialog.close')"
          :aria-disabled="busy"
          @click="dismiss"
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

<script setup lang="ts">
import { onBeforeUnmount, onMounted, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { enter } from '../enter'
import { useToastsStore } from '../stores/toasts'
import { useBackdropClose } from './useBackdropClose'

/** A modal sheet. While `busy` it cannot be dismissed. */
const props = defineProps<{ title: string; busy?: boolean }>()

const { t } = useI18n()
const titleId = useId()
const dialog = useTemplateRef<HTMLDialogElement>('dialog')
const panel = useTemplateRef<HTMLDivElement>('panel')

// Notifications go inside the open modal: behind it they are not seen, and are inert.
const toasts = useToastsStore()
let under: HTMLElement | null = null
function open() {
  if (!dialog.value || dialog.value.open) return
  under = toasts.host
  dialog.value.showModal()
  // What it holds follows the sheet in.
  for (const child of panel.value!.children) enter(child, 90)
  toasts.host = dialog.value
}
function release() {
  if (toasts.host === dialog.value) toasts.host = under?.closest('dialog[open]') ? under : null
}
// The `close` event comes late: by then it may be open again.
const closed = () => dialog.value?.open || release()
// The dialog is gone by the second click of a double one, which would press whatever was under it.
function swallowSecondClick() {
  const stop = (event: MouseEvent) => {
    if (event.detail < 2) return
    event.preventDefault()
    event.stopPropagation()
  }
  // Aborted, not removed by hand: the timer can outlive the page, as it does the test environment.
  const listening = new AbortController()
  window.addEventListener('click', stop, { capture: true, signal: listening.signal })
  setTimeout(() => listening.abort(), 500)
}
function close() {
  if (dialog.value?.open) swallowSecondClick()
  dialog.value?.close()
  release()
}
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
onBeforeUnmount(() => {
  document.removeEventListener('keydown', keydown, true)
  release()
})
</script>

<template>
  <dialog
    ref="dialog"
    :aria-labelledby="titleId"
    :closedby="busy ? 'none' : undefined"
    class="mx-auto mt-auto mb-0 max-h-[85dvh] w-full max-w-full overflow-visible bg-transparent p-0 text-ink backdrop:bg-scrim md:my-auto md:w-104 motion-safe:open:animate-rise-dialog"
    @cancel="cancel"
    @close="closed"
    @pointerdown="backdrop.down"
    @click="backdrop.click"
  >
    <!-- The glass goes here: on the dialog it would hold a fixed notification within its
         box. -->
    <div ref="panel" class="glass-strip flex max-h-[85dvh] flex-col gap-4 overflow-y-auto overscroll-contain rounded-t-sheet p-5 pb-[max(var(--sp-20),env(safe-area-inset-bottom))] shadow-float md:rounded-sheet">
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

<script setup lang="ts">
import { nextTick, onBeforeUnmount, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { enter } from '../enter'
import { useToastsStore } from '../stores/toasts'
import { useBackdropClose } from './useBackdropClose'

/**
 * Below 64rem (`phone`) what it holds goes into a modal sheet at the bottom of the screen; wider, it
 * stays as part of the page. The dialog covers the screen and only its panel is drawn, so that a notification,
 * which would be inert outside a modal, can be shown inside it at its usual place.
 */
const props = defineProps<{
  phone: boolean
  title: string
  /** Always as tall as a sheet may be, for what fills it as one types; the others take their content's. */
  tall?: boolean
}>()
/** The sheet is closed, however it was. */
const emit = defineEmits<{ close: [] }>()

const { t } = useI18n()
const toasts = useToastsStore()
const titleId = useId()
const sheet = useTemplateRef<HTMLDialogElement>('sheet')
const heading = useTemplateRef<HTMLHeadingElement>('heading')
const content = useTemplateRef<HTMLDivElement>('content')
const panel = useTemplateRef<HTMLDivElement>('panel')

/**
 * The height stays as it was on opening, so that what comes later never moves the title and the button
 * to close: it scrolls inside. Set from script: the served HTML carries no style attributes.
 */
function lock() {
  const box = panel.value!
  const top = content.value!.scrollTop
  box.style.height = ''
  if (!props.tall) box.style.height = `${box.offsetHeight}px`
  content.value!.scrollTop = top
}

/** An error or a notice that has just come up may be below what the locked height shows. */
const notices = '.text-danger, [role="alert"], [role="status"]'
const watcher = new MutationObserver((changes) => {
  for (const node of changes.flatMap((change) => [...change.addedNodes])) {
    if (!(node instanceof Element)) continue
    const notice = node.matches(notices) ? node : node.querySelector(notices)
    notice?.scrollIntoView?.({ block: 'nearest' })
  }
})

/** What was pressed to open it, to give the focus back. */
let from: HTMLElement | null = null
let shown = false

async function show(trigger: HTMLElement | null) {
  if (!props.phone) return
  from = trigger
  if (!shown) {
    shown = true
    sheet.value!.showModal()
    // What it holds follows the sheet in. Another control in an open sheet does not come in again.
    for (const child of panel.value!.children) enter(child, 90)
    toasts.host = sheet.value
  }
  await nextTick()
  content.value!.scrollTop = 0
  lock()
  watcher.observe(content.value!, { childList: true, subtree: true })
  window.addEventListener('resize', lock)
  heading.value!.focus({ preventScroll: true })
}

/** Without `back` the focus is for whoever closes it. */
function close(back = true) {
  if (!shown) return
  shown = false
  watcher.disconnect()
  window.removeEventListener('resize', lock)
  toasts.host = null
  sheet.value?.close()
  emit('close')
  if (back) from?.focus({ preventScroll: true })
}

/** The `close` of a dialog comes late: by then the sheet may be open again. */
function closed() {
  if (!sheet.value?.open) close()
}

defineExpose({ show, close })
const backdrop = useBackdropClose(close)

// Wider, there is no sheet: the dialog goes away.
watch(
  () => props.phone,
  () => close(false),
  { flush: 'pre' },
)
onBeforeUnmount(() => close(false))
</script>

<template>
  <div class="contents">
    <dialog
      ref="sheet"
      :aria-labelledby="phone ? titleId : undefined"
      class="fixed inset-0 m-0 size-full max-h-none max-w-none flex-col justify-end border-0 bg-transparent p-0 text-ink backdrop:bg-scrim open:flex"
      @cancel.prevent="close()"
      @close="closed"
      @pointerdown="backdrop.down"
      @click="backdrop.click"
    >
      <div
        ref="panel"
        class="glass-strip mx-auto flex max-h-[min(72dvh,34rem)] w-full flex-col rounded-t-sheet shadow-float motion-safe:animate-rise [@media(max-height:34rem)]:max-h-[calc(100dvh-var(--sp-8))]"
        :class="tall && 'h-[min(72dvh,34rem)] [@media(max-height:34rem)]:h-[calc(100dvh-var(--sp-8))]'"
      >
        <div class="flex items-start justify-between gap-2 px-5 pt-5 pb-2">
          <h2 :id="titleId" ref="heading" tabindex="-1" class="min-w-0 self-center text-20 font-strong tracking-title wrap-anywhere">{{ title }}</h2>
          <button type="button" class="btn btn-line w-11 shrink-0 px-0" data-sheet-close :aria-label="t('dialog.close')" @click="close()">
            <svg aria-hidden="true" viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <!-- Only this scrolls: the title and the button to close stay. -->
        <div ref="content" class="min-h-0 overflow-y-auto overscroll-contain px-5 pt-2 pb-[max(var(--sp-20),env(safe-area-inset-bottom))]" />
      </div>
    </dialog>
    <!-- Moved, not drawn again: what was typed or searched stays when the window crosses the breakpoint. -->
    <Teleport :to="content" :disabled="!phone || !content">
      <slot />
    </Teleport>
  </div>
</template>

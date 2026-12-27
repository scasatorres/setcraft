<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue'

/**
 * The one label of the app for buttons that are only a drawing: any element with `data-tip`
 * gets it under the mouse or the keyboard focus, never under a finger. It repeats the
 * accessible name, so screen readers skip it. `data-tip-side="right"` puts it beside.
 */
const tip = useTemplateRef<HTMLDivElement>('tip')
const text = ref('')
let anchor: HTMLElement | null = null

function hide() {
  if (!anchor) return
  anchor = null
  text.value = ''
  tip.value?.hidePopover?.()
}

async function show(target: HTMLElement) {
  if (target === anchor) return
  // Closed and opened again, to sit above a dialog opened since.
  hide()
  anchor = target
  text.value = target.dataset.tip!
  await nextTick()
  const box = tip.value
  if (!box || anchor !== target) return
  // In the top layer: above the glass, which would hide a label drawn by CSS.
  box.showPopover?.()
  const at = target.getBoundingClientRect()
  const gap = 8
  const beside = target.dataset.tipSide === 'right'
  const left = beside ? at.right + gap : at.left + (at.width - box.offsetWidth) / 2
  let top = beside ? at.top + (at.height - box.offsetHeight) / 2 : at.bottom + gap
  if (top + box.offsetHeight > window.innerHeight) top = at.top - box.offsetHeight - gap
  box.style.left = `${Math.max(gap, Math.min(left, window.innerWidth - box.offsetWidth - gap))}px`
  box.style.top = `${top}px`
}

const holder = (event: Event) => (event.target as Element).closest?.<HTMLElement>('[data-tip]')

function over(event: PointerEvent) {
  if (event.pointerType !== 'mouse') return
  const target = holder(event)
  if (target) void show(target)
  else hide()
}

function focused(event: FocusEvent) {
  const target = holder(event)
  if (target?.matches(':focus-visible')) void show(target)
  else hide()
}

function out(event: PointerEvent) {
  // Out of the window: no other element will say it.
  if (!event.relatedTarget) hide()
}

const listeners = { pointerover: over, pointerout: out, focusin: focused, focusout: hide, pointerdown: hide, click: hide, keydown: hide, scroll: hide }
onMounted(() => {
  for (const [type, listener] of Object.entries(listeners)) document.addEventListener(type, listener as (event: Event) => void, true)
})
onBeforeUnmount(() => {
  for (const [type, listener] of Object.entries(listeners)) document.removeEventListener(type, listener as (event: Event) => void, true)
})
</script>

<template>
  <div
    ref="tip"
    popover="manual"
    aria-hidden="true"
    data-tooltip
    class="pointer-events-none fixed inset-auto m-0 overflow-visible rounded-lg border-0 bg-solid px-2 py-1 text-12 leading-tight font-strong whitespace-nowrap text-on-solid"
  >
    {{ text }}
  </div>
</template>

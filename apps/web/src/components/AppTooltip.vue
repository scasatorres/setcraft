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
  // A dialog still coming in has not put its buttons in place yet: the X it focuses.
  const entry = target.closest('dialog')?.getAnimations?.() ?? []
  await Promise.allSettled(entry.map((animation) => animation.finished))
  if (anchor !== target) return
  // In the top layer: above the glass, which would hide a label drawn by CSS.
  tip.value?.showPopover?.()
  place()
}

function place() {
  const box = tip.value
  const target = anchor
  if (!box || !target) return
  const at = target.getBoundingClientRect()
  const gap = 8
  const beside = target.dataset.tipSide === 'right'
  const left = beside ? at.right + gap : at.left + (at.width - box.offsetWidth) / 2
  let top = beside ? at.top + (at.height - box.offsetHeight) / 2 : at.bottom + gap
  if (top + box.offsetHeight > window.innerHeight) top = at.top - box.offsetHeight - gap
  box.style.left = `${Math.max(gap, Math.min(left, window.innerWidth - box.offsetWidth - gap))}px`
  box.style.top = `${top}px`
}

const keyboardHeld = () => !!anchor && anchor === document.activeElement && anchor.matches(':focus-visible')

const holder = (event: Event) => (event.target as Element).closest?.<HTMLElement>('[data-tip]')

function over(event: PointerEvent) {
  if (event.pointerType !== 'mouse') return
  const target = holder(event)
  if (target) void show(target)
  // A dialog that opens under a resting mouse is not the mouse leaving the focused button.
  else if (!keyboardHeld()) hide()
}

function focused(event: FocusEvent) {
  const target = holder(event)
  // A sheet focuses its cross when it opens: after a tap (`focusRing.ts`) that is not the keyboard.
  const byPointer = document.documentElement.hasAttribute('data-pointer')
  if (!byPointer && target?.matches(':focus-visible')) void show(target)
  else hide()
}

// Focusing by keyboard what is off the screen scrolls to it: the label goes along.
function scrolled() {
  if (keyboardHeld()) place()
  else hide()
}

function out(event: PointerEvent) {
  // Out of the window: no other element will say it.
  if (!event.relatedTarget) hide()
}

const listeners = { pointerover: over, pointerout: out, focusin: focused, focusout: hide, pointerdown: hide, click: hide, keydown: hide, scroll: scrolled }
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

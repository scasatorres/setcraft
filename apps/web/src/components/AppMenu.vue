<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { useSessionStore } from '../stores/session'
import AppNav from './AppNav.vue'
import { useBackdropClose } from './useBackdropClose'

const { t } = useI18n()
const route = useRoute()
const session = useSessionStore()
const button = useTemplateRef<HTMLButtonElement>('button')
const dialog = useTemplateRef<HTMLDialogElement>('dialog')
const shown = ref(false)

// The number of accounts to add is behind the button: it says so.
const waiting = computed(() => (session.role === 'owner' ? session.waiting : 0))

async function open() {
  shown.value = true
  await nextTick()
  dialog.value?.showModal()
  const menu = dialog.value
  ;(menu?.querySelector<HTMLElement>('[aria-current="page"]') ?? menu?.querySelector<HTMLElement>('a'))?.focus()
}

const close = () => dialog.value?.close()
const backdrop = useBackdropClose(close)
watch(() => route.fullPath, close)

// From 48rem the button is hidden, and an open menu with it: unseen, yet blocking the page.
const wide = window.matchMedia('(min-width: 48rem)')
const widened = () => wide.matches && close()
onMounted(() => wide.addEventListener('change', widened))
onBeforeUnmount(() => wide.removeEventListener('change', widened))

// Also by Escape: the browser says `close` whatever closed it.
function closed() {
  shown.value = false
  if (!wide.matches) return button.value?.focus()
  // The sections are in the header now.
  const header = button.value?.closest('header')
  ;(header?.querySelector<HTMLElement>(':scope > nav [aria-current="page"]') ?? header?.querySelector<HTMLElement>(':scope > nav a'))?.focus()
}

function keydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    return close()
  }
  if (event.key !== 'Tab') return
  // A modal dialog still lets Tab out to the browser: the focus goes round instead.
  const controls = [...dialog.value!.querySelectorAll<HTMLElement>('button, a[href]')]
  // -1 is the panel itself, where a click on its empty part leaves the focus.
  const at = controls.indexOf(document.activeElement as HTMLElement)
  if (event.shiftKey ? at > 0 : at >= 0 && at < controls.length - 1) return
  event.preventDefault()
  ;(event.shiftKey ? controls.at(-1) : controls[0])?.focus()
}
</script>

<template>
  <div>
    <button
      ref="button"
      type="button"
      class="btn btn-line relative w-11 px-0"
      aria-haspopup="dialog"
      :aria-expanded="shown"
      :aria-label="waiting ? `${t('nav.menu')}, ${t('nav.waiting', waiting)}` : t('nav.menu')"
      :data-tip="t('nav.menu')"
      @click="open"
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
        <path d="M4 7h16M4 12h16M4 17h16" />
      </svg>
      <span v-if="waiting" data-dot class="absolute top-1.5 right-1.5 size-2.5 rounded-full bg-on-warn ring-2 ring-warn" />
    </button>
    <dialog
      ref="dialog"
      :aria-label="t('nav.menu')"
      class="glass-strip mr-0 ml-auto h-dvh max-h-none w-80 max-w-[86vw] rounded-l-sheet p-0 text-ink backdrop:bg-scrim motion-safe:open:animate-slide"
      @close="closed"
      @keydown="keydown"
      @pointerdown="backdrop.down"
      @click="backdrop.click"
    >
      <!-- Focusable, so that a click on its empty part keeps the focus, and the keys, inside. -->
      <div v-if="shown" tabindex="-1" class="flex min-h-full flex-col gap-4 px-3 pt-2 pb-6 outline-none">
        <div class="flex items-center justify-between gap-2">
          <span class="pl-4 text-17 font-heavy tracking-display">setcraft</span>
          <button type="button" class="btn btn-line w-11 px-0" :aria-label="t('nav.closeMenu')" :data-tip="t('nav.closeMenu')" @click="close">
            <svg aria-hidden="true" viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <!-- Also the section already open closes the menu. -->
        <AppNav rows @click="close" />
      </div>
    </dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue'
import { useToastsStore } from '../stores/toasts'

/** How long every notification stays, but the one of an operation under way. */
const LIFE = 5000
/** How far up it has to be dragged to leave. */
const SWIPE = 24

const toasts = useToastsStore()
const zone = useTemplateRef<HTMLDivElement>('zone')
const current = computed(() => toasts.current)
const shown = computed(() =>
  current.value ?? (toasts.progress && { id: 0, kind: 'progress' as const, ...toasts.progress, short: undefined, detail: undefined, action: undefined }),
)
const card = () => zone.value?.querySelector<HTMLElement>('[data-toast]:not([inert])') ?? null

// The time stops while the pointer is over it, while it is held and while it has the focus.
const holds = new Set<'over' | 'press' | 'focus'>()
let timer: ReturnType<typeof setTimeout> | undefined
let left = LIFE
let since = 0
function start() {
  since = Date.now()
  timer = setTimeout(() => toasts.dismiss(current.value?.id), left)
}
function hold(why: 'over' | 'press' | 'focus', on: boolean) {
  if (!current.value) return
  if (on) {
    if (!holds.size) {
      clearTimeout(timer)
      left -= Date.now() - since
    }
    holds.add(why)
  } else if (holds.delete(why) && !holds.size) start()
}

/** Where the focus was before coming in, to give it back. */
let before: HTMLElement | null = null
function focusin(event: FocusEvent) {
  const from = event.relatedTarget as HTMLElement | null
  if (!from?.closest('[data-toasts]')) before = from
  // Focus put there for who uses a pointer does not stop the time: it would never leave.
  if ((event.target as Element).matches(':focus-visible')) hold('focus', true)
}
function focusout(event: FocusEvent) {
  const to = event.relatedTarget as Node | null
  if (!to || !(event.currentTarget as Node).contains(to)) hold('focus', false)
}

function giveFocusBack() {
  if (before?.isConnected && before !== document.body) return before.focus({ preventScroll: true })
  const title = document.querySelector<HTMLElement>('main h1') ?? document.querySelector<HTMLElement>('main')
  if (!title) return
  if (!title.hasAttribute('tabindex')) title.tabIndex = -1
  title.focus({ preventScroll: true })
}

/** Keeps what is focused from ending up under the notification: see `--below-toast` in style.css. */
function makeRoom(element: HTMLElement | null) {
  const root = document.documentElement.style
  if (!element) return root.removeProperty('--below-toast')
  const bottom = zone.value!.offsetTop + element.offsetHeight
  root.setProperty('--below-toast', `${bottom + 8}px`)
  const focused = document.activeElement
  if (!focused?.closest('main') || focused.closest('dialog')) return
  const at = focused.getBoundingClientRect()
  if (at.height && at.top < bottom) focused.scrollIntoView?.({ block: 'nearest' })
}

// Before the page changes: the one leaving may still hold the focus.
watch(
  () => shown.value?.id,
  () => {
    clearTimeout(timer)
    holds.clear()
    from = null
    left = LIFE
    if (card()?.contains(document.activeElement)) giveFocusBack()
  },
  { flush: 'pre' },
)
watch(
  () => shown.value?.id,
  async () => {
    if (current.value) start()
    await nextTick()
    const element = card()
    const { focus } = current.value ?? {}
    if (focus) {
      const action = focus === 'action' ? element?.querySelector<HTMLElement>('[data-toast-action]') : null
      ;(action ?? element)?.focus({ preventScroll: true })
    }
    makeRoom(element)
  },
  { flush: 'post', immediate: true },
)

/** Where the finger or the mouse went down, while it is held. */
let from: number | null = null
function down(event: PointerEvent) {
  if (!current.value) return
  hold('press', true)
  from = event.clientY
  if (!(event.target as Element).closest('[data-toast-action]')) (event.currentTarget as Element).setPointerCapture?.(event.pointerId)
}
function move(event: PointerEvent) {
  if (from !== null) (event.currentTarget as HTMLElement).style.translate = `0 ${Math.min(0, event.clientY - from)}px`
}
// Heard on the window: what was pressed on its action may be let go anywhere, with no click.
function up(event: PointerEvent) {
  const element = card()
  if (from === null || !element) return
  const by = event.clientY - from
  from = null
  if (event.type === 'pointerup' && by < -SWIPE) {
    // A mouse let go on the action still clicks it: that click is not for it.
    element.dataset.swiped = ''
    // It leaves from where the finger let go of it.
    element.style.translate = `0 ${by - SWIPE}px`
    return toasts.dismiss(current.value?.id)
  }
  element.style.translate = ''
  hold('press', false)
}
const over = (event: PointerEvent, on: boolean) => event.pointerType === 'mouse' && hold('over', on)

function act() {
  const { id, action } = current.value ?? {}
  if (action && action.run?.() !== false) toasts.dismiss(id)
}
// Added by hand, before those of the action: a Vue listener here would make Vue skip the one
// below when both see the click within the same millisecond.
function swallow(event: Event) {
  if (!(event.target as Element).closest('[data-swiped]')) return
  event.preventDefault()
  event.stopPropagation()
}

/** Escape takes it away, unless something else is using the key: a dialog, a menu, a move or a search. */
function escape(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented || !current.value) return
  const target = event.target as HTMLInputElement
  if (target.type === 'search' && target.value) return
  if (document.querySelector('dialog[open]')) return
  event.preventDefault()
  toasts.dismiss(current.value.id)
}

// On the window: after whatever else listens to the key.
const onWindow = { keydown: escape, pointerup: up, pointercancel: up }
onMounted(() => {
  zone.value!.addEventListener('click', swallow, true)
  for (const [type, listener] of Object.entries(onWindow)) window.addEventListener(type, listener as (event: Event) => void)
})
onBeforeUnmount(() => {
  for (const [type, listener] of Object.entries(onWindow)) window.removeEventListener(type, listener as (event: Event) => void)
  clearTimeout(timer)
  makeRoom(null)
})

const inert = (element: Element) => ((element as HTMLElement).inert = true)
const actionClass = 'btn shrink-0 bg-on-solid text-13 text-solid focus-visible:outline-on-solid focus-visible:-outline-offset-4'
</script>

<template>
  <Teleport :to="toasts.host ?? 'body'" :disabled="!toasts.host">
    <!-- Always there, so that what comes is announced. -->
    <div
      ref="zone"
      data-toasts
      role="status"
      aria-live="polite"
      class="pointer-events-none fixed inset-x-0 top-[calc(0.5rem+env(safe-area-inset-top))] z-40 grid justify-items-center px-2 lg:top-0.5"
    >
      <Transition name="toast" @before-leave="inert">
        <div
          v-if="shown"
          :key="shown.id"
          data-toast
          tabindex="-1"
          :role="shown.kind === 'error' ? 'alert' : undefined"
          class="pointer-events-auto col-start-1 row-start-1 flex min-h-13 w-full max-w-lg touch-none items-center gap-2.5 rounded-card bg-solid py-1 pr-1 pl-4 text-on-solid shadow-float select-none lg:w-[min(32rem,100vw_-_42rem)]"
          @focusin="focusin"
          @focusout="focusout"
          @pointerenter="over($event, true)"
          @pointerleave="over($event, false)"
          @pointerdown="down"
          @pointermove="move"
        >
          <span v-if="shown.kind === 'progress'" aria-hidden="true" class="size-4.5 shrink-0 motion-safe:animate-spin rounded-full border-3 border-current border-r-transparent" />
          <span v-else-if="shown.kind !== 'done'" aria-hidden="true" class="grid size-5 shrink-0 place-items-center rounded-full bg-alert text-on-alert">
            <svg viewBox="0 0 24 24" class="size-3.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M12 7v6M12 17h.01" /></svg>
          </span>
          <svg v-else aria-hidden="true" viewBox="0 0 24 24" class="size-5 shrink-0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
          <div class="flex min-w-0 flex-1 flex-col gap-0.5 py-1.5 text-13 leading-tight wrap-anywhere">
            <strong v-if="shown.title" class="font-strong">{{ shown.title }}</strong>
            <p :class="shown.title ? '' : 'font-strong'">
              <template v-if="shown.short">
                <span class="max-[75rem]:hidden">{{ shown.text }}</span><span class="min-[75rem]:hidden">{{ shown.short }}</span>
              </template>
              <template v-else>{{ shown.text }}</template>
              <span v-if="shown.detail" class="sr-only">{{ ` ${shown.detail}` }}</span>
            </p>
          </div>
          <RouterLink v-if="shown.action?.to" :to="shown.action.to" draggable="false" data-toast-action :class="actionClass" @click="act">
            {{ shown.action.label }}
          </RouterLink>
          <button
            v-else-if="shown.action"
            type="button"
            data-toast-action
            :class="[actionClass, shown.action.undo && 'max-lg:w-11 max-lg:px-0']"
            :aria-label="shown.action.label"
            @click="act"
          >
            <svg v-if="shown.action.undo" aria-hidden="true" viewBox="0 0 24 24" class="size-5 lg:hidden" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M9 7 4 12l5 5M4 12h10a6 6 0 0 1 6 6" />
            </svg>
            <span :class="shown.action.undo && 'max-lg:hidden'">{{ shown.action.label }}</span>
          </button>
        </div>
      </Transition>
    </div>
  </Teleport>
</template>

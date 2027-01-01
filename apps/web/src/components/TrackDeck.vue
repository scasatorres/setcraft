<script setup lang="ts">
import { onMounted, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useToastsStore } from '../stores/toasts'
import { slideIn, useSwipe, type Side } from '../useSwipe'

/**
 * On a phone, the open song with its neighbours peeking at both sides: swiped to change, or with
 * two buttons that only show on focus. Off, it is just what it holds, so that nothing is mounted
 * again when the window changes.
 */
const props = defineProps<{
  on: boolean
  position: number
  total: number
  hasPrevious: boolean
  hasNext: boolean
  /** The side it comes from, after a change of song. */
  from: Side | null
}>()

/** `button` is false for a swipe. */
const emit = defineEmits<{ step: [by: Side, button: boolean]; close: [] }>()

const { t } = useI18n()
const strip = useTemplateRef<HTMLElement>('strip')

const { dx, on: swipe } = useSwipe({
  enabled: () => props.on,
  can: (by) => (by < 0 ? props.hasPrevious : props.hasNext),
  go: (by) => emit('step', by, false),
})

const toasts = useToastsStore()

/** The keys of the card, also on the buttons outside it. */
function onKey(event: KeyboardEvent) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  if (event.key === 'Escape') {
    if (toasts.current) return
    emit('close')
  } else if (event.key === 'ArrowLeft') emit('step', -1, true)
  else if (event.key === 'ArrowRight') emit('step', 1, true)
  else return
  event.preventDefault()
}

onMounted(() => {
  if (props.on && props.from) slideIn(strip.value, props.from)
})

const step =
  'btn btn-primary pointer-events-none absolute bottom-2 z-1 opacity-0 disabled:opacity-0 focus-visible:pointer-events-auto focus-visible:opacity-100'
</script>

<template>
  <!-- Clipped, not hidden: focusing what is still sliding in must not scroll the deck sideways. -->
  <div
    :class="on ? 'relative min-w-0 touch-pan-y touch-pinch-zoom overflow-clip px-5 py-1' : 'contents'"
    :data-deck="on || undefined"
    :role="on ? 'group' : undefined"
    :aria-roledescription="on ? t('set.deck.role') : undefined"
    :aria-label="on ? t('set.deck.label', { n: position, total }) : undefined"
    v-on="on ? swipe : {}"
  >
    <div
      ref="strip"
      :class="on ? ['relative', !dx && 'transition-transform duration-(--dur-320) ease-spring'] : 'contents'"
      :style="on && dx ? { transform: `translateX(${dx}px)` } : undefined"
    >
      <div v-if="on && hasPrevious" data-deck-side="previous" aria-hidden="true" inert class="absolute inset-y-0 right-full mr-2 flex w-full flex-col overflow-hidden">
        <slot name="previous" />
      </div>
      <slot />
      <div v-if="on && hasNext" data-deck-side="next" aria-hidden="true" inert class="absolute inset-y-0 left-full ml-2 flex w-full flex-col overflow-hidden">
        <slot name="next" />
      </div>
    </div>
    <template v-if="on">
      <button type="button" data-deck-step="-1" :class="[step, 'left-2']" :disabled="!hasPrevious" @click="emit('step', -1, true)" @keydown="onKey">
        {{ t('set.deck.previous') }}
      </button>
      <button type="button" data-deck-step="1" :class="[step, 'right-2']" :disabled="!hasNext" @click="emit('step', 1, true)" @keydown="onKey">
        {{ t('set.deck.next') }}
      </button>
    </template>
  </div>
</template>

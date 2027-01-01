<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, useId, useTemplateRef, watch } from 'vue'
import AppDialog from './AppDialog.vue'
import SpotifyLogo from './SpotifyLogo.vue'
import type { SetMenuItem } from './setMenu'

/**
 * What can be done with a set: a sheet, or hung under `anchor` when there is one.
 * A link is followed; anything else is asked for with `choose`. Either way it closes.
 */
const props = defineProps<{ title: string; items: SetMenuItem[]; anchor: HTMLElement | null }>()
const emit = defineEmits<{ choose: [id: string] }>()

const dialog = useTemplateRef('dialog')
const hintId = useId()
const place = ref<Record<string, string>>()

/** Under its button, and again whenever that one moves. */
function hang() {
  const at = props.anchor?.getBoundingClientRect()
  if (!at) return (place.value = undefined)
  const top = Math.max(8, at.bottom + 6)
  place.value = { top: `${top}px`, right: `${document.documentElement.clientWidth - at.right}px`, maxHeight: `calc(100dvh - ${top + 8}px)` }
}
watch(() => props.anchor, hang, { flush: 'post' })
onMounted(() => {
  window.addEventListener('resize', hang)
  window.addEventListener('scroll', hang, true)
})
onBeforeUnmount(() => {
  window.removeEventListener('resize', hang)
  window.removeEventListener('scroll', hang, true)
})

async function open() {
  hang()
  // In place before it takes the focus.
  await nextTick()
  dialog.value?.open()
}

function pick(item: SetMenuItem) {
  if (item.disabled) return
  dialog.value?.close()
  if (!item.href) emit('choose', item.id)
}

defineExpose({ open })
</script>

<template>
  <AppDialog
    ref="dialog"
    :title="title"
    :style="place"
    :class="anchor && 'lg:right-auto lg:bottom-auto lg:left-auto lg:m-0 lg:w-80 lg:backdrop:bg-transparent lg:motion-safe:open:animate-none lg:[&>div]:max-h-[inherit] lg:[&>div]:rounded-card lg:[&>div]:p-3 lg:[&_h2]:text-15'"
  >
    <!-- Once for all that goes to Spotify, which comes first. -->
    <SpotifyLogo v-if="items.some((item) => item.spotify)" />
    <ul class="flex flex-col gap-1.5">
      <li v-for="item in items" :key="item.id" :class="item.danger && 'mt-1.5 border-t border-hair pt-3'">
        <component
          :is="item.href ? 'a' : 'button'"
          :type="item.href ? undefined : 'button'"
          :href="item.href"
          :rel="item.href ? 'noreferrer' : undefined"
          :data-set-action="item.id"
          class="btn w-full"
          :class="[
            item.main ? 'btn-primary' : item.danger ? 'btn-danger' : 'btn-line',
            item.spotify && 'justify-start text-left',
          ]"
          :aria-disabled="item.disabled || undefined"
          :aria-describedby="item.hint ? `${hintId}-${item.id}` : undefined"
          :aria-labelledby="item.hint ? `${hintId}-${item.id}-name` : undefined"
          @click="pick(item)"
        >
          <span v-if="item.hint" class="flex flex-col leading-tight">
            <span :id="`${hintId}-${item.id}-name`">{{ item.label }}</span>
            <span :id="`${hintId}-${item.id}`" class="text-12 font-normal tracking-normal">{{ item.hint }}</span>
          </span>
          <template v-else>{{ item.label }}</template>
        </component>
      </li>
    </ul>
  </AppDialog>
</template>

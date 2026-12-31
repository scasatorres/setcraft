<script setup lang="ts">
import { useI18n } from 'vue-i18n'

/** Who sounds in the set, with how many of its songs each one has. */
export interface Sounding {
  id: string
  name: string
  songs: number
  reference: boolean
}

defineProps<{
  artists: Sounding[]
  /** How many are in sight, from the first. All of them without it. */
  shown?: number
  /** The songs of who has the most: what a full bar stands for. */
  top: number
}>()

const { t } = useI18n()
</script>

<template>
  <ul class="grid grid-cols-[minmax(0,1fr)] content-start gap-0.5 [@media(height<880px)]:grid-cols-2 [@media(height<880px)]:gap-x-4">
    <li
      v-for="(artist, index) in artists"
      v-show="shown === undefined || index < shown"
      :key="artist.id"
      data-artist
      class="grid min-h-6 grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto] items-center gap-2 text-13"
    >
      <span class="min-w-0 wrap-anywhere">
        {{ artist.name }}
        <small v-if="artist.reference" class="block text-11 text-muted">{{ t('set.tabs.artists.reference') }}</small>
      </span>
      <span aria-hidden="true" class="h-2 overflow-hidden rounded-full bg-soft">
        <span class="block h-full rounded-full bg-ink" :style="{ width: `${(artist.songs / top) * 100}%` }" />
      </span>
      <b class="min-w-5 text-right tabular-nums">{{ artist.songs }}<span class="sr-only">{{ ` ${t('set.tabs.artists.songs', artist.songs)}` }}</span></b>
    </li>
  </ul>
</template>

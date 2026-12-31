<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import type { SetPage } from '../useSetHistory'

/** On a phone, the two pages of a set: its songs and what is said of it. */
const props = defineProps<{
  setId: string
  page: SetPage
  /** The entries of «Revisar». */
  toReview: number
}>()

const emit = defineEmits<{ go: [page: SetPage] }>()

const { t } = useI18n()
const router = useRouter()

const links = [
  { page: 'fases', path: '', icon: 'M4 4h16v6H4zM4 14h16v6H4z' },
  { page: 'analisis', path: '/analisis', icon: 'M4 4v16h16M8 15l3-4 3 2 5-6' },
] as const

const name = (page: SetPage) => {
  if (page === 'fases') return t('set.pages.phases')
  return props.toReview ? t('set.pages.analysisToReview', { n: props.toReview }) : t('set.pages.analysis')
}

function go(event: MouseEvent, page: SetPage) {
  // With a modifier the link belongs to the browser.
  if (event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  event.preventDefault()
  if (page !== props.page) emit('go', page)
}
</script>

<template>
  <nav
    data-bar
    :aria-label="t('set.pages.label')"
    class="fixed inset-x-0 bottom-0 z-30 grid grid-cols-2 border-t border-line bg-surface pt-1.5 pb-[calc(0.375rem+env(safe-area-inset-bottom))] lg:hidden"
  >
    <a
      v-for="link in links"
      :key="link.page"
      :href="router.resolve(`/sesiones/${setId}${link.path}`).href"
      :data-go="link.page"
      :aria-label="name(link.page)"
      :aria-current="page === link.page ? 'page' : undefined"
      class="grid min-h-13 place-items-center -outline-offset-3"
      @click="go($event, link.page)"
    >
      <span class="relative grid h-11 w-16 place-items-center rounded-full" :class="page === link.page && 'bg-solid text-on-solid'">
        <svg aria-hidden="true" viewBox="0 0 24 24" class="size-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path :d="link.icon" />
        </svg>
        <b
          v-if="link.page === 'analisis' && toReview"
          data-badge
          aria-hidden="true"
          class="absolute top-0.5 right-1.5 grid h-5 min-w-5 place-items-center rounded-full bg-warn px-1 text-11 leading-none font-heavy text-on-warn ring-2 ring-surface"
        >{{ toReview }}</b>
      </span>
    </a>
  </nav>
</template>

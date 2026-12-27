<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { useSessionStore } from '../stores/session'

/** The sections of whoever signed in: pills in the header, or `rows` in the menu. */
defineProps<{ rows?: boolean }>()

const { t } = useI18n()
const route = useRoute()
const session = useSessionStore()

const links = computed(() => [
  { to: '/', name: 'sessions' },
  ...(session.role === 'owner' ? [{ to: '/invitaciones', name: 'invitations' }] : []),
  { to: '/cuenta', name: 'account' },
])
</script>

<template>
  <nav :aria-label="t('nav.label')" class="flex" :class="rows ? 'flex-col gap-1' : 'flex-wrap gap-0.5'">
    <RouterLink
      v-for="link in links"
      :key="link.to"
      :to="link.to"
      :aria-current="route.meta.nav === link.name ? 'page' : undefined"
      class="inline-flex items-center gap-1.5 rounded-full font-strong aria-[current=page]:bg-solid aria-[current=page]:text-on-solid"
      :class="rows ? 'min-h-13 justify-between px-4 text-17' : 'min-h-11 px-3'"
    >
      {{ t(`nav.${link.name}`) }}
      <template v-if="link.name === 'invitations' && session.waiting">
        <span
          aria-hidden="true"
          class="inline-flex min-w-5 justify-center rounded-full bg-warn px-1.5 text-12 text-on-warn tabular-nums"
        >
          {{ session.waiting }}
        </span>
        {{ ' ' }}
        <span class="sr-only">{{ t('nav.waiting', session.waiting) }}</span>
      </template>
    </RouterLink>
  </nav>
</template>

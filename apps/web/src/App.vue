<script setup lang="ts">
import { computed, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { locales } from './locale'
import { useSessionStore } from './stores/session'
import { useLanguage } from './useLanguage'

const { t } = useI18n()
const { locale, choose } = useLanguage()
const route = useRoute()
const session = useSessionStore()

// The screens of the sets use the whole width; the rest are narrow forms.
const width = computed(() => (route.meta.wide ? 'max-w-6xl lg:px-8' : 'max-w-[28rem]'))
// One tab title per screen, in the chosen language.
watchEffect(() => {
  const key = route.meta.title
  document.title = typeof key === 'string' ? `${t(key)} | setcraft` : 'setcraft'
})
const links = computed(() => [
  { to: '/', name: 'sessions' },
  ...(session.role === 'owner' ? [{ to: '/invitaciones', name: 'invitations' }] : []),
  { to: '/cuenta', name: 'account' },
])
</script>

<template>
  <!-- Nothing until the first route is resolved, so the header does not change under the eyes. -->
  <div v-if="route.matched.length" class="mx-auto flex min-h-dvh flex-col gap-6 px-4 pb-12" :class="width">
    <header class="flex flex-wrap items-center justify-between gap-x-4 border-b border-edge py-3">
      <RouterLink to="/" class="inline-flex min-h-11 items-center text-xl font-bold tracking-tight text-neon">
        setcraft
      </RouterLink>
      <nav v-if="route.meta.signedIn" :aria-label="t('nav.label')" class="flex flex-wrap gap-1">
        <RouterLink
          v-for="link in links"
          :key="link.to"
          :to="link.to"
          :aria-current="route.meta.nav === link.name ? 'page' : undefined"
          class="inline-flex min-h-11 items-center border-b-3 border-transparent px-1.5 text-muted min-[24rem]:px-2.5 aria-[current=page]:border-neon aria-[current=page]:font-semibold aria-[current=page]:text-ink"
        >
          {{ t(`nav.${link.name}`) }}
          <template v-if="link.name === 'invitations' && session.waiting">
            <span
              aria-hidden="true"
              class="ml-1 inline-flex min-w-5 justify-center rounded-full bg-warn px-1.5 text-xs font-bold text-booth tabular-nums"
            >
              {{ session.waiting }}
            </span>
            {{ ' ' }}
            <span class="sr-only">{{ t('nav.waiting', session.waiting) }}</span>
          </template>
        </RouterLink>
      </nav>
      <div v-else role="group" :aria-label="t('language.label')" class="flex gap-1">
        <button
          v-for="option in locales"
          :key="option"
          type="button"
          :lang="option"
          :aria-pressed="locale === option"
          class="btn px-3 text-sm aria-pressed:border-neon aria-pressed:bg-neon/10 aria-pressed:text-neon"
          @click="choose(option)"
        >
          {{ t(`language.${option}`) }}
        </button>
      </div>
    </header>
    <RouterView />
  </div>
</template>

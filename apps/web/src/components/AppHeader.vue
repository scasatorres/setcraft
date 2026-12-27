<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { locales } from '../locale'
import { useLanguage } from '../useLanguage'
import AppMenu from './AppMenu.vue'
import AppNav from './AppNav.vue'

const { t } = useI18n()
const { locale, choose } = useLanguage()
const route = useRoute()
</script>

<template>
  <header class="flex min-h-13 flex-wrap items-center justify-between gap-x-2 px-2 py-1 xs:px-4">
    <RouterLink to="/" class="inline-flex min-h-11 items-center text-17 font-heavy tracking-display">setcraft</RouterLink>
    <!-- From 48rem the sections are in sight; below, behind the menu. -->
    <template v-if="route.meta.signedIn">
      <AppNav class="max-md:hidden" />
      <AppMenu class="md:hidden" />
    </template>
    <div v-else role="group" :aria-label="t('language.label')" class="flex gap-1">
      <button
        v-for="option in locales"
        :key="option"
        type="button"
        :lang="option"
        :aria-pressed="locale === option"
        class="btn btn-line aria-pressed:border-solid aria-pressed:bg-solid aria-pressed:text-on-solid"
        @click="choose(option)"
      >
        {{ t(`language.${option}`) }}
      </button>
    </div>
  </header>
</template>

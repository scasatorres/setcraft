<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { locales, storeLocale, type Locale } from './locale'

const { t, locale } = useI18n()

function choose(next: Locale) {
  locale.value = next
  document.documentElement.lang = next
  storeLocale(next)
}
</script>

<template>
  <div class="mx-auto flex min-h-dvh max-w-md flex-col gap-8 px-4 py-6">
    <header class="flex items-center justify-between">
      <span class="text-xl font-bold tracking-tight text-neon">setcraft</span>
      <div role="group" :aria-label="t('language.label')" class="flex gap-1">
        <button
          v-for="option in locales"
          :key="option"
          type="button"
          :lang="option"
          :aria-pressed="locale === option"
          class="min-h-11 rounded-lg border border-edge px-3 text-sm text-muted aria-pressed:border-neon aria-pressed:text-ink"
          @click="choose(option)"
        >
          {{ t(`language.${option}`) }}
        </button>
      </div>
    </header>
    <RouterView />
  </div>
</template>

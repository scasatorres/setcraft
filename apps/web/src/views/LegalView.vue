<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
import { useI18n } from 'vue-i18n'

/** The privacy policy or the terms of use: public, its texts in the locales. */
const props = defineProps<{ doc: 'privacy' | 'terms' }>()
const { t, tm, rt } = useI18n()

interface Section {
  title: string
  text: string[]
  items?: string[]
  /** Label of the link to the apps connected to a Spotify account. */
  link?: string
}
const sections = computed(() => tm(`legal.${props.doc}.sections`) as Section[])
const other = computed(() => (props.doc === 'privacy' ? 'terms' : 'privacy'))
const paths = { privacy: '/privacidad', terms: '/condiciones' }

// A page opens from its top: one links to the other at its end. Done here and not in the
// router, which would take the scroll restoration of every other screen with it.
const toTop = () => window.scrollTo(0, 0)
onMounted(toTop)
watch(() => props.doc, toTop, { flush: 'post' })
</script>

<template>
  <main class="flex flex-col gap-3 wrap-anywhere">
    <h1 class="text-28 leading-tight font-heavy tracking-display text-balance">{{ t(`legal.${doc}.title`) }}</h1>
    <p class="text-13">{{ t('legal.updated') }}</p>
    <!-- The same component shows both documents: the key keeps their sections apart. -->
    <section v-for="(section, at) in sections" :key="`${doc}-${at}`" class="glass-card">
      <h2 class="text-17 leading-tight font-strong tracking-title">{{ rt(section.title) }}</h2>
      <p v-for="(text, i) in section.text" :key="i">{{ rt(text) }}</p>
      <ul v-if="section.items" class="flex list-disc flex-col gap-2 pl-5">
        <li v-for="(item, i) in section.items" :key="i">{{ rt(item) }}</li>
      </ul>
      <a v-if="section.link" href="https://www.spotify.com/account/apps/" target="_blank" rel="noopener" class="inline-flex min-h-11 items-center self-start font-strong underline">
        {{ rt(section.link) }}<span class="sr-only">&nbsp;{{ t('legal.newTab') }}</span></a>
    </section>
    <RouterLink :to="paths[other]" class="inline-flex min-h-11 items-center self-start font-strong underline">
      {{ t(`legal.${other}.title`) }}
    </RouterLink>
  </main>
</template>

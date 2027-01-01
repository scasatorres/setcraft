<script setup lang="ts">
import { computed, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import AppHeader from './components/AppHeader.vue'
import AppToast from './components/AppToast.vue'
import AppTooltip from './components/AppTooltip.vue'

const { t } = useI18n()
const route = useRoute()

// The screens of the sets use the whole width; the rest are narrow forms.
const width = computed(() => (route.meta.fit || route.meta.still ? 'max-w-7xl' : route.meta.wide ? 'max-w-6xl lg:px-8' : 'max-w-[28rem]'))
// From 64rem these screens do not scroll the page: what they hold shares the height.
const fit = computed(() => !!route.meta.fit)
const still = computed(() => !!route.meta.still)
// One tab title per screen, in the chosen language.
watchEffect(() => {
  const key = route.meta.title
  document.title = typeof key === 'string' ? `${t(key)} | setcraft` : 'setcraft'
})
</script>

<template>
  <!-- Nothing until the first route is resolved, so the header does not change under the eyes. -->
  <div v-if="route.matched.length" data-app class="flex min-h-dvh flex-col" :class="{ 'fit:h-dvh': fit || still }">
    <!-- As wide as the window, the same on every screen; the screens keep their column. -->
    <AppHeader />
    <!-- Here, so that Tab goes on from it to the page. -->
    <AppToast />
    <div class="mx-auto flex w-full flex-col px-2 pb-12 xs:px-4" :class="[width, { 'max-lg:flex-1 max-lg:pb-0': fit, 'fit:min-h-0 fit:flex-1 fit:pb-3': fit || still }]">
      <div class="flex flex-col" :class="[fit ? 'max-lg:flex-1 max-lg:pt-1 lg:pt-6' : 'pt-6', { 'fit:min-h-0 fit:flex-1 fit:pt-3': fit || still, 'border-t border-line': !route.meta.bare }]">
        <!-- Going from a set to another, as to its copy, starts its screen again. -->
        <RouterView v-slot="{ Component, route: shown }">
          <component :is="Component" :key="shown.params.id" />
        </RouterView>
      </div>
    </div>
  </div>
  <AppTooltip />
</template>

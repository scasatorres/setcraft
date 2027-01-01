<script setup lang="ts">
import { useI18n } from 'vue-i18n'

/**
 * Goes with every button that signs in. Inside the app, `newTab` keeps what is on screen
 * while the documents are read.
 */
defineProps<{ newTab?: boolean }>()
const { t } = useI18n()
</script>

<template>
  <!-- The text of each link is written against its tags: a space inside would show before the full stop. -->
  <i18n-t keypath="legal.accept" tag="p" class="text-13" scope="global" data-accept-terms>
    <template v-for="[name, to] in [['terms', '/condiciones'], ['privacy', '/privacidad']]" :key="name" #[name!]>
      <RouterLink :to="to!" :target="newTab ? '_blank' : undefined" class="inline-flex min-h-11 items-center font-strong underline">{{ t(`legal.${name}Link`) }}<span v-if="newTab" class="sr-only">&nbsp;{{ t('legal.newTab') }}</span></RouterLink>
    </template>
  </i18n-t>
</template>

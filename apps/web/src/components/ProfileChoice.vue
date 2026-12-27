<script setup lang="ts">
import { PROFILES, profileIdSchema, type ProfileId } from '@setcraft/shared'
import { useId } from 'vue'
import { useI18n } from 'vue-i18n'

/** The profiles as cards, which share the height of the card that holds them. */
const chosen = defineModel<ProfileId>({ required: true })

const { t } = useI18n()
const id = useId()
</script>

<template>
  <!-- Not a fieldset: its content box does not stretch to the height of the card. -->
  <div role="radiogroup" :aria-label="t('create.profile')" class="lg:gap-2! lg:p-3!">
    <label
      v-for="option in profileIdSchema.options"
      :key="option"
      class="relative flex min-h-13 flex-1 cursor-pointer flex-col justify-center rounded-card border border-line bg-glass-in px-4 py-2 has-checked:border-solid has-checked:bg-solid has-checked:text-on-solid has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-ink has-focus-visible:outline-solid"
    >
      <input
        v-model="chosen"
        type="radio"
        name="profile"
        class="absolute inset-0 m-0 cursor-pointer appearance-none rounded-card opacity-0"
        :value="option"
        :aria-labelledby="`${id}-${option}`"
        :aria-describedby="`${id}-${option}-start`"
      />
      <span :id="`${id}-${option}`" class="text-20 font-strong tracking-title">{{ t(`profiles.name.${option}`) }}</span>
      <span :id="`${id}-${option}-start`" class="text-13">{{ t('create.startsAt', { bpm: PROFILES[option].bpm }) }}</span>
    </label>
  </div>
</template>

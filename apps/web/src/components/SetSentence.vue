<script setup lang="ts">
import { useI18n } from 'vue-i18n'

/** A datum of the sentence, as its button shows it. */
export interface Token {
  text: string
  /** Something in its control needs looking at. */
  invalid: boolean
}
const slots = ['duration', 'profile', 'bpm', 'artists'] as const

defineProps<{
  tokens: Record<(typeof slots)[number] | 'mustHaves', Token> & { popularity: Token & { word: string } }
  open: string
  /** Each word opens a sheet, and popularity goes in a sentence of its own. */
  phone: boolean
}>()
const emit = defineEmits<{ open: [id: (typeof slots)[number] | 'mustHaves' | 'popularity'] }>()

const { t } = useI18n()
</script>

<template>
  <div class="flex flex-col lg:gap-3">
    <!-- A sentence of each language with its holes: the order of the words is its own. -->
    <div class="flex flex-1 items-center">
      <i18n-t keypath="create.sentence" tag="p" scope="global" data-sentence data-morph="title" class="text-24 leading-(--lh-sentence) font-strong tracking-title wrap-anywhere lg:text-44 lg:leading-(--lh-sentence-wide)">
        <template v-for="slot in slots" :key="slot" #[slot]>
          <button
            type="button"
            class="token"
            :data-token="slot"
            :aria-expanded="open === slot"
            :aria-controls="`editor-${slot}`"
            :aria-haspopup="phone ? 'dialog' : undefined"
            @click="emit('open', slot)"
          >
            {{ tokens[slot].text }}
            <template v-if="tokens[slot].invalid">
              <span aria-hidden="true" class="grid size-6 place-items-center rounded-full bg-alert text-15 text-on-alert">!</span>
              <span class="sr-only">{{ t('create.check') }}</span>
            </template>
          </button>
        </template>
      </i18n-t>
    </div>
    <!-- The tracks asked for and the popularity go apart, so that the sentence does not grow. -->
    <i18n-t v-if="phone" keypath="create.extrasSentence" tag="p" scope="global" class="text-17 leading-(--lh-sentence) font-strong tracking-title max-[23.4rem]:text-15">
      <template #mustHaves>
        <button
          type="button"
          class="token mx-0 px-2 text-15 max-[23.4rem]:text-13"
          data-token="mustHaves"
          :aria-expanded="open === 'mustHaves'"
          aria-controls="editor-mustHaves"
          aria-haspopup="dialog"
          @click="emit('open', 'mustHaves')"
        >
          {{ tokens.mustHaves.text }}
          <template v-if="tokens.mustHaves.invalid">
            <span aria-hidden="true" class="grid size-6 place-items-center rounded-full bg-alert text-15 text-on-alert">!</span>
            <span class="sr-only">{{ t('create.check') }}</span>
          </template>
        </button>
      </template>
      <template #popularity>
        <button
          type="button"
          class="token mx-0 px-2 text-15 max-[23.4rem]:text-13"
          data-token="popularity"
          :aria-expanded="open === 'popularity'"
          aria-controls="editor-popularity"
          aria-haspopup="dialog"
          @click="emit('open', 'popularity')"
        >
          <span class="sr-only">{{ t('create.popularity') }}: </span>{{ tokens.popularity.word }}
        </button>
      </template>
    </i18n-t>
    <div v-else class="flex flex-wrap gap-2">
      <button
        type="button"
        class="token mx-0 min-h-11 px-3 text-13"
        data-token="mustHaves"
        :aria-expanded="open === 'mustHaves'"
        aria-controls="editor-mustHaves"
        @click="emit('open', 'mustHaves')"
      >
        {{ tokens.mustHaves.text }}
        <template v-if="tokens.mustHaves.invalid">
          <span aria-hidden="true" class="grid size-6 place-items-center rounded-full bg-alert text-15 text-on-alert">!</span>
          <span class="sr-only">{{ t('create.check') }}</span>
        </template>
      </button>
      <button
        type="button"
        class="token mx-0 min-h-11 px-3 text-13"
        data-token="popularity"
        :aria-expanded="open === 'popularity'"
        aria-controls="editor-popularity"
        @click="emit('open', 'popularity')"
      >
        {{ tokens.popularity.text }}
      </button>
    </div>
  </div>
</template>

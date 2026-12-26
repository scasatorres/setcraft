<script setup lang="ts">
import type { Ban } from '@setcraft/shared'
import { nextTick, onMounted, onUnmounted, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { useBansStore } from '../stores/bans'
import AppNotice from './AppNotice.vue'

const { t } = useI18n()
const router = useRouter()
const store = useBansStore()
const title = useTemplateRef<HTMLHeadingElement>('title')
const region = useTemplateRef<HTMLElement>('region')

/** The ban being lifted: one at a time. */
const lifting = ref<string | null>(null)
/** The ban that could not be lifted: it is said in its row, as the list may be long. */
const failed = ref<string | null>(null)
const announcement = ref('')

// An answer that arrives after leaving must not move whoever is elsewhere.
let here = true
onUnmounted(() => (here = false))

async function load() {
  if ((await store.load()) === 'expired') await router.push('/entrar')
}

async function reload() {
  // The button goes away with the notice, so the focus goes to the title.
  title.value?.focus()
  await load()
}

async function lift(ban: Ban) {
  if (lifting.value) return
  lifting.value = ban.id
  failed.value = null
  announcement.value = ''
  const at = store.list.findIndex((other) => other.id === ban.id)
  const result = await store.lift(ban.id)
  if (!here) return
  lifting.value = null
  if (result === 'expired') return router.push('/entrar')
  if (result === 'failed') {
    failed.value = ban.id
    // The row may be at the edge of the window.
    await nextTick()
    region.value?.querySelector('[data-failed]')?.scrollIntoView?.({ block: 'nearest' })
    return
  }
  announcement.value = t('account.bans.lifted', { name: ban.name })
  await nextTick()
  // The button that was pressed is gone: the next one, the one before or the title.
  const buttons = region.value!.querySelectorAll<HTMLButtonElement>('[data-lift]')
  ;(buttons[at] ?? buttons[at - 1] ?? title.value)?.focus()
}

onMounted(load)
</script>

<template>
  <section ref="region" class="flex flex-col gap-2">
    <h2 ref="title" tabindex="-1" class="text-xl font-semibold">{{ t('account.bans.title') }}</h2>
    <p class="text-sm text-muted">{{ t('account.bans.text') }}</p>

    <AppNotice
      v-if="store.status === 'error'"
      kind="error"
      :title="t('account.bans.error.title')"
      :text="t('account.bans.error.text')"
    >
      <div><button type="button" class="btn" data-reload @click="reload">{{ t('account.bans.error.reload') }}</button></div>
    </AppNotice>
    <p v-if="store.status === 'loading' && !store.list.length" class="text-sm text-muted">{{ t('account.bans.loading') }}</p>
    <ul v-else-if="store.list.length" class="flex flex-col divide-y divide-edge">
      <li v-for="ban in store.list" :key="ban.id" class="flex flex-col gap-2 py-2">
        <div class="flex items-center justify-between gap-3">
          <div class="flex min-w-0 flex-col">
            <span class="font-semibold wrap-anywhere">{{ ban.name }}</span>
            <span class="text-sm text-muted wrap-anywhere">
              {{ ban.kind === 'artist' ? t('account.bans.artist') : t('account.bans.track', { artists: ban.artists.join(', ') }) }}
            </span>
          </div>
          <button
            type="button"
            class="btn shrink-0 text-sm"
            data-lift
            :aria-label="
              ban.kind === 'artist'
                ? t('account.bans.liftArtist', { name: ban.name })
                : t('account.bans.liftTrack', { name: ban.name, artists: ban.artists.join(', ') })
            "
            :aria-disabled="!!lifting"
            @click="lift(ban)"
          >
            {{ t('account.bans.lift') }}
          </button>
        </div>
        <div v-if="failed === ban.id" data-failed>
          <AppNotice kind="error" :title="t('account.bans.failed.title')" :text="t('account.bans.failed.text')" />
        </div>
      </li>
    </ul>
    <p v-else-if="store.status === 'ready'" class="text-sm">{{ t('account.bans.empty') }}</p>

    <p class="sr-only" aria-live="polite" data-ban-announcement>{{ announcement }}</p>
  </section>
</template>

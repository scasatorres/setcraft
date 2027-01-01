<script setup lang="ts">
import type { Ban } from '@setcraft/shared'
import { nextTick, onMounted, onUnmounted, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { useBansStore } from '../stores/bans'
import { useToastsStore } from '../stores/toasts'
import AppNotice from './AppNotice.vue'
import SkeletonBlock from './SkeletonBlock.vue'
import SpotifyLogo from './SpotifyLogo.vue'

const { t } = useI18n()
const router = useRouter()
const store = useBansStore()
const title = useTemplateRef<HTMLHeadingElement>('title')
const region = useTemplateRef<HTMLElement>('region')

/** The ban being lifted: one at a time. */
const lifting = ref<string | null>(null)
const toasts = useToastsStore()
/** The notification of the last failure, to take it back when trying again. */
let failure: number | undefined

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
  toasts.dismiss(failure)
  const at = store.list.findIndex((other) => other.id === ban.id)
  const result = await store.lift(ban.id)
  if (!here) return
  lifting.value = null
  if (result === 'expired') return router.push('/entrar')
  if (result === 'failed') {
    failure = toasts.notify({ kind: 'error', title: t('account.bans.failed.title'), text: t('account.bans.failed.text') })
    return
  }
  toasts.notify({ kind: 'done', text: t('account.bans.lifted', { name: ban.name }) })
  await nextTick()
  // The button that was pressed is gone: the next one, the one before or the title.
  const buttons = region.value!.querySelectorAll<HTMLButtonElement>('[data-lift]')
  ;(buttons[at] ?? buttons[at - 1] ?? title.value)?.focus()
}

onMounted(load)
</script>

<template>
  <section ref="region" class="glass-card">
    <h2 ref="title" tabindex="-1" class="text-17 font-strong tracking-title">{{ t('account.bans.title') }}</h2>
    <p class="text-13 text-muted">{{ t('account.bans.text') }}</p>

    <AppNotice
      v-if="store.status === 'error'"
      kind="error"
      :title="t('account.bans.error.title')"
      :text="t('account.bans.error.text')"
    >
      <div><button type="button" class="btn btn-line" data-reload @click="reload">{{ t('account.bans.error.reload') }}</button></div>
    </AppNotice>
    <div v-if="store.status === 'loading' && !store.list.length" role="status" class="flex flex-col gap-2">
      <span class="sr-only">{{ t('account.bans.loading') }}</span>
      <SkeletonBlock v-for="n in 2" :key="n" class="h-13" />
    </div>
    <template v-else-if="store.list.length">
      <ul class="flex flex-col">
        <li v-for="ban in store.list" :key="ban.id" class="border-b border-hair py-1.5">
          <div class="flex items-center justify-between gap-2">
            <div class="flex min-w-0 flex-col">
              <span class="font-strong wrap-anywhere">{{ ban.name }}</span>
              <span class="text-13 text-muted wrap-anywhere">
                {{ ban.kind === 'artist' ? t('account.bans.artist') : t('account.bans.track', { artists: ban.artists.join(', ') }) }}
              </span>
            </div>
            <button
              type="button"
              class="btn btn-line shrink-0"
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
        </li>
      </ul>
      <SpotifyLogo class="mt-1" />
    </template>
    <p v-else-if="store.status === 'ready'" class="text-13 text-muted">{{ t('account.bans.empty') }}</p>
  </section>
</template>

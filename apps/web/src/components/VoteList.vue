<script setup lang="ts">
import type { TrackVote } from '@setcraft/shared'
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { useToastsStore } from '../stores/toasts'
import { useVotesStore } from '../stores/votes'
import AppNotice from './AppNotice.vue'
import SkeletonBlock from './SkeletonBlock.vue'
import SpotifyLogo from './SpotifyLogo.vue'
import VoteIcon from './VoteIcon.vue'

/** As many as are shown before asking for the rest. */
const FIRST = 3

const { t } = useI18n()
const router = useRouter()
const store = useVotesStore()
const toasts = useToastsStore()
const title = useTemplateRef<HTMLHeadingElement>('title')
const region = useTemplateRef<HTMLElement>('region')

const all = ref(false)
const shown = computed(() => (all.value ? store.list : store.list.slice(0, FIRST)))
/** A vote being removed or brought back: one at a time. */
const pending = ref(false)
/** The notification that offers to undo, and the one of the last failure. */
let offer: number | undefined
let failure: number | undefined

// An answer that arrives after leaving must not move whoever is elsewhere.
let here = true
onUnmounted(() => {
  here = false
  // What offers to undo belongs to this screen.
  toasts.dismiss(offer)
})

async function load() {
  if ((await store.load()) === 'expired') await router.push('/entrar')
}

async function reload() {
  // The button goes away with the notice, so the focus goes to the title.
  title.value?.focus()
  await load()
}

const buttons = () => region.value!.querySelectorAll<HTMLButtonElement>('[data-unvote]')

async function showAll() {
  all.value = true
  await nextTick()
  // The button goes away: the first of those it brought takes the focus.
  buttons()[FIRST]?.focus()
}

/** False when it was not done. */
async function send(trackId: string, value: TrackVote['value'] | null) {
  pending.value = true
  toasts.dismiss(failure)
  const result = await store.vote(trackId, value)
  if (result === 'failed') {
    failure = toasts.notify({ kind: 'error', title: t('account.votes.failed.title'), text: t('account.votes.failed.text') })
  }
  if (!here) return false
  pending.value = false
  if (result === 'expired') await router.push('/entrar')
  return result === 'done'
}

async function restore({ trackId, value, title: name }: TrackVote) {
  if (!(await send(trackId, value))) return
  await load()
  if (here) toasts.notify({ kind: 'done', text: t('account.votes.restored', { name }) })
}

async function remove(vote: TrackVote) {
  if (pending.value) return
  const at = store.list.findIndex((other) => other.trackId === vote.trackId)
  if (!(await send(vote.trackId, null))) return
  offer = toasts.notify({
    kind: 'done',
    text: t('account.votes.removed', { name: vote.title }),
    action: vote.restorable
      ? { label: t('set.edit.undo'), undo: true, run: () => (pending.value ? false : void restore(vote)) }
      : undefined,
  })
  await nextTick()
  // The button that was pressed is gone: the next one, the one before or the title.
  ;(buttons()[at] ?? buttons()[at - 1] ?? title.value)?.focus()
}

onMounted(load)
</script>

<template>
  <section ref="region" class="glass-card">
    <h2 ref="title" tabindex="-1" class="text-17 font-strong tracking-title">{{ t('account.votes.title') }}</h2>
    <p class="text-13 text-muted">{{ t('account.votes.text') }}</p>

    <AppNotice
      v-if="store.status === 'error'"
      kind="error"
      :title="t('account.votes.error.title')"
      :text="t('account.votes.error.text')"
    >
      <div><button type="button" class="btn btn-line" data-reload @click="reload">{{ t('account.votes.error.reload') }}</button></div>
    </AppNotice>
    <div v-if="store.status === 'loading' && !store.list.length" role="status" class="flex flex-col gap-2">
      <span class="sr-only">{{ t('account.votes.loading') }}</span>
      <SkeletonBlock v-for="n in 2" :key="n" class="h-13" />
    </div>
    <template v-else-if="store.list.length">
      <ul class="flex flex-col">
        <li v-for="vote in shown" :key="vote.trackId" class="border-b border-hair py-1.5">
          <div class="flex items-center justify-between gap-2">
            <div class="flex min-w-0 flex-col items-start">
              <span class="font-strong wrap-anywhere">{{ vote.title }}</span>
              <span class="text-13 text-muted wrap-anywhere">{{ vote.artists.join(', ') }}</span>
              <span class="inline-flex items-center gap-1 rounded-full border border-line px-1.5 text-12 font-strong">
                <VoteIcon :value="vote.value" filled class="size-3" />
                {{ t(vote.value > 0 ? 'set.vote.likedMark' : 'set.vote.dislikedMark') }}
              </span>
            </div>
            <button
              type="button"
              class="btn btn-line shrink-0"
              data-unvote
              :aria-label="t('account.votes.removeOf', { name: vote.title, artists: vote.artists.join(', ') })"
              :aria-disabled="pending"
              @click="remove(vote)"
            >
              {{ t('account.votes.remove') }}
            </button>
          </div>
        </li>
      </ul>
      <button v-if="shown.length < store.list.length" type="button" class="btn btn-line" data-more @click="showAll">
        {{ t('account.votes.more', { n: store.list.length - shown.length }) }}
      </button>
      <SpotifyLogo class="mt-1" />
    </template>
    <p v-else-if="store.status === 'ready'" class="text-13 text-muted">{{ t('account.votes.empty') }}</p>
  </section>
</template>

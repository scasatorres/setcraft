<script setup lang="ts">
import { renameSetSchema, type SetDetail } from '@setcraft/shared'
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import AppDialog from '../components/AppDialog.vue'
import AppNotice from '../components/AppNotice.vue'
import SetCurve from '../components/SetCurve.vue'
import TransitionRow from '../components/TransitionRow.vue'
import { phaseColor } from '../phases'
import { useSetsStore } from '../stores/sets'

const { t, locale } = useI18n()
const route = useRoute()
const router = useRouter()
const store = useSetsStore()

const set = ref<SetDetail | null>(null)
const status = ref<'loading' | 'ready' | 'missing' | 'failed'>('loading')
const title = useTemplateRef<HTMLHeadingElement>('title')
const region = useTemplateRef<HTMLElement>('region')

const entries = computed(() => set.value?.phases.flatMap((phase) => phase.entries) ?? [])
const tracks = computed(() => entries.value.flatMap((entry) => (entry.type === 'track' ? [entry] : [])))
const gaps = computed(() => entries.value.length - tracks.value.length)
const warnings = computed(() => tracks.value.filter((track) => track.transition?.warnings.length).length)
const noData = computed(() => tracks.value.filter((track) => track.bpm === null).length)

/** To start another set from the settings of this one. */
const sameSettings = computed(() => ({
  profile: set.value!.profile,
  duration: set.value!.duration,
  bpm: set.value!.bpm,
  ...(Object.keys(set.value!.settings).length && { settings: JSON.stringify(set.value!.settings) }),
}))

watchEffect(() => {
  if (set.value) document.title = `${set.value.name} | setcraft`
})

async function load() {
  status.value = 'loading'
  const result = await store.get(String(route.params.id))
  if (result === 'expired') return router.push('/entrar')
  if (result === 'missing' || result === 'failed') {
    status.value = result
    return
  }
  set.value = result
  status.value = 'ready'
}

async function reload() {
  // The button goes away with the notice.
  region.value?.focus()
  await load()
  await nextTick()
  title.value?.focus()
}

const renameDialog = useTemplateRef('renameDialog')
const deleteDialog = useTemplateRef('deleteDialog')
const nameField = useTemplateRef<HTMLInputElement>('nameField')
const name = ref('')
const invalidName = ref(false)
/** A change that was asked for and not answered yet. */
const pending = ref(false)
const renameFailed = ref(false)
const deleteFailed = ref(false)

// An answer that arrives after leaving must not move whoever is elsewhere.
let here = true
onUnmounted(() => (here = false))

function askName() {
  name.value = set.value!.name
  invalidName.value = renameFailed.value = false
  renameDialog.value?.open()
}

async function rename() {
  if (pending.value) return
  const input = renameSetSchema.safeParse({ name: name.value })
  invalidName.value = !input.success
  if (!input.success) {
    // Once the message is there, to be read with the field.
    await nextTick()
    return nameField.value?.focus()
  }
  const asked = set.value!
  pending.value = true
  renameFailed.value = false
  const result = await store.rename(asked.id, input.data.name)
  pending.value = false
  if (result === 'failed') {
    renameFailed.value = true
    return
  }
  if (result === 'done') asked.name = input.data.name
  if (!here) return
  renameDialog.value?.close()
  if (result === 'expired') return router.push('/entrar')
  if (result === 'missing') {
    status.value = 'missing'
    await nextTick()
    region.value?.focus()
  }
}

function askDelete() {
  deleteFailed.value = false
  deleteDialog.value?.open()
}

async function remove() {
  if (pending.value) return
  pending.value = true
  deleteFailed.value = false
  const result = await store.remove(set.value!.id)
  pending.value = false
  if (result === 'failed') {
    deleteFailed.value = true
    return
  }
  if (!here) return
  deleteDialog.value?.close()
  // Only for the list that is reached from here: one already shown has nothing to focus.
  if (result === 'done') store.removed = true
  // Without going back to a set that is gone.
  await (result === 'expired' ? router.push('/entrar') : router.replace('/'))
}

onMounted(async () => {
  await load()
  await nextTick()
  // Whoever arrives from a control that is gone, as after creating, lands on the name.
  if (document.activeElement === document.body) title.value?.focus()
})
</script>

<template>
  <main ref="region" tabindex="-1">
    <div v-if="status === 'loading'" role="status" class="flex flex-col gap-2">
      <span class="sr-only">{{ t('set.loading') }}</span>
      <div class="h-8 w-3/5 rounded-md bg-raise motion-safe:animate-pulse" />
      <div class="h-32 rounded-md bg-raise motion-safe:animate-pulse" />
      <div v-for="n in 4" :key="n" class="h-16 rounded-md bg-raise motion-safe:animate-pulse" />
    </div>

    <AppNotice v-else-if="status === 'missing'" kind="error" :title="t('set.missing.title')" :text="t('set.missing.text')">
      <div><RouterLink to="/" class="btn">{{ t('set.toList') }}</RouterLink></div>
    </AppNotice>

    <AppNotice v-else-if="status === 'failed'" kind="error" :title="t('set.failed.title')" :text="t('set.failed.text')">
      <div><button type="button" class="btn" @click="reload">{{ t('set.failed.reload') }}</button></div>
    </AppNotice>

    <div v-else-if="set" class="grid items-start gap-8 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:gap-10">
      <section class="flex min-w-0 flex-col gap-4 lg:sticky lg:top-4" :aria-label="t('set.summaryLabel')">
        <div class="flex flex-col gap-2">
          <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <h1 ref="title" tabindex="-1" class="min-w-0 text-[1.75rem] leading-tight font-bold wrap-anywhere">
              {{ set.name }}
            </h1>
            <button type="button" class="btn text-sm" @click="askName">{{ t('set.rename.open') }}</button>
          </div>
          <p class="text-sm text-muted tabular-nums">
            {{ t('set.summary', { profile: t(`profiles.short.${set.profile}`), duration: set.duration, bpm: set.bpm }) }}.
            {{ t('set.tracks', tracks.length) + (gaps ? ` ${t('set.andGaps', gaps)}` : '') }}.
          </p>
        </div>
        <SetCurve :phases="set.phases" :bpm="set.bpm" />
        <p v-if="warnings || noData" class="text-sm">
          <strong v-if="warnings" class="text-warn">! {{ t('set.withWarning', warnings) }}. </strong>
          <template v-if="noData">{{ t('set.withoutData', noData) }}.</template>
        </p>
        <AppNotice
          v-if="set.missingArtists.length"
          kind="warning"
          :title="t('set.incomplete.title')"
          :text="t('set.incomplete.text', { artists: set.missingArtists.join(', ') })"
        />
        <p class="text-[0.8125rem] text-muted">{{ t('set.attribution') }}</p>
      </section>

      <section class="flex min-w-0 flex-col" :aria-label="t('set.list')">
        <h2 class="sr-only">{{ t('set.list') }}</h2>
        <template v-for="phase in set.phases" :key="phase.key">
          <TransitionRow
            v-if="phase.entries[0]?.type === 'track' && phase.entries[0].transition"
            :transition="phase.entries[0].transition"
          />
          <div class="flex flex-wrap items-baseline justify-between gap-x-4 border-b-2 pt-5 pb-2" :class="phaseColor[phase.key].border">
            <h3 class="font-semibold">{{ t(`phases.${phase.key}`) }}</h3>
            <span class="text-sm text-muted tabular-nums">
              {{ t('set.phase', { minutes: phase.minutes, from: phase.bpmFrom, to: phase.bpmTo }) }}
            </span>
          </div>
          <ol class="flex flex-col">
            <li v-for="(entry, index) in phase.entries" :key="entry.position">
              <!-- The one before the first track goes above the name of the phase. -->
              <TransitionRow v-if="index && entry.type === 'track' && entry.transition" :transition="entry.transition" />
              <div v-if="entry.type === 'track'" class="flex flex-col gap-1 border-l-4 py-2.5 pl-3" :class="phaseColor[phase.key].border">
                <span class="font-semibold wrap-anywhere">{{ entry.title }}</span>
                <span class="text-sm text-muted wrap-anywhere">{{ entry.artists.join(', ') }}</span>
                <span class="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span v-if="entry.bpm !== null" class="text-xl font-[750] tabular-nums">
                    {{ Math.round(entry.bpm) }}<span class="ml-1 text-xs font-medium text-muted">BPM</span>
                  </span>
                  <span v-if="entry.camelot" class="rounded-sm border border-line px-1.5 text-sm font-bold tabular-nums">
                    <span class="sr-only">{{ t('set.key') }} </span>{{ entry.camelot }}
                  </span>
                  <span v-if="entry.bpm === null" class="text-[0.8125rem] font-semibold text-warn">
                    <span aria-hidden="true">! </span>{{ t(entry.camelot ? 'set.noBpm' : 'set.noData') }}
                  </span>
                </span>
                <a
                  :href="entry.url"
                  rel="noreferrer"
                  class="inline-flex min-h-11 items-center self-start text-sm text-neon underline underline-offset-3"
                  :aria-label="t('set.openOf', { title: entry.title })"
                >
                  {{ t('set.open') }}
                </a>
              </div>
              <div v-else class="my-1 flex flex-col gap-2 rounded-lg border-2 border-dashed border-line p-3.5">
                <strong>{{ t('set.gap.title', { n: set.trackMinutes.toLocaleString(locale) }) }}</strong>
                <p class="text-sm text-muted">{{ t(`set.gap.${entry.reason === 'used' && set.settings.allowRepeated ? 'usedHere' : entry.reason}`, { from: entry.bpmFrom, to: entry.bpmTo }) }}</p>
                <div>
                  <RouterLink
                    :to="{ path: '/crear', query: sameSettings }"
                    class="btn"
                  >{{ t('set.gap.change') }}
                  </RouterLink>
                </div>
              </div>
            </li>
          </ol>
        </template>
      </section>

      <div class="border-t border-edge pt-5 lg:col-span-2">
        <button type="button" class="btn btn-danger" @click="askDelete">{{ t('set.delete.open') }}</button>
      </div>
    </div>

    <template v-if="set">
      <AppDialog ref="renameDialog" :title="t('set.rename.open')" :busy="pending">
        <form class="flex flex-col gap-4" novalidate @submit.prevent="rename">
          <div class="flex flex-col gap-1">
            <label for="set-name" class="font-semibold">{{ t('set.rename.label') }}</label>
            <input
              id="set-name"
              ref="nameField"
              v-model="name"
              type="text"
              autocomplete="off"
              autofocus
              class="min-h-11 w-full rounded-lg border border-line bg-booth px-3 aria-invalid:border-down"
              :readonly="pending"
              :aria-invalid="invalidName"
              :aria-describedby="invalidName ? 'set-name-error' : undefined"
            />
            <p v-if="invalidName" id="set-name-error" role="alert" class="text-sm text-down">{{ t('set.rename.invalid') }}</p>
          </div>
          <AppNotice v-if="renameFailed" kind="error" :title="t('set.rename.failed.title')" :text="t('set.rename.failed.text')" />
          <div class="flex flex-wrap gap-2">
            <button type="submit" class="btn btn-primary" :aria-disabled="pending">{{ t('set.rename.confirm') }}</button>
            <button type="button" class="btn" :aria-disabled="pending" @click="pending || renameDialog?.close()">
              {{ t('set.rename.cancel') }}
            </button>
          </div>
        </form>
      </AppDialog>

      <AppDialog ref="deleteDialog" :title="t('set.delete.title', { name: set.name })" :busy="pending">
        <p>{{ t('set.delete.text') }}</p>
        <AppNotice v-if="deleteFailed" kind="error" :title="t('set.delete.failed.title')" :text="t('set.delete.failed.text')" />
        <div class="flex flex-wrap gap-2">
          <button
            type="button"
            class="btn border-down bg-down text-booth hover:bg-down/80"
            :aria-disabled="pending"
            @click="remove"
          >
            {{ t('set.delete.confirm') }}
          </button>
          <button type="button" class="btn" :aria-disabled="pending" @click="pending || deleteDialog?.close()">
            {{ t('set.delete.cancel') }}
          </button>
        </div>
      </AppDialog>
    </template>
  </main>
</template>

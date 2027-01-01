<script setup lang="ts">
import { setNameSchema, type ExportRequest, type SetExport } from '@setcraft/shared'
import { computed, nextTick, onUnmounted, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useSessionStore } from '../stores/session'
import { useSetsStore, type ExportFailure } from '../stores/sets'
import AppDialog from './AppDialog.vue'
import AcceptTerms from './AcceptTerms.vue'
import AppNotice from './AppNotice.vue'
import SetLine from './SetLine.vue'
import SpotifyLogo from './SpotifyLogo.vue'
import { useToastsStore } from '../stores/toasts'
import type { SetMenuItem } from './setMenu'

const props = defineProps<{
  setId: string
  name: string
  tracks: number
  gaps: number
  /** What the last read of the set said of its playlist. */
  exported: SetExport
  /** A change to the set is on its way: it is not exported yet. */
  busy: boolean
  /** Something else is in its place: what is merely true of the playlist is not said. */
  covered?: boolean
  /** Where it says that the set was exported, when not here: a screen that does not scroll has no room for it. */
  exportedTo?: HTMLElement | null
}>()

const emit = defineEmits<{
  done: [exported: SetExport]
  /** It went well: the focus goes back to what was pressed. */
  finished: []
  /** It was not completed: what there is of the playlist has to be read again. */
  reread: []
  expired: []
  missing: []
}>()

type ActionId = 'export' | 'update' | 'retry' | 'open'

const { t } = useI18n()
const store = useSetsStore()
const session = useSessionStore()
const toasts = useToastsStore()

const exportDialog = useTemplateRef('exportDialog')
const updateDialog = useTemplateRef('updateDialog')
const nameField = useTemplateRef<HTMLInputElement>('nameField')
const box = useTemplateRef<HTMLElement>('box')
const playlistName = ref('')
const invalidName = ref(false)
const sending = ref(false)
/** It has just gone well: the main action says so for a moment. */
const checked = ref(false)
let unchecking: ReturnType<typeof setTimeout> | undefined
/** The action being sent. */
const sendingAs = ref<ActionId>('export')
/** What was asked for last, to ask again. */
let asked: ExportRequest = {}
/** Some attempt made here may have left a playlist, whatever the later ones answer. */
const maybeMade = ref(false)
/** The failure of the last attempt made here: success is only a notification. */
const outcome = ref<ExportFailure | null>(null)
/** The notification of a half export, to take it back when trying again. */
let halfway: number | undefined
const loginFailure = ref<'intentos' | 'no-disponible' | null>(null)

// An answer that arrives after leaving must not move whoever is elsewhere.
let here = true
onUnmounted(() => {
  here = false
  clearTimeout(unchecking)
})

const notice = computed(
  () =>
    outcome.value?.reason ??
    (props.exported && { done: 'exported', partial: 'partial', exporting: 'running' }[props.exported.state]),
)
const url = computed(() => props.exported?.url)
/** The playlist no longer has what the set does. */
const changed = computed(() => !!props.exported?.changed)
const gapsText = computed(() => (props.gaps ? t('set.export.gaps', props.gaps) : ''))

/** The dialogs ask first; `retry` sends again what was asked. */
function perform(id: string) {
  if (id === 'retry') return run(asked, 'retry')
  if (props.busy || sending.value || !props.tracks) return
  if (id === 'update') return updateDialog.value?.open()
  if (id !== 'export') return
  askName((notice.value === 'gone' && asked.name) || props.name)
}

function askName(name: string) {
  if (props.busy || sending.value || !props.tracks) return
  playlistName.value = name
  invalidName.value = false
  exportDialog.value?.open()
}

async function create() {
  const input = setNameSchema.safeParse(playlistName.value)
  invalidName.value = !input.success
  if (!input.success) {
    // Once the message is there, to be read with the field.
    await nextTick()
    return nameField.value?.focus()
  }
  exportDialog.value?.close()
  // With the playlist deleted in Spotify, another one has to be asked for, also after that fails.
  const another = notice.value === 'gone' || asked.createNew
  await run(another ? { ...asked, name: input.data, createNew: true } : { name: input.data }, 'export')
}

async function update() {
  updateDialog.value?.close()
  await run({ confirmUpdate: true }, 'update')
}

async function run(request: ExportRequest, id: ActionId) {
  if (props.busy || sending.value) return
  asked = request
  sendingAs.value = id
  sending.value = true
  clearTimeout(unchecking)
  checked.value = false
  outcome.value = null
  loginFailure.value = null
  toasts.dismiss(halfway)
  // While it is on its way the focus is on what says so, to be read out.
  await nextTick()
  box.value?.focus()
  const result = await store.exportSet(props.setId, request)
  if (!here) return
  sending.value = false
  if ('reason' in result) {
    const added = 'added' in result && result.added !== undefined
    if (added || result.reason === 'unconfirmed' || result.reason === 'createUnconfirmed') maybeMade.value = true
    // Deleted in Spotify: there is none again.
    if (result.reason === 'gone') maybeMade.value = false
    // The replacement exists now, so a retry must not ask for one more.
    if (added) asked = { ...asked, createNew: undefined }
  }
  if ('url' in result) {
    const kind = result.created ? 'created' : 'updated'
    const said = { name: request.name ?? props.name, n: result.total }
    toasts.notify({
      kind: 'done',
      title: t(`set.export.${kind}.title`),
      text: t(`set.export.${kind}.text`, said, result.total),
      short: result.created ? t('set.export.created.short', said, result.total) : undefined,
    })
    checked.value = true
    unchecking = setTimeout(() => (checked.value = false), 1100)
    // The notification is what says it went well.
    emit('done', { state: 'done', url: result.url })
    // Once the row and the menu offer what comes next.
    await nextTick()
    return emit('finished')
  } else if (result.reason === 'expired') return emit('expired')
  else if (result.reason === 'missing') return emit('missing')
  else {
    // `confirm`: there was a whole playlist this screen did not know of. It is read, and asked about.
    if (result.reason !== 'confirm') outcome.value = result
    if (result.reason === 'partial') {
      halfway = toasts.notify({
        kind: 'error',
        title: t('set.export.partial.short'),
        text: t('set.export.partial.progress', { added: result.added, total: result.total }),
      })
    }
    emit('reread')
  }
  await nextTick()
  box.value?.focus()
  if ('reason' in result && result.reason === 'confirm') updateDialog.value?.open()
}

function check() {
  outcome.value = null
  // The button goes away if nothing is running any more.
  box.value?.focus()
  emit('reread')
}

async function signIn() {
  loginFailure.value = await session.login()
}

/** How long to wait, in the largest unit that says it. */
function waitText(seconds: number) {
  if (seconds >= 3600) return t('set.export.wait.hours', Math.ceil(seconds / 3600))
  if (seconds >= 60) return t('set.export.wait.minutes', Math.ceil(seconds / 60))
  return t('set.export.wait.seconds', seconds)
}

/** To be said with any failure that leaves the playlist incomplete. */
const incomplete = computed(() => {
  const last = outcome.value
  if (!last || ['partial', 'gone', 'running'].includes(last.reason)) return ''
  if ('added' in last && last.added !== undefined) {
    return t('set.export.incomplete.counted', { added: last.added, total: last.total })
  }
  return props.exported?.state === 'partial' ? t('set.export.incomplete.text') : ''
})
const withIncomplete = (text: string) => [text, incomplete.value].filter(Boolean).join(' ')

const failure = computed(() => {
  const last = outcome.value
  if (last?.reason === 'limit' || last?.reason === 'quota') {
    return { title: t(`set.export.${last.reason}.title`), text: withIncomplete(t(`set.export.${last.reason}.text`, { wait: waitText(last.wait) })) }
  }
  if (notice.value === 'partial') {
    return {
      title: t('set.export.partial.title'),
      text: last?.reason === 'partial' ? t('set.export.partial.counted', { added: last.added, total: last.total }) : t('set.export.partial.text'),
    }
  }
  if (['unconfirmed', 'createUnconfirmed', 'failed', 'empty'].includes(notice.value ?? '')) {
    return { title: t(`set.export.${notice.value}.title`), text: withIncomplete(t(`set.export.${notice.value}.text`)) }
  }
  return null
})

/** The last attempt, or the one found, was left undone and can be sent again. */
const retryable = computed(
  () =>
    notice.value !== 'gone' &&
    (props.exported?.state === 'partial' ||
      ['limit', 'quota', 'partial', 'unconfirmed', 'createUnconfirmed', 'failed'].includes(outcome.value?.reason ?? '')),
)

/** It failed before there was a playlist: trying again can be with another name. */
const renamable = computed(
  // With `createNew`, the address is of the deleted playlist.
  () => !!outcome.value && retryable.value && !maybeMade.value && (!url.value || !!asked.createNew),
)

function action(id: ActionId): SetMenuItem {
  const base = { id, spotify: true }
  if (id === 'open') return { ...base, label: t('set.export.openList'), href: url.value! }
  // Without tracks there is nothing to send; a retry says so by itself.
  const none = !props.tracks && id !== 'retry'
  const hint = {
    export: t('set.export.createHint'),
    update: t('set.export.updateHint'),
    retry: props.exported?.state === 'partial' ? t('set.export.retryHint') : undefined,
  }[id]
  return {
    ...base,
    label: t(`set.export.${id === 'export' ? 'open' : id}`),
    hint: none ? t('set.export.empty.text') : hint,
    disabled: props.busy || sending.value || none,
  }
}

/** What can be done with Spotify now, the main one first. Where each goes is up to the screen. */
const actions = computed<SetMenuItem[]>(() => {
  if (sending.value) return [action(sendingAs.value)]
  if (notice.value === 'gone') return [action('export')]
  if (retryable.value) return [action('retry'), ...(url.value ? [action('open')] : [])]
  if (!url.value) return [action('export')]
  return changed.value ? [action('update'), action('open')] : [action('open'), action('update')]
})

// What is on its way, or went wrong, is said all the same.
const resting = computed(() => props.covered && !sending.value && (!notice.value || notice.value === 'exported'))
/** Nothing to say here: not even a gap is taken. */
const silent = computed(() => !sending.value && !!props.tracks && (!notice.value || (notice.value === 'exported' && !!props.exportedTo)))

defineExpose({ actions, sending, checked, perform })
</script>

<template>
  <!-- Resting, it takes no room, not even a gap; its dialogs still open. -->
  <div :class="resting || silent ? 'contents' : 'flex flex-col gap-2'">
    <div v-show="!resting" ref="box" tabindex="-1" class="flex flex-col gap-2 empty:not-focus:hidden" data-export-status>
      <div v-if="sending" role="status" class="flex flex-col gap-1">
        <strong>{{ t('set.export.sending', tracks) }}</strong>
        <progress class="h-2.5 w-full accent-solid" :aria-label="t('set.export.progress')" />
      </div>
      <template v-else>
        <Teleport v-if="notice === 'exported'" :to="exportedTo" :disabled="!exportedTo">
          <AppNotice
            :kind="changed ? 'warning' : 'success'"
            :title="t(`set.export.${changed ? 'changed' : 'exported'}.title`)"
            :text="t(`set.export.${changed ? 'changed' : 'exported'}.text`)"
          />
        </Teleport>
        <AppNotice v-else-if="notice === 'running'" kind="warning" :title="t('set.export.running.title')" :text="t('set.export.running.text')">
          <div><button type="button" class="btn" @click="check">{{ t('set.export.running.check') }}</button></div>
        </AppNotice>
        <SetLine v-else-if="notice === 'gone'" :title="t('set.export.gone.title')" :text="t('set.export.gone.text')" />
        <AppNotice v-else-if="notice === 'permission'" kind="error" :title="t('set.export.permission.title')" :text="withIncomplete(t('set.export.permission.text'))">
          <div><button type="button" class="btn btn-primary" data-sign-in @click="signIn">{{ t('set.export.permission.enter') }}</button></div>
          <AcceptTerms new-tab />
          <p v-if="loginFailure" role="alert" class="text-13 text-danger">{{ t(`access.states.${loginFailure}.text`) }}</p>
        </AppNotice>
        <AppNotice v-else-if="failure" kind="error" :title="failure.title" :text="failure.text">
          <div v-if="renamable">
            <button type="button" class="btn btn-line" data-change-name :aria-disabled="busy" @click="askName(asked.name ?? name)">
              {{ t('set.export.changeName') }}
            </button>
          </div>
        </AppNotice>
      </template>
    </div>
    <p v-if="!tracks" id="nothing-to-export" class="text-13 text-muted">{{ t('set.export.empty.text') }}</p>

    <AppDialog ref="exportDialog" :title="t('set.export.open')">
      <form class="flex flex-col gap-4" novalidate data-export-form @submit.prevent="create">
        <SpotifyLogo />
        <p>{{ [t('set.export.creates', tracks), gapsText].filter(Boolean).join(' ') }}</p>
        <div class="flex flex-col gap-1">
          <label for="playlist-name" class="font-strong">{{ t('set.export.name') }}</label>
          <input
            id="playlist-name"
            ref="nameField"
            v-model="playlistName"
            type="text"
            autocomplete="off"
            class="min-h-11 w-full rounded-lg border border-line bg-canvas px-3 aria-invalid:border-danger"
            :aria-invalid="invalidName"
            :aria-describedby="invalidName ? 'playlist-name-error' : undefined"
          />
          <p v-if="invalidName" id="playlist-name-error" role="alert" class="text-13 text-danger">{{ t('set.rename.invalid') }}</p>
        </div>
        <div class="flex flex-wrap gap-2">
          <button type="submit" class="btn btn-primary">{{ t('set.export.confirm') }}</button>
          <button type="button" class="btn btn-line" @click="exportDialog?.close()">{{ t('set.export.cancel') }}</button>
        </div>
      </form>
    </AppDialog>

    <AppDialog ref="updateDialog" :title="t('set.export.updateTitle')">
      <SpotifyLogo />
      <p class="wrap-anywhere">{{ [t('set.export.replaces', { name, n: tracks }, tracks), gapsText].filter(Boolean).join(' ') }}</p>
      <div class="flex flex-wrap gap-2">
        <button type="button" class="btn btn-primary" data-confirm @click="update">{{ t('set.export.updateConfirm') }}</button>
        <button type="button" class="btn btn-line" @click="updateDialog?.close()">{{ t('set.export.cancel') }}</button>
      </div>
    </AppDialog>
  </div>
</template>

<script setup lang="ts">
import type { Invitation } from '@setcraft/shared'
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import AppDialog from '../components/AppDialog.vue'
import AppNotice from '../components/AppNotice.vue'
import SetLine from '../components/SetLine.vue'
import SkeletonBlock from '../components/SkeletonBlock.vue'
import { useInvitationsStore, type ActionResult } from '../stores/invitations'
import { useToastsStore } from '../stores/toasts'

const { t, locale } = useI18n()
const router = useRouter()
const store = useInvitationsStore()

const label = ref('')
const missingLabel = ref(false)
const toasts = useToastsStore()
/** The notification of the last failure, to take it back when trying again. */
let failure: number | undefined
const busy = ref(false)
const copied = ref<'yes' | 'no' | null>(null)
/** Whose invitation the dialog is about. */
const asking = ref<Invitation | null>(null)
const dialog = useTemplateRef('dialog')
const labelField = useTemplateRef<HTMLInputElement>('labelField')
const linkField = useTemplateRef<HTMLInputElement>('linkField')
const copyButton = useTemplateRef<HTMLButtonElement>('copyButton')
const title = useTemplateRef<HTMLHeadingElement>('title')
const listTitle = useTemplateRef<HTMLHeadingElement>('listTitle')
const fullNotice = useTemplateRef<HTMLDivElement>('fullNotice')
const withdrawnNotice = useTemplateRef<HTMLDivElement>('withdrawnNotice')

/** What the dialog asks: who is in loses the access, a pending link is revoked. */
const ending = computed(() => (asking.value?.status === 'used' ? 'withdraw' : 'revoke'))
const taken = computed(() => store.seats.people + store.seats.pending)
const full = computed(() => taken.value >= store.seats.max)
const seat = (index: number) =>
  index < store.seats.people ? 'taken' : index < taken.value ? 'pending' : 'free'
const seatStyle = { taken: 'bg-ink', pending: 'seat-pending', free: 'bg-surface' }

// Ring, disc and dash, next to the name of the state.
const marks = {
  pending: 'size-2 rounded-full border-2',
  used: 'size-2 rounded-full bg-current',
  expired: 'w-2 border-t-2',
  revoked: 'w-2 border-t-2',
  left: 'w-2 border-t-2',
}

const day = (date: string, month: 'short' | 'long' = 'short') =>
  new Intl.DateTimeFormat(locale.value, { day: 'numeric', month }).format(new Date(date))

/** Calendar days from today: 0 for what expires today. */
function daysLeft(date: string) {
  const midnight = (value: Date) => new Date(value).setHours(0, 0, 0, 0)
  // Rounded: a day with a clock change does not last 24 hours.
  return Math.max(0, Math.round((midnight(new Date(date)) - midnight(new Date())) / 86_400_000))
}

function when(invitation: Invitation) {
  const { status, expiresAt, usedAt, revokedAt } = invitation
  if (status === 'used') return t('invitations.when.used', { date: day(usedAt!) })
  if (status === 'revoked') return t('invitations.when.revoked', { date: day(revokedAt!) })
  if (status === 'pending') return t('invitations.when.pending', daysLeft(expiresAt))
  return t(`invitations.when.${status}`, { date: day(expiresAt) })
}

// An answer that arrives after leaving must not move whoever is elsewhere.
let here = true
onUnmounted(() => (here = false))

/** Runs one action at a time, and says if it could not be done. */
async function run(action: () => Promise<ActionResult>) {
  if (busy.value) return null
  busy.value = true
  toasts.dismiss(failure)
  const result = await action()
  busy.value = false
  if (!here) return null
  if (result === 'expired') await router.push('/entrar')
  return result
}

async function create() {
  missingLabel.value = !label.value.trim()
  if (missingLabel.value) return labelField.value?.focus()
  copied.value = null
  const result = await run(() => store.create(label.value))
  if (result === 'failed') return sayFailure()
  if (result === 'conflict') {
    // The seats ran out meanwhile: the form is gone, and the notice says why.
    await nextTick()
    return fullNotice.value?.focus()
  }
  if (result !== 'done') return
  label.value = ''
  await nextTick()
  copyButton.value?.focus()
}

async function copy() {
  try {
    await navigator.clipboard.writeText(store.created!.link)
    copied.value = 'yes'
  } catch {
    // No permission: left selected, to be copied by hand.
    linkField.value?.select()
    copied.value = 'no'
  }
}

/** Takes the focus, so it is said once the dialog, which gives the focus back, is closed. */
function sayFailure() {
  failure = toasts.notify({ kind: 'error', title: t('invitations.failed.title'), text: t('invitations.failed.text'), focus: 'toast' })
}

/** After a change the button that was used is gone, so the focus goes to the list. */
async function follow(result: ActionResult | null) {
  if (result === 'failed') return sayFailure()
  if (result !== 'done' && result !== 'conflict') return
  await nextTick()
  listTitle.value?.focus()
}

function ask(invitation: Invitation) {
  // The confirmation could not be carried out, and closing it would look done.
  if (busy.value) return
  asking.value = invitation
  dialog.value?.open()
}

async function confirm() {
  const { id, label } = asking.value!
  const how = ending.value
  const reminded = new Set(store.withdrawn)
  const result = await run(() => (how === 'withdraw' ? store.withdraw(id, label) : store.revoke(id)))
  // Closing gives the focus back to the opener, so it is moved afterwards.
  dialog.value?.close()
  // Only a new reminder takes the focus: an earlier one stays where it is.
  if (store.withdrawn.some((person) => !reminded.has(person))) return focusWithdrawn()
  await follow(result)
}

/** Takes the user to the reminder of a withdrawal, if there is one. */
async function focusWithdrawn() {
  if (!store.withdrawn.length) return
  await nextTick()
  withdrawnNotice.value?.focus()
}

async function remove(id: string) {
  await follow(await run(() => store.remove(id)))
}

async function registered(id: string) {
  await follow(await run(() => store.registered(id)))
}

/** Reminders already on screen do not take the focus again. */
async function load(seen = new Set<string>()) {
  if ((await store.load()) === 'expired') await router.push('/entrar')
  else if (store.withdrawn.some((person) => !seen.has(person.id))) await focusWithdrawn()
}

async function reload() {
  // The button goes away with the notice, so the focus goes to the title.
  title.value?.focus()
  await load(new Set(store.withdrawn.map((person) => person.id)))
}

onMounted(() => load())
onUnmounted(() => {
  store.forgetLink()
  store.dismissWithdrawn()
})
</script>

<template>
  <main class="flex flex-col gap-3">
    <h1 ref="title" tabindex="-1" class="text-28 leading-tight font-heavy tracking-display">{{ t('invitations.title') }}</h1>

    <div v-if="store.withdrawn.length" ref="withdrawnNotice" tabindex="-1" class="flex flex-col gap-2 rounded-row">
      <SetLine
        v-for="person in store.withdrawn"
        :key="person.id"
        :title="t('invitations.withdrawn.title', { label: person.label })"
        :text="t('invitations.withdrawn.text')"
      >
        <a href="https://developer.spotify.com/dashboard" rel="noreferrer" class="btn btn-line ml-auto px-3 text-13">
          {{ t('invitations.panel') }}
        </a>
      </SetLine>
    </div>

    <div v-if="store.status === 'loading'" role="status" class="flex flex-col gap-2">
      <span class="sr-only">{{ t('invitations.loading') }}</span>
      <SkeletonBlock v-for="n in 3" :key="n" class="h-24" />
    </div>

    <AppNotice
      v-else-if="store.status === 'error'"
      kind="error"
      :title="t('invitations.error.title')"
      :text="t('invitations.error.text')"
    >
      <div>
        <button type="button" class="btn btn-line" @click="reload">{{ t('invitations.error.reload') }}</button>
      </div>
    </AppNotice>

    <template v-else>
      <div class="grid grid-cols-5 gap-1" aria-hidden="true">
        <span
          v-for="(_, index) in store.seats.max"
          :key="index"
          :data-seat="seat(index)"
          class="h-3 rounded-(--r-4) border border-ink"
          :class="seatStyle[seat(index)]"
        />
      </div>
      <p class="text-13">
        <strong class="font-strong tabular-nums">{{ t('invitations.seats', { taken, max: store.seats.max }) }}</strong>
        {{ ' ' }}
        <span>({{ t('invitations.people', store.seats.people) }}, {{ t('invitations.pending', store.seats.pending) }})</span>
      </p>

      <div v-if="store.created" class="flex flex-col items-start gap-1.5 rounded-row border border-l-3 border-hair border-l-ink bg-surface px-4 py-3 wrap-anywhere">
        <strong class="font-strong" role="status">
          {{ t('invitations.created.title', { label: store.created.label }) }}
        </strong>
        <p id="invitation-once">
          {{ t('invitations.created.text', { date: day(store.created.expiresAt, 'long') }) }}
        </p>
        <label for="invitation-link" class="sr-only">{{ t('invitations.created.field') }}</label>
        <input
          id="invitation-link"
          ref="linkField"
          readonly
          class="min-h-11 w-full rounded-full border border-line bg-surface px-4 text-(length:--fs-input)"
          :value="store.created.link"
        />
        <div class="flex flex-wrap items-center gap-2">
          <button
            ref="copyButton"
            type="button"
            class="btn btn-primary"
            aria-describedby="invitation-once"
            @click="copy"
          >
            {{ t('invitations.created.copy') }}
          </button>
          <span role="status">{{ copied ? t(`invitations.created.copied.${copied}`) : '' }}</span>
        </div>
        <p class="text-13 text-muted">{{ t('invitations.created.reminder') }}</p>
      </div>

      <div v-if="full" ref="fullNotice" tabindex="-1" class="rounded-row">
        <AppNotice
          kind="warning"
          :title="t('invitations.full.title')"
          :text="t(store.seats.pending ? 'invitations.full.text' : 'invitations.full.textNoPending')"
        />
      </div>
      <form v-else class="glass-card items-start" novalidate @submit.prevent="create">
        <h2 class="text-17 font-strong tracking-title">{{ t('invitations.form.title') }}</h2>
        <div class="flex flex-col gap-1 self-stretch">
          <label for="invitation-label" class="font-strong">{{ t('invitations.form.label') }}</label>
          <input
            id="invitation-label"
            ref="labelField"
            v-model="label"
            maxlength="40"
            autocomplete="off"
            required
            class="min-h-11 w-full rounded-full border border-line bg-surface px-4 text-(length:--fs-input) aria-invalid:border-2 aria-invalid:border-danger"
            :placeholder="t('invitations.form.placeholder')"
            :aria-invalid="missingLabel"
            :aria-describedby="missingLabel ? 'label-error label-hint' : 'label-hint'"
          />
          <span v-if="missingLabel" id="label-error" role="alert" class="text-13 font-strong text-danger">
            {{ t('invitations.form.missing') }}
          </span>
        </div>
        <span id="label-hint" class="text-13 text-muted">{{ t('invitations.form.hint') }}</span>
        <button type="submit" class="btn btn-primary" :aria-disabled="busy">{{ t('invitations.form.create') }}</button>
      </form>

      <div v-if="!store.list.length" class="glass-card">
        <h2 ref="listTitle" tabindex="-1" class="text-17 font-strong tracking-title">{{ t('invitations.empty.title') }}</h2>
        <p>{{ t('invitations.empty.text') }}</p>
      </div>
      <section v-else class="flex flex-col gap-2">
        <h2 ref="listTitle" tabindex="-1" class="text-17 font-strong tracking-title">{{ t('invitations.list') }}</h2>
        <ul class="flex flex-col gap-2">
          <li v-for="invitation in store.list" :key="invitation.id" class="glass-card">
            <div class="flex min-h-11 flex-wrap items-center justify-between gap-2">
              <h3 class="min-w-0 text-17 font-strong tracking-title wrap-anywhere">{{ invitation.label }}</h3>
              <span class="inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-0.5 text-12 font-strong whitespace-nowrap">
                <span aria-hidden="true" :data-mark="invitation.status" :class="marks[invitation.status]" />
                {{ t(`invitations.status.${invitation.status}`) }}
              </span>
            </div>
            <template v-if="invitation.rejectedAt">
              <p class="flex items-start gap-2 text-13">
                <span aria-hidden="true" class="grid size-5 shrink-0 place-items-center rounded-full bg-alert font-heavy text-on-alert">!</span>
                <span class="min-w-0">{{ t('invitations.rejected.text', { date: day(invitation.rejectedAt) }) }}</span>
              </p>
              <div class="flex flex-wrap items-center justify-between gap-2">
                <a
                  href="https://developer.spotify.com/dashboard"
                  rel="noreferrer"
                  class="inline-flex min-h-11 items-center underline underline-offset-3"
                >
                  {{ t('invitations.panel') }}
                </a>
                <button
                  type="button"
                  class="btn btn-line"
                  :aria-label="t('invitations.rejected.doneOf', { label: invitation.label })"
                  :aria-disabled="busy"
                  @click="registered(invitation.id)"
                >
                  {{ t('invitations.rejected.done') }}
                </button>
              </div>
            </template>
            <div class="flex min-h-11 flex-wrap items-center justify-between gap-2">
              <span class="text-13 text-muted">{{ when(invitation) }}</span>
              <button
                v-if="invitation.status === 'pending'"
                type="button"
                class="btn btn-danger"
                :aria-label="t('invitations.revoke.of', { label: invitation.label })"
                :aria-disabled="busy"
                @click="ask(invitation)"
              >
                {{ t('invitations.revoke.open') }}
              </button>
              <button
                v-else-if="invitation.status === 'used'"
                type="button"
                class="btn btn-danger"
                :aria-label="t('invitations.withdraw.of', { label: invitation.label })"
                :aria-disabled="busy"
                @click="ask(invitation)"
              >
                {{ t('invitations.withdraw.open') }}
              </button>
              <button
                v-else
                type="button"
                class="btn btn-line"
                :aria-label="t('invitations.removeOf', { label: invitation.label })"
                :aria-disabled="busy"
                @click="remove(invitation.id)"
              >
                {{ t('invitations.remove') }}
              </button>
            </div>
            <a
              v-if="invitation.status === 'left'"
              href="https://developer.spotify.com/dashboard"
              rel="noreferrer"
              class="inline-flex min-h-11 items-center self-start underline underline-offset-3"
            >
              {{ t('invitations.panel') }}
            </a>
          </li>
        </ul>
      </section>
    </template>

    <AppDialog ref="dialog" :title="t(`invitations.${ending}.title`, { label: asking?.label })" :busy="busy">
      <p>{{ t(`invitations.${ending}.text`) }}</p>
      <p v-if="ending === 'withdraw'" class="text-13 text-muted">{{ t('invitations.withdraw.kept') }}</p>
      <div class="flex flex-wrap gap-2">
        <button
          type="button"
          class="btn btn-danger-solid"
          :aria-disabled="busy"
          @click="confirm"
        >
          {{ t(`invitations.${ending}.confirm`) }}
        </button>
        <button type="button" class="btn btn-line" :aria-disabled="busy" @click="busy || dialog?.close()">
          {{ t(`invitations.${ending}.cancel`) }}
        </button>
      </div>
    </AppDialog>
  </main>
</template>

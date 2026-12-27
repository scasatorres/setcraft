<script setup lang="ts">
import type { Invitation } from '@setcraft/shared'
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import AppDialog from '../components/AppDialog.vue'
import AppNotice from '../components/AppNotice.vue'
import { useInvitationsStore, type ActionResult } from '../stores/invitations'
import { useToastsStore } from '../stores/toasts'
import SkeletonBlock from '../components/SkeletonBlock.vue'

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
const listTitle = useTemplateRef<HTMLHeadingElement>('listTitle')
const fullNotice = useTemplateRef<HTMLDivElement>('fullNotice')
const withdrawnNotice = useTemplateRef<HTMLDivElement>('withdrawnNotice')

/** What the dialog asks: who is in loses the access, a pending link is revoked. */
const ending = computed(() => (asking.value?.status === 'used' ? 'withdraw' : 'revoke'))
const taken = computed(() => store.seats.people + store.seats.pending)
const full = computed(() => taken.value >= store.seats.max)
const seatKind = (index: number) =>
  index < store.seats.people ? 'bg-up border-up' : index < taken.value ? 'seat-pending' : 'border-line'

const marks = {
  pending: 'text-warn before:rounded-full',
  used: 'text-up before:rounded-full before:bg-current',
  expired: 'text-muted before:h-0',
  revoked: 'text-muted before:h-0',
  left: 'text-muted before:h-0',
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
  store.dismissWithdrawn()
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
  const result = await run(() => (how === 'withdraw' ? store.withdraw(id, label) : store.revoke(id)))
  // Closing gives the focus back to the opener, so it is moved afterwards.
  dialog.value?.close()
  if (await focusWithdrawn()) return
  await follow(result)
}

/** Says whether there is a withdrawal to remind of, and takes the user to it. */
async function focusWithdrawn() {
  if (!store.withdrawn.length) return false
  await nextTick()
  withdrawnNotice.value?.focus()
  return true
}

async function remove(id: string) {
  await follow(await run(() => store.remove(id)))
}

async function registered(id: string) {
  await follow(await run(() => store.registered(id)))
}

async function load() {
  if ((await store.load()) === 'expired') await router.push('/entrar')
  else await focusWithdrawn()
}

onMounted(load)
onUnmounted(() => {
  store.forgetLink()
  store.dismissWithdrawn()
})
</script>

<template>
  <main class="flex flex-col gap-8">
    <div class="flex flex-col gap-4">
      <h1 class="text-[1.75rem] leading-tight font-bold">{{ t('invitations.title') }}</h1>
      <div v-if="store.status === 'ready'" class="flex flex-col gap-2">
        <div class="grid grid-cols-5 gap-1" aria-hidden="true">
          <span v-for="(_, index) in store.seats.max" :key="index" class="h-3 rounded-xs border" :class="seatKind(index)" />
        </div>
        <p class="text-sm">
          <strong class="tabular-nums">{{ t('invitations.seats', { taken, max: store.seats.max }) }}</strong>
          {{ ' ' }}
          <span>
            ({{ t('invitations.people', store.seats.people) }}, {{ t('invitations.pending', store.seats.pending) }})
          </span>
        </p>
      </div>
    </div>

    <div v-if="store.withdrawn.length" ref="withdrawnNotice" tabindex="-1" class="flex flex-col gap-2">
      <AppNotice
        v-for="person in store.withdrawn"
        :key="person.id"
        kind="success"
        :title="t('invitations.withdrawn.title', { label: person.label })"
        :text="t('invitations.withdrawn.text')"
      >
        <a
          href="https://developer.spotify.com/dashboard"
          rel="noreferrer"
          class="inline-flex min-h-11 items-center self-start text-neon underline underline-offset-3"
        >
          {{ t('invitations.panel') }}
        </a>
      </AppNotice>
    </div>

    <div v-if="store.status === 'loading'" role="status" class="flex flex-col gap-2">
      <span class="sr-only">{{ t('invitations.loading') }}</span>
      <SkeletonBlock class="h-20" />
      <SkeletonBlock class="h-20" />
    </div>

    <AppNotice
      v-else-if="store.status === 'error'"
      kind="error"
      :title="t('invitations.error.title')"
      :text="t('invitations.error.text')"
    >
      <div>
        <button type="button" class="btn" @click="load">{{ t('invitations.error.reload') }}</button>
      </div>
    </AppNotice>

    <template v-else>
      <div v-if="store.created" class="flex flex-col gap-2 rounded-lg border border-l-4 border-up bg-deck px-4 py-3">
        <strong class="text-up wrap-anywhere" role="status">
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
          class="min-h-11 w-full rounded-lg border border-line bg-booth px-3"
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
        <p class="text-sm text-muted">{{ t('invitations.created.reminder') }}</p>
      </div>

      <div v-if="full" ref="fullNotice" tabindex="-1">
        <AppNotice
          kind="warning"
          :title="t('invitations.full.title')"
          :text="t(store.seats.pending ? 'invitations.full.text' : 'invitations.full.textNoPending')"
        />
      </div>
      <form v-else class="flex flex-col gap-4 rounded-xl border border-edge bg-deck p-4" novalidate @submit.prevent="create">
        <h2 class="text-xl font-semibold">{{ t('invitations.form.title') }}</h2>
        <div class="flex flex-col gap-1">
          <label for="invitation-label" class="text-[0.9375rem] font-semibold">{{ t('invitations.form.label') }}</label>
          <input
            id="invitation-label"
            ref="labelField"
            v-model="label"
            maxlength="40"
            autocomplete="off"
            required
            class="min-h-11 w-full rounded-lg border border-line bg-booth px-3 aria-invalid:border-2 aria-invalid:border-down"
            :placeholder="t('invitations.form.placeholder')"
            :aria-invalid="missingLabel"
            :aria-describedby="missingLabel ? 'label-error label-hint' : 'label-hint'"
          />
          <span v-if="missingLabel" id="label-error" role="alert" class="text-sm font-medium text-down">
            {{ t('invitations.form.missing') }}
          </span>
        </div>
        <span id="label-hint" class="text-sm text-muted">{{ t('invitations.form.hint') }}</span>
        <div>
          <button type="submit" class="btn btn-primary" :aria-disabled="busy">{{ t('invitations.form.create') }}</button>
        </div>
      </form>

      <div v-if="!store.list.length" class="flex flex-col gap-2">
        <h2 ref="listTitle" tabindex="-1" class="text-xl font-semibold">{{ t('invitations.empty.title') }}</h2>
        <p>{{ t('invitations.empty.text') }}</p>
      </div>
      <section v-else class="flex flex-col gap-2">
        <h2 ref="listTitle" tabindex="-1" class="text-xl font-semibold">{{ t('invitations.list') }}</h2>
        <ul class="flex flex-col gap-2">
          <li v-for="invitation in store.list" :key="invitation.id" class="flex flex-col gap-2.5 rounded-xl border border-edge bg-deck p-4">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h3 class="font-semibold wrap-anywhere">{{ invitation.label }}</h3>
              <span
                class="inline-flex items-center gap-1.5 text-sm font-semibold before:size-2.5 before:border-2 before:border-current"
                :class="marks[invitation.status]"
              >
                {{ t(`invitations.status.${invitation.status}`) }}
              </span>
            </div>
            <div v-if="invitation.rejectedAt" class="flex flex-col gap-1">
              <p class="text-sm text-warn">
                <strong aria-hidden="true">! </strong>
                {{ t('invitations.rejected.text', { date: day(invitation.rejectedAt) }) }}
              </p>
              <div class="flex flex-wrap items-center justify-between gap-2">
                <a
                  href="https://developer.spotify.com/dashboard"
                  rel="noreferrer"
                  class="inline-flex min-h-11 items-center text-sm text-neon underline underline-offset-3"
                >
                  {{ t('invitations.panel') }}
                </a>
                <button
                  type="button"
                  class="btn"
                  :aria-label="t('invitations.rejected.doneOf', { label: invitation.label })"
                  :aria-disabled="busy"
                  @click="registered(invitation.id)"
                >
                  {{ t('invitations.rejected.done') }}
                </button>
              </div>
            </div>
            <!-- Who left has more to read: the text goes on its own, above the two actions. -->
            <p v-if="invitation.status === 'left'" class="text-sm text-muted">{{ when(invitation) }}</p>
            <!-- One row even on narrow screens: there the text of the link wraps instead. -->
            <div
              class="flex items-center justify-between gap-2"
              :class="invitation.status === 'left' ? '' : 'flex-wrap'"
            >
              <a
                v-if="invitation.status === 'left'"
                href="https://developer.spotify.com/dashboard"
                rel="noreferrer"
                class="inline-flex min-h-11 items-center text-sm text-neon underline underline-offset-3"
              >
                {{ t('invitations.panel') }}
              </a>
              <span v-else class="text-sm text-muted">{{ when(invitation) }}</span>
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
                class="btn shrink-0"
                :aria-label="t('invitations.removeOf', { label: invitation.label })"
                :aria-disabled="busy"
                @click="remove(invitation.id)"
              >
                {{ t('invitations.remove') }}
              </button>
            </div>
          </li>
        </ul>
      </section>
    </template>

    <AppDialog ref="dialog" :title="t(`invitations.${ending}.title`, { label: asking?.label })" :busy="busy">
      <p>{{ t(`invitations.${ending}.text`) }}</p>
      <p v-if="ending === 'withdraw'" class="text-sm text-muted">{{ t('invitations.withdraw.kept') }}</p>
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

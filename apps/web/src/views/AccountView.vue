<script setup lang="ts">
import { ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import AppNotice from '../components/AppNotice.vue'
import { locales, type Locale } from '../locale'
import { useSessionStore } from '../stores/session'
import { useLanguage } from '../useLanguage'

const { t } = useI18n()
const { locale, choose } = useLanguage()
const router = useRouter()
const session = useSessionStore()

const languageChanged = ref(false)
const logoutFailed = ref(false)
const deleteFailed = ref(false)
const understood = ref(false)
const deleting = ref(false)
const dialog = useTemplateRef<HTMLDialogElement>('dialog')

function changeLanguage(next: Locale) {
  choose(next)
  languageChanged.value = true
}

async function logout() {
  logoutFailed.value = false
  if (await session.logout()) await router.push('/entrar')
  else logoutFailed.value = true
}

function openDialog() {
  understood.value = false
  deleteFailed.value = false
  dialog.value?.showModal()
}

async function deleteData() {
  if (!understood.value || deleting.value) return
  deleting.value = true
  const result = await session.deleteData()
  deleting.value = false
  dialog.value?.close()
  if (result === 'failed') deleteFailed.value = true
  else await router.push({ path: '/entrar', query: result === 'deleted' ? { estado: 'borrado' } : {} })
}

// The dialog cannot be dismissed while the data is being deleted.
function cancel(event: Event) {
  if (deleting.value) event.preventDefault()
}
</script>

<template>
  <main class="flex flex-col gap-8">
    <h1 class="text-[1.75rem] leading-tight font-bold">{{ t('account.title') }}</h1>

    <AppNotice
      v-if="languageChanged"
      kind="success"
      :title="t('account.languageChanged.title')"
      :text="t('account.languageChanged.text')"
    />

    <fieldset>
      <legend class="mb-3 text-xl font-semibold">{{ t('language.label') }}</legend>
      <div class="grid grid-cols-2 gap-2">
        <label
          v-for="option in locales"
          :key="option"
          :lang="option"
          class="flex min-h-14 cursor-pointer items-center gap-2.5 rounded-lg border border-line px-3 font-semibold has-checked:border-neon has-checked:bg-neon/10"
        >
          <input
            type="radio"
            name="language"
            class="size-5 accent-neon"
            :value="option"
            :checked="locale === option"
            @change="changeLanguage(option)"
          />
          {{ t(`language.${option}`) }}
        </label>
      </div>
    </fieldset>

    <section class="flex flex-col gap-2">
      <h2 class="text-xl font-semibold">{{ t('account.device.title') }}</h2>
      <p class="text-sm text-muted">{{ t('account.device.text') }}</p>
      <AppNotice
        v-if="logoutFailed"
        kind="error"
        :title="t('account.device.failedTitle')"
        :text="t('account.device.failedText')"
      />
      <div>
        <button type="button" class="btn" @click="logout">{{ t('account.device.logout') }}</button>
      </div>
    </section>

    <section class="flex flex-col gap-2 rounded-xl border border-edge bg-deck p-4">
      <h2 class="text-xl font-semibold">{{ t('account.data.title') }}</h2>
      <p class="text-sm text-muted">{{ t('account.data.text') }}</p>
      <AppNotice
        v-if="deleteFailed"
        kind="error"
        :title="t('account.data.failedTitle')"
        :text="t('account.data.failedText')"
      />
      <div>
        <button type="button" class="btn btn-danger" @click="openDialog">{{ t('account.data.open') }}</button>
      </div>
    </section>

    <dialog
      ref="dialog"
      aria-labelledby="delete-title"
      class="mx-auto mt-auto mb-0 max-h-[85dvh] w-full max-w-full overscroll-contain rounded-t-2xl border border-line bg-deck px-4 py-5 text-ink backdrop:bg-black/75 md:my-auto md:max-w-[30rem] md:rounded-xl motion-safe:open:animate-rise"
      @cancel="cancel"
    >
      <div class="flex flex-col gap-4">
        <div class="flex items-center justify-between gap-2">
          <h2 id="delete-title" class="text-xl font-semibold">{{ t('account.dialog.title') }}</h2>
          <button
            type="button"
            class="btn border-transparent px-0 text-muted"
            :aria-label="t('account.dialog.close')"
            :aria-disabled="deleting"
            @click="deleting || dialog?.close()"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <p>{{ t('account.dialog.text') }}</p>
        <p class="text-sm text-muted">{{ t('account.dialog.kept') }}</p>
        <p v-if="deleting" role="status">{{ t('account.dialog.deleting') }}</p>
        <template v-else>
          <label class="flex min-h-11 cursor-pointer items-center gap-3">
            <input v-model="understood" type="checkbox" class="size-5 shrink-0 accent-neon" />
            {{ t('account.dialog.understood') }}
          </label>
          <div class="flex flex-wrap gap-2">
            <button
              type="button"
              class="btn border-down bg-down text-booth hover:bg-down/80"
              :aria-disabled="!understood"
              @click="deleteData"
            >
              {{ t('account.dialog.confirm') }}
            </button>
            <button type="button" class="btn" @click="dialog?.close()">{{ t('account.dialog.cancel') }}</button>
          </div>
        </template>
      </div>
    </dialog>
  </main>
</template>

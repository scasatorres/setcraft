<script setup lang="ts">
import { ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import AppDialog from '../components/AppDialog.vue'
import AppearanceCard from '../components/AppearanceCard.vue'
import BanList from '../components/BanList.vue'
import CorrectionList from '../components/CorrectionList.vue'
import { locales, type Locale } from '../locale'
import { useSessionStore } from '../stores/session'
import { useToastsStore } from '../stores/toasts'
import { useLanguage } from '../useLanguage'
import SegmentedControl from '../components/SegmentedControl.vue'

const { t } = useI18n()
const { locale, choose } = useLanguage()
const router = useRouter()
const session = useSessionStore()

const toasts = useToastsStore()
/** The notification of the last failure, to take it back when trying again. */
let failure: number | undefined
const understood = ref(false)
const deleting = ref(false)
const dialog = useTemplateRef('dialog')

function changeLanguage(next: Locale) {
  choose(next)
  toasts.notify({ kind: 'done', title: t('account.languageChanged.title'), text: t('account.languageChanged.text') })
}

async function logout() {
  toasts.dismiss(failure)
  if (await session.logout()) await router.push('/entrar')
  else failure = toasts.notify({ kind: 'error', title: t('account.device.failedTitle'), text: t('account.device.failedText') })
}

function openDialog() {
  understood.value = false
  toasts.dismiss(failure)
  dialog.value?.open()
}

async function deleteData() {
  if (!understood.value || deleting.value) return
  deleting.value = true
  const result = await session.deleteData()
  deleting.value = false
  dialog.value?.close()
  if (result === 'failed') failure = toasts.notify({ kind: 'error', title: t('account.data.failedTitle'), text: t('account.data.failedText') })
  else await router.push({ path: '/entrar', query: result === 'deleted' ? { estado: 'borrado' } : {} })
}
</script>

<template>
  <main class="flex flex-col gap-8">
    <h1 class="text-[1.75rem] leading-tight font-bold">{{ t('account.title') }}</h1>

    <SegmentedControl
      :label="t('language.label')"
      :options="locales.map((option) => ({ value: option, label: t(`language.${option}`), lang: option }))"
      :model-value="locale"
      @update:model-value="(next) => changeLanguage(next as Locale)"
    />

    <AppearanceCard />

    <BanList />

    <CorrectionList />

    <section class="flex flex-col gap-2">
      <h2 class="text-xl font-semibold">{{ t('account.device.title') }}</h2>
      <p class="text-sm">{{ t('account.device.text') }}</p>
      <div>
        <button type="button" class="btn" @click="logout">{{ t('account.device.logout') }}</button>
      </div>
    </section>

    <section class="flex flex-col gap-2 rounded-xl border border-edge bg-deck p-4">
      <h2 class="text-xl font-semibold">{{ t('account.data.title') }}</h2>
      <p class="text-sm text-muted">{{ t('account.data.text') }}</p>
      <div>
        <button type="button" class="btn btn-danger" @click="openDialog">{{ t('account.data.open') }}</button>
      </div>
    </section>

    <AppDialog ref="dialog" :title="t('account.dialog.title')" :busy="deleting">
      <p>{{ t('account.dialog.text') }}</p>
      <p class="text-sm text-muted">{{ t('account.dialog.kept') }}</p>
      <p v-if="session.role === 'member'" class="text-sm text-muted">{{ t('account.dialog.label') }}</p>
      <p v-if="deleting" role="status">{{ t('account.dialog.deleting') }}</p>
      <template v-else>
        <label class="flex min-h-11 cursor-pointer items-center gap-3">
          <input v-model="understood" type="checkbox" class="size-5 shrink-0 accent-neon" />
          {{ t('account.dialog.understood') }}
        </label>
        <div class="flex flex-wrap gap-2">
          <button
            type="button"
            class="btn btn-danger-solid"
            :aria-disabled="!understood"
            @click="deleteData"
          >
            {{ t('account.dialog.confirm') }}
          </button>
          <button type="button" class="btn btn-line" @click="dialog?.close()">{{ t('account.dialog.cancel') }}</button>
        </div>
      </template>
    </AppDialog>
  </main>
</template>

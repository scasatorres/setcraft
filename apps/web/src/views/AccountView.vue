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
import VoteList from '../components/VoteList.vue'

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
  <main class="flex flex-col gap-3">
    <h1 class="text-28 leading-tight font-heavy tracking-display">{{ t('account.title') }}</h1>

    <section class="glass-card">
      <!-- Its name is the title of the card. -->
      <SegmentedControl
        :label="t('language.label')"
        :options="locales.map((option) => ({ value: option, label: t(`language.${option}`), lang: option }))"
        :model-value="locale"
        @update:model-value="(next) => changeLanguage(next as Locale)"
      />
    </section>

    <AppearanceCard />

    <VoteList />

    <BanList />

    <CorrectionList />

    <section class="glass-card items-start">
      <h2 class="text-17 font-strong tracking-title">{{ t('account.device.title') }}</h2>
      <p class="text-13 text-muted">{{ t('account.device.text') }}</p>
      <button type="button" class="btn btn-line" @click="logout">{{ t('account.device.logout') }}</button>
    </section>

    <section class="glass-card items-start">
      <h2 class="text-17 font-strong tracking-title">{{ t('account.data.title') }}</h2>
      <p class="text-13 text-muted">{{ t('account.data.text') }}</p>
      <button type="button" class="btn btn-danger" @click="openDialog">{{ t('account.data.open') }}</button>
    </section>

    <section class="glass-card items-start">
      <h2 class="text-17 font-strong tracking-title">{{ t('legal.card') }}</h2>
      <RouterLink to="/privacidad" class="inline-flex min-h-11 items-center font-strong underline">{{ t('legal.privacy.title') }}</RouterLink>
      <RouterLink to="/condiciones" class="inline-flex min-h-11 items-center font-strong underline">{{ t('legal.terms.title') }}</RouterLink>
    </section>

    <AppDialog ref="dialog" :title="t('account.dialog.title')" :busy="deleting">
      <p>{{ t('account.dialog.text') }}</p>
      <p class="text-13 text-muted">{{ t('account.dialog.kept') }}</p>
      <p v-if="session.role === 'member'" class="text-13 text-muted">{{ t('account.dialog.label') }}</p>
      <p v-if="deleting" role="status">{{ t('account.dialog.deleting') }}</p>
      <template v-else>
        <label class="flex min-h-11 cursor-pointer items-center gap-3">
          <input v-model="understood" type="checkbox" class="size-5 shrink-0 accent-ink" />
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

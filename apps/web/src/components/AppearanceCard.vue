<script lang="ts">
/** The notification of the last failure, to take it back once saved, also after coming back. */
let failure: number | undefined
</script>

<script setup lang="ts">
import { onMounted, onUnmounted, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { useSessionStore } from '../stores/session'
import { useToastsStore } from '../stores/toasts'
import SegmentedControl from './SegmentedControl.vue'
import SwitchControl from './SwitchControl.vue'

const { t } = useI18n()
const router = useRouter()
const session = useSessionStore()
const toasts = useToastsStore()
const hint = useId()

const canGlass = window.appearance?.canGlass ?? false
// What is painted, which without a choice follows the system.
const root = document.documentElement
const glass = ref(root.dataset.glass === 'on')
const painted = new MutationObserver(() => (glass.value = root.dataset.glass === 'on'))

// An answer that arrives after leaving must not move whoever is elsewhere.
let here = true

onMounted(() => painted.observe(root, { attributeFilter: ['data-glass'] }))
onUnmounted(() => {
  here = false
  painted.disconnect()
})

async function choose(change: Parameters<typeof session.choose>[0]) {
  toasts.dismiss(failure)
  const result = await session.choose(change)
  if (result === 'expired' && here) await router.push('/entrar')
  else if (result === 'saved') toasts.dismiss(failure)
  else if (result === 'failed') {
    failure = toasts.notify({ kind: 'error', title: t('account.appearance.failed.title'), text: t('account.appearance.failed.text') })
  }
}
</script>

<template>
  <section class="glass-card">
    <h2 class="text-17 font-strong tracking-title">{{ t('account.appearance.title') }}</h2>
    <p class="text-13 text-muted">{{ t('account.appearance.text') }}</p>
    <SegmentedControl
      hide-label
      :label="t('account.appearance.theme')"
      :options="(['light', 'dark', 'system'] as const).map((value) => ({ value, label: t(`account.appearance.${value}`) }))"
      :model-value="session.appearance.theme ?? 'system'"
      @update:model-value="(next) => choose({ theme: next === 'system' ? null : next })"
    />
    <div class="flex flex-col items-start">
      <SwitchControl
        :label="t('account.appearance.glass')"
        :model-value="glass"
        :disabled="!canGlass"
        :aria-describedby="hint"
        @update:model-value="(next) => choose({ glass: next })"
      />
      <p :id="hint" class="text-13 text-muted">
        {{ t(canGlass ? 'account.appearance.glassHint' : 'account.appearance.glassUnsupported') }}
      </p>
    </div>
  </section>
</template>

<script setup lang="ts">
import type { TrackRef } from '@setcraft/shared'
import { nextTick, onUnmounted, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { noTrackAddition } from '../additions'
import { useTracksStore } from '../stores/tracks'
import AppDialog from './AppDialog.vue'
import MustHavePanel from './MustHavePanel.vue'

/** Looks for a track to add to the saved set, and checks that the catalog knows it. */
defineProps<{ chosen: TrackRef[] }>()

/** `gapId`: the gap it was asked from. */
const emit = defineEmits<{ add: [track: TrackRef, gapId: string | undefined] }>()

const { t } = useI18n()
const router = useRouter()
const store = useTracksStore()
const dialog = useTemplateRef('dialog')
const panel = useTemplateRef<InstanceType<typeof MustHavePanel>>('panel')

const addition = ref(noTrackAddition())
let gapId: string | undefined
/** Each opening starts with an empty search. */
const opening = ref(0)

// An answer that arrives after leaving must not change the set nor move anyone.
let here = true
onUnmounted(() => (here = false))

async function open(from?: string) {
  gapId = from
  opening.value++
  addition.value = noTrackAddition()
  await nextTick()
  dialog.value?.open()
  panel.value?.focus()
}
defineExpose({ open })

/** Meanwhile the dialog does not close: nothing else can be sent. */
async function add(track: TrackRef) {
  addition.value = { ...noTrackAddition(), adding: track.id }
  const result = await store.add(track.id)
  if (!here) return
  addition.value = noTrackAddition()
  if (result === 'expired') return router.push('/entrar')
  if (typeof result === 'string') {
    addition.value.failure = { reason: result, title: track.title }
    return
  }
  dialog.value?.close()
  emit('add', result, gapId)
}
</script>

<template>
  <AppDialog ref="dialog" :title="t('set.mustHave.open')" :busy="addition.adding !== null">
    <MustHavePanel
      :key="opening"
      ref="panel"
      in-set
      :chosen="chosen"
      :addition="addition"
      :over="null"
      @add="add"
      @dismiss="addition.failure = null"
    />
  </AppDialog>
</template>

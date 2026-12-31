import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'

export interface ToastAction {
  label: string
  /** Where it leads, when it is a link. */
  to?: string
  /** `false` when it cannot run now: the notification stays. */
  run?: () => unknown
  /** Below 64rem it is only the drawing of going back. */
  undo?: boolean
}

export interface Toast {
  kind: 'done' | 'warning' | 'error'
  title?: string
  text: string
  /** Said instead of `text` below 75rem. */
  short?: string
  /** Only said, after `text`: not shown. */
  detail?: string
  action?: ToastAction
  /** It appears with the focus, on itself or on its action: what was pressed is gone. */
  focus?: 'toast' | 'action'
}

/** Every notification of the app: one at a time, so a new one replaces the last. */
export const useToastsStore = defineStore('toasts', () => {
  const current = shallowRef<(Toast & { id: number }) | null>(null)
  /** An operation under way: it lasts as long as it does, under the others. */
  const progress = ref<{ title: string; text: string } | null>(null)
  let last = 0
  /** The open modal that shows them: outside of it they would be inert. */
  const host = shallowRef<HTMLElement | null>(null)

  /** The id, to take back this one and not one that replaced it. */
  function notify(toast: Toast) {
    current.value = { ...toast, id: ++last }
    return last
  }

  function dismiss(id: number | undefined) {
    if (current.value?.id === id) current.value = null
  }

  /** Its action no longer applies; the message stays. */
  function withdraw(id: number | undefined) {
    if (current.value?.id === id) current.value = { ...current.value!, action: undefined }
  }

  return { current: computed(() => current.value), progress, host, notify, dismiss, withdraw }
})

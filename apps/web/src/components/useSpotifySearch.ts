import { nextTick, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import type { SearchFailure } from '../stores/artists'
import { useSessionStore } from '../stores/session'

/** Time without typing before searching. */
const PAUSE = 400

/** Below 64rem the panel that searches is in a sheet. */
const narrow = () => !matchMedia('(min-width: 64rem)').matches

/**
 * The search of a panel of «Crear», with its field as the template ref `field`. `find` asks
 * Spotify; `started` is told of each new search.
 */
export function useSpotifySearch<T>(find: (query: string) => Promise<T[] | SearchFailure>, started: () => void) {
  const router = useRouter()
  const session = useSessionStore()
  const field = useTemplateRef<HTMLInputElement>('field')

  const query = ref('')
  const state = ref<'idle' | 'searching' | 'done' | Exclude<SearchFailure, 'expired'>>('idle')
  const results = ref<T[]>([])
  const loginFailed = ref(false)

  /** Only the answer to the last search counts. */
  let asked = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  onUnmounted(() => clearTimeout(timer))

  async function search() {
    clearTimeout(timer)
    const text = query.value.trim()
    const turn = ++asked
    started()
    if (!text) {
      state.value = 'idle'
      return
    }
    state.value = 'searching'
    const found = await find(text)
    if (turn !== asked) return
    if (found === 'expired') return router.push('/entrar')
    if (typeof found === 'string') {
      state.value = found
      return
    }
    results.value = found
    state.value = 'done'
  }

  watch(query, () => {
    clearTimeout(timer)
    timer = setTimeout(search, PAUSE)
  })

  /** Takes the results away, leaving the field empty. */
  function clear() {
    query.value = ''
    return search()
  }

  /** With something to clear, Escape is for that and not for the sheet around it. */
  function escape(event: KeyboardEvent) {
    if (!query.value) return
    event.preventDefault()
    clear()
  }

  /** With the keyboard of the phone up, the field goes to the top of its sheet. */
  function raise() {
    // The pill around it, so that its focus ring stays in sight; its margin is the gap above, so that
    // nothing of the line before it peeks out.
    if (narrow()) field.value?.parentElement?.scrollIntoView?.({ block: 'start' })
  }

  async function searchAgain() {
    // The button goes away with the notice.
    field.value?.focus()
    await nextTick()
    return search()
  }

  async function signInAgain() {
    loginFailed.value = (await session.login()) !== null
  }

  return { field, query, state, results, loginFailed, search, clear, escape, raise, searchAgain, signInAgain, narrow }
}

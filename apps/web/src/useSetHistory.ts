// The history of a set on a phone, for the system "back": list, set, and one step more for the
// analysis page or for an open song.
import { computed } from 'vue'
import { useRoute, useRouter, type RouteLocationRaw } from 'vue-router'

export type SetPage = 'fases' | 'analisis'

/** What each entry keeps of how it was reached; `back` is written by the router. */
interface Kept {
  back?: unknown
  /** Entries of this set under this one. */
  depth?: number
  /** Under them all, the list. */
  fromList?: boolean
}

export function useSetHistory(setId: () => string) {
  const route = useRoute()
  const router = useRouter()

  const base = () => `/sesiones/${setId()}`
  const analysis = () => `${base()}/analisis`
  const kept = () => router.options.history.state as Kept
  const behind = () => {
    const { back } = kept()
    return typeof back === 'string' ? back.split('?')[0] : undefined
  }
  const song = () => (typeof route.query.cancion === 'string' ? route.query.cancion : undefined)

  function push(to: RouteLocationRaw & object) {
    const { depth = 0, fromList, back } = kept()
    return router.push({ ...to, state: { depth: depth + 1, fromList: depth ? !!fromList : back === '/' } })
  }

  /** The step before is the analysis: the song was opened from a warning, and "back" returns there. */
  const fromAnalysis = computed(() => !!route.fullPath && behind() === analysis())

  /** Changing from a song to another adds no step. */
  async function showSong(id: string) {
    const to = { path: base(), query: { cancion: id } }
    if (song()) await router.replace(to)
    else await push(to)
  }

  /**
   * Only a song closed `byHand` goes back to the analysis. Closed by anything else, as another phase
   * or its removal, the set stays on screen.
   */
  function leaveSong(byHand: boolean) {
    if (behind() === base() || (byHand && behind() === analysis())) router.back()
    else router.replace(base())
  }

  /** A wide screen has neither pages nor songs: the steps taken in the set are undone. */
  async function flatten() {
    const { depth = 0 } = kept()
    if (depth) {
      await new Promise<void>((done) => {
        const stop = router.afterEach(() => {
          stop()
          done()
        })
        router.go(-depth)
      })
    }
    if (route.fullPath !== base()) await router.replace(base())
  }

  async function goTo(page: SetPage) {
    if (page === 'analisis') {
      if (behind() === analysis()) router.back()
      else if (song()) await router.replace(analysis())
      else await push({ path: analysis() })
    } else if (behind() === base()) router.back()
    else await router.replace(base())
  }

  /** To the songs keeping the analysis behind, to come back to it. */
  const jump = () => push({ path: base() })

  /** Back to the list, undoing the steps of the set. Arrived by a link, it takes the place of the set. */
  function toList() {
    const { depth = 0, fromList, back } = kept()
    if (depth ? fromList : back === '/') return router.go(-(depth + 1))
    if (!depth) return void router.replace('/')
    const stop = router.afterEach(() => {
      stop()
      router.replace('/')
    })
    router.go(-depth)
  }

  return { song, fromAnalysis, showSong, leaveSong, flatten, goTo, jump, toList }
}

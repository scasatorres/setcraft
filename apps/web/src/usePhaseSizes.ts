// Opening another phase, its cards change size with the spring instead of jumping.
import { nextTick, onMounted, onUnmounted, watch, type Ref, type ShallowRef } from 'vue'
import { reducedMotion, spring } from './enter'

const DURATION = 520

const heightOf = (element: Element) => element.getBoundingClientRect().height

export function usePhaseSizes(
  list: Readonly<ShallowRef<HTMLElement | null>>,
  openPhase: Readonly<Ref<number>>,
  /** A song is being moved: everything lands at once. */
  still: Readonly<Ref<boolean>>,
) {
  let running: Animation[] = []

  /** To the final sizes at once: nothing of the animation stays on the cards. */
  function finish() {
    for (const animation of running) animation.cancel()
    running = []
  }

  const cards = () => [...(list.value?.querySelectorAll<HTMLElement>(':scope > [data-phase-card]') ?? [])]

  watch([openPhase, still], ([open, held], [before, wasHeld]) => {
    if (held) finish()
    // `wasHeld`: cancelling a move goes back to the phase it was taken from.
    if (open === before || held || wasHeld || reducedMotion()) return
    // Before the page is drawn again: from where they are, also half way through another change.
    const from = cards().map(heightOf)
    finish()
    // Queued during the flush, so it runs after who opened the phase has measured the final sizes.
    void nextTick(() => {
      const now = cards()
      const to = now.map(heightOf)
      // Out of sight, as on the other page of a phone, there is nothing to move.
      if (!list.value || from.some((height) => !height) || to.every((height, i) => height === from[i])) return
      // The page is as long as it will be from the start: a scroll on its way is not cut short.
      const pinned = `${heightOf(list.value)}px`
      const timing = { duration: DURATION, easing: spring() }
      const at = (height: number) => ({ flex: `0 0 ${height}px`, minHeight: '0px', overflow: 'clip' })
      running = [
        ...now.map((card, i) => card.animate?.([at(from[i]!), at(to[i]!)], timing)),
        list.value.animate?.([{ minHeight: pinned }, { minHeight: pinned }], timing),
      ].filter((animation) => !!animation)
    })
  })

  // Another width lays them out anew. The height alone changes as a phone hides its browser bar.
  let width = window.innerWidth
  function onResize() {
    if (window.innerWidth === width) return
    width = window.innerWidth
    finish()
  }
  onMounted(() => window.addEventListener('resize', onResize))
  onUnmounted(() => {
    window.removeEventListener('resize', onResize)
    finish()
  })

  return { finish }
}

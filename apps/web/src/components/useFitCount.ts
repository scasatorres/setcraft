import { nextTick, onMounted, onUnmounted, ref, watch, type Ref } from 'vue'

/** The least a control measures: what the one that shows the rest takes. */
const CONTROL = 44

/**
 * How many items of a list fit in a box of fixed height, leaving room under them for the control
 * that shows the rest. `undefined` while they all fit, as when the box grows with them.
 */
export function useFitCount(root: Ref<HTMLElement | null>, box: () => HTMLElement | null | undefined, changes: () => unknown, lost: () => void) {
  const count = ref<number>()
  let frame = 0
  const observed = new Set<Element>()
  let observer: ResizeObserver | undefined

  /** The panel, and what tells that there is more or less room for it. */
  function observe() {
    for (const element of [root.value, root.value?.parentElement, root.value?.closest('section')]) {
      if (!element || observed.has(element)) continue
      observed.add(element)
      observer?.observe(element)
    }
  }

  /**
   * How many fit with all of them in, which is when the box is as tall as it gets. Tried on the
   * elements and put back at once: nothing is drawn in between, and nothing loses the focus.
   */
  function measured(element: HTMLElement) {
    const items = [...element.querySelectorAll('li')]
    const more = element.querySelector<HTMLElement>('[data-more]')
    const put = [...items, ...(more ? [more] : [])].map((one) => [one, one.style.display] as const)
    for (const item of items) item.style.display = ''
    if (more) more.style.display = 'none'
    let fitting: number | undefined
    if (element.scrollHeight > element.clientHeight + 1) {
      const style = getComputedStyle(element)
      const limit =
        element.getBoundingClientRect().bottom - (parseFloat(style.paddingBottom) || 0) - (parseFloat(style.rowGap) || 0) - CONTROL
      fitting = items.filter((item) => item.getBoundingClientRect().bottom <= limit).length
    }
    for (const [one, display] of put) one.style.display = display
    return fitting
  }

  async function measure() {
    observe()
    const element = box()
    // Put away, it has no height to tell: what was counted stays.
    if (!element?.clientHeight) return
    const held = document.activeElement
    count.value = measured(element)
    await nextTick()
    // What had the focus may be among what is put away.
    const item = held && element.contains(held) ? held.closest('li') : null
    if (item && item.style.display === 'none') element.querySelector<HTMLElement>('[data-more]')?.focus()
    // All fit and the control went with the focus on it.
    if (held?.matches('[data-more]') && !held.isConnected) lost()
  }

  function later() {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(measure)
  }

  onMounted(() => {
    if (typeof ResizeObserver !== 'undefined') observer = new ResizeObserver(later)
    later()
  })
  onUnmounted(() => {
    cancelAnimationFrame(frame)
    observer?.disconnect()
  })
  watch(changes, later)

  return count
}

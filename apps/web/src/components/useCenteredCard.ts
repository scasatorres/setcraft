import { nextTick, onBeforeUnmount, onMounted, watch, type Ref } from 'vue'

/** Where a card goes in its column: on the middle line `axis`, using the rest when one end reaches it. */
export const cardTop = (axis: number, height: number, column: number) =>
  Math.max(0, Math.min(axis - height / 2, column - height))

const token = (name: string) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || 0

/**
 * On a desktop, the card of the open control (`data-editor`) shares the middle line of the sentence
 * (`data-sentence`), is at least as tall as it and grows both ways inside `data-editors`. The line
 * does not move with what the card holds, so it also shrinks back to where it was.
 */
export function useCenteredCard(root: Readonly<Ref<HTMLElement | null>>, open: Ref<string>) {
  let last: { top: number; height: number; column: string } | null = null
  let observer: ResizeObserver | undefined
  let frame = 0
  let desktop: MediaQueryList | undefined

  const card = () => root.value?.querySelector<HTMLElement>(`[data-editor="${open.value}"]`)

  /** Narrower, the cards are stacked, each at its own size: nothing of a placement stays on any. */
  function unplace() {
    for (const box of root.value?.querySelectorAll<HTMLElement>('[data-editor]') ?? []) {
      box.style.marginTop = box.style.minHeight = box.style.maxHeight = ''
      for (const animation of box.getAnimations?.() ?? []) if (animation.id === 'size') animation.cancel()
    }
    last = null
  }

  function place() {
    if (!desktop?.matches) return unplace()
    const box = card()
    const column = root.value?.querySelector<HTMLElement>('[data-editors]')
    const words = root.value?.querySelectorAll<HTMLElement>('[data-sentence] [data-token]')
    if (!box || !column || !words?.length) return
    // Where it is going is measured once it gets there.
    if (box.getAnimations?.().some((animation) => animation.id === 'size')) return
    const area = column.getBoundingClientRect()
    // What is seen of the sentence: from its first word to its last.
    const first = words[0]!.getBoundingClientRect().top - area.top
    const end = words[words.length - 1]!.getBoundingClientRect().bottom - area.top
    box.style.marginTop = '0px'
    box.style.maxHeight = `${area.height}px`
    box.style.minHeight = `${Math.min(end - first, area.height)}px`
    const height = box.getBoundingClientRect().height
    const top = cardTop((first + end) / 2, height, area.height)
    box.style.marginTop = `${top}px`

    const from = last
    last = { top, height, column: `${area.width}x${area.height}` }
    // Not on the first paint, on a resize of the window, or with reduced motion.
    if (!from || from.column !== last.column || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    if (Math.abs(from.height - height) < 1 && Math.abs(from.top - top) < 1) return
    const at = (place: { top: number; height: number }) => ({
      height: `${place.height}px`,
      marginTop: `${place.top}px`,
      minHeight: '0px',
      overflow: 'hidden',
    })
    const animation = box.animate?.([at(from), at(last)], {
      id: 'size',
      duration: token('--dur-320'),
      easing: 'cubic-bezier(.4, 0, .2, 1)',
    })
    if (animation) animation.onfinish = place
  }

  const later = () => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(place)
  }

  /**
   * The card on show and what moves the line: the column, the sentence and what holds it, which
   * changes size when the sentence only moves (a notice under it takes room).
   */
  function observe() {
    observer?.disconnect()
    const box = card()
    const sentence = root.value?.querySelector('[data-sentence]')
    const column = root.value?.querySelector('[data-editors]')
    for (const element of [box, ...(box?.children ?? []), sentence, sentence?.parentElement, column]) {
      if (element) observer?.observe(element)
    }
  }

  onMounted(() => {
    if (typeof ResizeObserver !== 'undefined') observer = new ResizeObserver(later)
    desktop = matchMedia('(min-width: 64rem) and (min-height: 34rem)')
    // Entering or leaving the desktop does not always change the size of what is observed.
    desktop.addEventListener('change', later)
    observe()
    place()
  })
  onBeforeUnmount(() => {
    desktop?.removeEventListener('change', later)
    observer?.disconnect()
    cancelAnimationFrame(frame)
  })

  watch(open, async () => {
    await nextTick()
    observe()
    place()
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    for (const child of card()?.children ?? []) {
      child.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: token('--dur-240'), fill: 'backwards' })
    }
  })
}

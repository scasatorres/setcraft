// What the page of a set measures on a phone. The graph gives up its height as the page scrolls:
// its box keeps the full height in the flow and only what is drawn inside shrinks, so nothing else
// moves. The phases share what is left of the first screen, and what is opened is brought into
// sight under what stays at the top.
import { nextTick, onMounted, onUnmounted, ref, watch, type Ref, type ShallowRef } from 'vue'

/** The strip it ends up as. */
const STRIP = 60

/** The bottom bar, until it can be measured. */
const BAR = 65

/** Header and name of the set, which stay at the top. */
function fixedHeight() {
  const row = document.querySelector<HTMLElement>('[data-name-row]')
  return row ? (parseFloat(getComputedStyle(row).top) || 0) + row.offsetHeight : 0
}

const barHeight = () => document.querySelector<HTMLElement>('[data-bar]')?.offsetHeight || BAR

export function useShrinkOnScroll(
  box: Readonly<ShallowRef<HTMLElement | null>>,
  list: Readonly<ShallowRef<HTMLElement | null>>,
  phone: Ref<boolean>,
) {
  const big = ref(280)
  const height = ref(280)
  /** Where the box sticks, so that only the strip stays in sight. */
  const top = ref(0)
  const scrolled = ref(false)
  /** From where the list starts to the bottom bar, without scrolling. */
  const room = ref(0)
  // The height of the screen is frozen per width: a browser bar hiding does not reshuffle the page.
  let screen = { width: 0, height: 0 }

  function measure() {
    if (!phone.value) return void (scrolled.value = false)
    if (screen.width !== window.innerWidth) screen = { width: window.innerWidth, height: window.innerHeight }
    big.value = Math.round(Math.max(180, Math.min(280, screen.height * 0.34)))
    scrolled.value = window.scrollY > 0
    // Under the app header and the name of the set.
    const fixed = fixedHeight()
    top.value = fixed + STRIP - big.value
    const at = box.value?.getBoundingClientRect()
    // Hidden, on the other page, it keeps what it had.
    height.value = at?.height ? Math.round(Math.max(STRIP, Math.min(big.value, at.bottom - fixed))) : big.value
    const from = list.value?.getBoundingClientRect()
    if (from?.height) room.value = Math.max(0, Math.floor(screen.height - from.top - window.scrollY - barHeight() - 8))
  }

  /** Scrolls only if it is not all in sight, leaving what stays at the top free. */
  function reveal(element: Element | null | undefined) {
    if (!phone.value || !element) return
    const { top, bottom } = element.getBoundingClientRect()
    const cover = fixedHeight() + STRIP
    if (top >= cover && bottom <= window.innerHeight - barHeight()) return
    const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
    window.scrollTo({ top: Math.max(0, window.scrollY + top - cover - 4), behavior })
  }

  const later = () => nextTick(measure)
  // What comes to sit above the list, as a notice, changes the height of what holds them.
  const resized = new ResizeObserver(() => measure())
  watch([box, list, phone], () => {
    resized.disconnect()
    if (list.value?.parentElement) resized.observe(list.value.parentElement)
    later()
  })
  onMounted(() => {
    window.addEventListener('scroll', measure, { passive: true })
    window.addEventListener('resize', measure)
    later()
  })
  onUnmounted(() => {
    resized.disconnect()
    window.removeEventListener('scroll', measure)
    window.removeEventListener('resize', measure)
  })

  return { big, height, top, scrolled, room, reveal }
}

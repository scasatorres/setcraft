// A sideways swipe that follows the finger, for the song deck and the tabs of the panel.
import { ref } from 'vue'

/** The axis is decided here; the screen edges are left to the system's "back". */
const AXIS = 8
const EDGE = 24
/** It changes past this part of the width, or with a quick flick. */
const PART = 0.2
const FLICK = 0.4
/** How far it gives beyond the ends. */
const GIVE = 48

/** `-1` is the one before, `1` the one after. */
export type Side = -1 | 1

/** Brings in from its side what took the place of another. */
export function slideIn(element: HTMLElement | null | undefined, from: Side) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  element?.animate?.([{ transform: `translateX(${from * 100}%)` }, { transform: 'none' }], { duration: 320, easing: 'ease-out' })
}

export function useSwipe(options: { enabled: () => boolean; can: (by: Side) => boolean; go: (by: Side) => void }) {
  /** How far what is held has gone sideways. */
  const dx = ref(0)
  let from: { x: number; y: number; t: number; id: number; axis: 'x' | 'y' | null } | null = null
  /** A swipe that started on a button is not a press. */
  let swiped = false

  function down(event: PointerEvent) {
    swiped = false
    if (!options.enabled() || event.button || event.clientX < EDGE || event.clientX > window.innerWidth - EDGE) return
    from = { x: event.clientX, y: event.clientY, t: event.timeStamp, id: event.pointerId, axis: null }
  }

  function move(event: PointerEvent) {
    if (!from || event.pointerId !== from.id) return
    const x = event.clientX - from.x
    const y = event.clientY - from.y
    if (!from.axis) {
      if (Math.hypot(x, y) < AXIS) return
      // What is more vertical than not belongs to the browser.
      from.axis = Math.abs(x) > Math.abs(y) * 1.2 ? 'x' : 'y'
      if (from.axis === 'x') (event.currentTarget as Element).setPointerCapture?.(event.pointerId)
    }
    if (from.axis !== 'x') return
    swiped = true
    dx.value = options.can(x > 0 ? -1 : 1) ? x : Math.sign(x) * GIVE * (1 - Math.exp(-Math.abs(x) / 140))
  }

  function up(event: PointerEvent) {
    if (!from || event.pointerId !== from.id) return
    const { t, axis } = from
    const x = event.clientX - from.x
    from = null
    dx.value = 0
    if (axis !== 'x' || event.type !== 'pointerup') return
    const by = x < 0 ? 1 : -1
    const width = (event.currentTarget as HTMLElement).clientWidth
    const fast = Math.abs(x) > EDGE && Math.abs(x) / (event.timeStamp - t) > FLICK
    if (options.can(by) && (Math.abs(x) > width * PART || fast)) options.go(by)
  }

  function click(event: MouseEvent) {
    // With no `detail` it comes from the keyboard, not from the finger that swiped.
    if (!swiped || !event.detail) return
    swiped = false
    event.preventDefault()
    event.stopPropagation()
  }

  return { dx, on: { pointerdown: down, pointermove: move, pointerup: up, pointercancel: up, clickCapture: click } }
}

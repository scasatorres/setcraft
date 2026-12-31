// What is new on screen comes in once (`style.css`). The mark goes away when it is over, so that
// nothing plays again when the element is hidden, shown or moved.
import type { Directive } from 'vue'

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** The spring of the styles, for what is animated from script. A browser without `linear()` eases out. */
export function spring() {
  const value = getComputedStyle(document.documentElement).getPropertyValue('--spring').trim()
  return value && CSS.supports?.('animation-timing-function', value) ? value : 'ease-out'
}

export function enter(element: Element | null | undefined, delay = 0) {
  if (!(element instanceof HTMLElement) || reducedMotion()) return
  element.style.setProperty('--d', `${delay}ms`)
  element.dataset.enter = ''
  const listening = new AbortController()
  const done = (event: Event) => {
    // What is inside has animations of its own.
    if (event.target !== element) return
    delete element.dataset.enter
    element.style.removeProperty('--d')
    listening.abort()
  }
  element.addEventListener('animationend', done, { signal: listening.signal })
  element.addEventListener('animationcancel', done, { signal: listening.signal })
}

/** On what comes in as it is mounted. The value is its delay in ms; `false`, it was already there. */
export const vEnter: Directive<HTMLElement, number | false | undefined> = {
  mounted(element, { value }) {
    if (value !== false) enter(element, value)
  },
}

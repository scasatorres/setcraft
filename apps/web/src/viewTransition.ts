/** Without the API, or with reduced motion, screens change as they always did. */
export const canMorph = () =>
  typeof document.startViewTransition === 'function' && !matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Changes the screen with a view transition: what has a `data-morph` in both travels from one to the
 * other (`style.css`). Its name is only given while it lasts: it would cut the glass off what is behind.
 */
export function morph(update: () => Promise<unknown>) {
  const { dataset } = document.documentElement
  dataset.morphing = ''
  const done = () => delete dataset.morphing
  document.startViewTransition(update).finished.then(done, done)
}

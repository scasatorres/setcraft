/**
 * Safari draws the focus ring on what the app focuses after a click or a tap. The ring is for
 * whoever moves with the keyboard: `data-pointer` hides it until a key is used.
 */
export function followFocusInput(root: Document = document) {
  const byPointer = (on: boolean) => root.documentElement.toggleAttribute('data-pointer', on)
  byPointer(true)
  root.addEventListener('pointerdown', () => byPointer(true), true)
  root.addEventListener(
    'keydown',
    (event) => {
      // Writing is not moving around: a phone's keyboard sends keys too.
      const writing = (event.target as Element).matches?.('input, textarea')
      if (writing && (event as KeyboardEvent).key !== 'Tab' && (event as KeyboardEvent).key !== 'Escape') return
      // Nor is a modifier or a shortcut. Alt stays: Safari goes through the links with Alt+Tab.
      const { key, metaKey, ctrlKey } = event as KeyboardEvent
      if (metaKey || ctrlKey || ['Shift', 'Control', 'Alt', 'Meta'].includes(key)) return
      byPointer(false)
    },
    true,
  )
}

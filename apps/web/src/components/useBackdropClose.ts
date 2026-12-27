/** A tap on the veil of a modal dialog. The dialog needs no padding, or its own edge would count. */
export function useBackdropClose(close: () => void) {
  // A selection that starts inside and ends outside is not a tap on the veil.
  let outside = false
  return {
    down: (event: Event) => (outside = event.target === event.currentTarget),
    click: (event: Event) => {
      if (outside && event.target === event.currentTarget) close()
    },
  }
}

// Loaded in <head>, so the page never flashes the wrong theme. External: the CSP has no inline scripts.
// Theme and transparencies follow the system, unless the person chose otherwise. The choice
// lives in their account; this browser keeps a copy while they are signed in.
;(() => {
  const KEY = 'setcraft.appearance'
  const dark = matchMedia('(prefers-color-scheme: dark)')
  const less = matchMedia('(prefers-reduced-transparency: reduce)')
  const canGlass = CSS.supports('backdrop-filter', 'blur(1px)') || CSS.supports('-webkit-backdrop-filter', 'blur(1px)')
  // Null follows the system. A damaged copy, or a browser that keeps nothing, too.
  const read = () => {
    let kept
    try {
      kept = JSON.parse(localStorage.getItem(KEY))
    } catch {
      // Nothing kept that can be read.
    }
    return {
      theme: kept?.theme === 'light' || kept?.theme === 'dark' ? kept.theme : null,
      glass: typeof kept?.glass === 'boolean' ? kept.glass : null,
    }
  }
  let choice = read()
  const apply = () => {
    document.documentElement.dataset.theme = choice.theme ?? (dark.matches ? 'dark' : 'light')
    document.documentElement.dataset.glass = canGlass && (choice.glass ?? !less.matches) ? 'on' : 'off'
  }
  window.appearance = {
    canGlass,
    set(next) {
      choice = { theme: next.theme, glass: next.glass }
      try {
        if (choice.theme === null && choice.glass === null) localStorage.removeItem(KEY)
        else localStorage.setItem(KEY, JSON.stringify(choice))
      } catch {
        // Without storage the choice lasts as long as the page.
      }
      apply()
    },
  }
  dark.addEventListener('change', apply)
  less.addEventListener('change', apply)
  apply()
})()

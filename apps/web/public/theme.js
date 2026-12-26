// Loaded in <head>, so the page never flashes the wrong theme. External: the CSP has no inline scripts.
// Theme and transparencies follow the system.
;(() => {
  const dark = matchMedia('(prefers-color-scheme: dark)')
  const less = matchMedia('(prefers-reduced-transparency: reduce)')
  const canGlass = CSS.supports('backdrop-filter', 'blur(1px)') || CSS.supports('-webkit-backdrop-filter', 'blur(1px)')
  const apply = () => {
    document.documentElement.dataset.theme = dark.matches ? 'dark' : 'light'
    document.documentElement.dataset.glass = canGlass && !less.matches ? 'on' : 'off'
  }
  dark.addEventListener('change', apply)
  less.addEventListener('change', apply)
  apply()
})()

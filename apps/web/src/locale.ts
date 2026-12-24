export const locales = ['es', 'en'] as const
export type Locale = (typeof locales)[number]

/** Storage may be blocked by the browser: the app then works without remembering the choice. */
export function readStoredLocale(): string | null {
  try {
    return localStorage.getItem(storageKey)
  } catch {
    return null
  }
}

export function storeLocale(locale: string): void {
  try {
    localStorage.setItem(storageKey, locale)
  } catch {
    // Not remembered, nothing else to do
  }
}

export const storageKey = 'setcraft.locale'

/** The saved choice wins; otherwise the browser language decides. */
export function initialLocale(saved: string | null, browserLanguage: string): Locale {
  const known = locales.find((locale) => locale === saved)
  return known ?? (browserLanguage.toLowerCase().startsWith('es') ? 'es' : 'en')
}

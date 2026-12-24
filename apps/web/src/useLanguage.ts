import { useI18n } from 'vue-i18n'
import { storeLocale, type Locale } from './locale'

/** The current language, and how to change and remember it. */
export function useLanguage() {
  const { locale } = useI18n()

  function choose(next: Locale) {
    locale.value = next
    document.documentElement.lang = next
    storeLocale(next)
  }

  return { locale, choose }
}

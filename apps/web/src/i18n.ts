import { createI18n } from 'vue-i18n'
import { initialLocale, readStoredLocale, type Locale } from './locale'
import en from './locales/en.json'
import es from './locales/es.json'

export function createAppI18n() {
  const locale: Locale = initialLocale(readStoredLocale(), navigator.language)
  document.documentElement.lang = locale
  return createI18n({ legacy: false, locale, messages: { es, en } })
}

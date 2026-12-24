import { describe, expect, it } from 'vitest'
import { initialLocale } from '../src/locale'
import en from '../src/locales/en.json'
import es from '../src/locales/es.json'

const keys = (value: object, prefix = ''): string[] =>
  Object.entries(value).flatMap(([key, child]) =>
    typeof child === 'object' ? keys(child, `${prefix}${key}.`) : [`${prefix}${key}`],
  )

describe('locale', () => {
  it.each([
    ['en', 'es-ES', 'en'],
    [null, 'es-ES', 'es'],
    [null, 'fr-FR', 'en'],
    ['de', 'es', 'es'],
  ])('saved %s and browser %s gives %s', (saved, browser, expected) => {
    expect(initialLocale(saved, browser)).toBe(expected)
  })

  it('has the same texts in both languages', () => {
    expect(keys(es).sort()).toEqual(keys(en).sort())
  })
})

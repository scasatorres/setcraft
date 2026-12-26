// @vitest-environment happy-dom
/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const DARK = '(prefers-color-scheme: dark)'
const LESS = '(prefers-reduced-transparency: reduce)'

/** The system settings, which the test changes. */
let system: Record<string, boolean>
let listeners: Record<string, () => void>

function change(query: string, matches: boolean) {
  system[query] = matches
  listeners[query]?.()
}

async function load(settings: Record<string, boolean> = {}, supports: (property: string) => boolean = () => true) {
  system = settings
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return !!system[query]
    },
    addEventListener: (_: string, listener: () => void) => (listeners[query] = listener),
  }))
  vi.stubGlobal('CSS', { supports })
  // @ts-expect-error A plain script of the page, with nothing to import.
  await import('../public/theme.js')
}

const root = () => ({ ...document.documentElement.dataset })

beforeEach(() => {
  listeners = {}
  vi.resetModules()
})
afterEach(() => vi.unstubAllGlobals())

it.each([
  [false, 'light'],
  [true, 'dark'],
])('paints the theme of the system (dark: %s)', async (dark, theme) => {
  await load({ [DARK]: dark })
  expect(root()).toEqual({ theme, glass: 'on' })
})

it('follows the system when it changes', async () => {
  await load()
  change(DARK, true)
  change(LESS, true)
  expect(root()).toEqual({ theme: 'dark', glass: 'off' })
  change(DARK, false)
  change(LESS, false)
  expect(root()).toEqual({ theme: 'light', glass: 'on' })
})

it('turns transparencies off when the system asks for less', async () => {
  await load({ [LESS]: true })
  expect(root().glass).toBe('off')
})

it('turns transparencies off when the browser cannot blur', async () => {
  await load({}, () => false)
  expect(root().glass).toBe('off')
})

it('keeps them where only the prefixed property exists', async () => {
  await load({}, (property) => property === '-webkit-backdrop-filter')
  expect(root().glass).toBe('on')
})

it('is loaded by the page before it paints, with no inline script', () => {
  const html = readFileSync(join(import.meta.dirname, '../index.html'), 'utf8')
  const head = html.slice(0, html.indexOf('</head>'))
  expect(head).toContain('<script src="/theme.js"></script>')
  for (const [, inside] of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) expect(inside).toBe('')
})

/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// The colours the current screens paint, by the names they use, checked against WCAG AA.
const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8')

const block = (selector: string) => {
  const start = css.indexOf(`${selector} {`)
  return Object.fromEntries(
    [...css.slice(start, css.indexOf('\n}', start)).matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value]),
  )
}
const light = block(':root')
const themes = { light, dark: { ...light, ...block(":root[data-theme='dark']") } }
const names = block('@theme inline')

type Rgb = number[]

function colorOf(tokens: Record<string, string | undefined>, name: string): Rgb {
  const token = names[`color-${name}`]?.match(/^var\(--([\w-]+)\)$/)?.[1]
  const hex = tokens[token ?? '']
  if (!hex || !/^#([\da-f]{3}){1,2}$/i.test(hex)) throw new Error(`No solid colour for ${name}`)
  const full = hex.length === 4 ? hex.replace(/[\da-f]/gi, '$&$&') : hex
  return [1, 3, 5].map((at) => parseInt(full.slice(at, at + 2), 16))
}

const mix = (over: Rgb, under: Rgb, alpha: number) => over.map((channel, i) => channel * alpha + under[i]! * (1 - alpha))

function contrast(a: Rgb, b: Rgb) {
  const luminance = (color: Rgb) => {
    const [r, g, bl] = color.map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!
  }
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (high! + 0.05) / (low! + 0.05)
}

describe.each(Object.entries(themes))('%s theme', (_, tokens) => {
  const color = (name: string) => colorOf(tokens, name)
  const grounds = ['canvas', 'surface']

  it.each(['ink', 'muted', 'solid', 'danger', 'warn'])('reads %s as text', (name) => {
    for (const ground of grounds) expect(contrast(color(name), color(ground))).toBeGreaterThanOrEqual(4.5)
  })

  // With the strength of their hover, the weakest of the two states.
  it.each([
    ['solid', 0.85],
    ['warn', 0.8],
    ['danger', 0.85],
  ])('reads the text on a %s fill, also on hover', (fill, hover) => {
    for (const ground of grounds) {
      expect(contrast(color('canvas'), mix(color(fill), color(ground), hover))).toBeGreaterThanOrEqual(4.5)
    }
  })

  it.each(['solid', 'warn'])('reads %s on its own tint', (name) => {
    for (const ground of grounds) expect(contrast(color(name), mix(color(name), color(ground), 0.1))).toBeGreaterThanOrEqual(4.5)
  })

  it.each(['line', 'ink', 'phase-warm', 'phase-rise', 'phase-known', 'phase-peak', 'phase-close'])('tells %s apart from the ground', (name) => {
    for (const ground of grounds) expect(contrast(color(name), color(ground))).toBeGreaterThanOrEqual(3)
  })
})

// Text on the background rings, worst case: the three rings on top of each other.
describe.each(Object.entries(themes))('%s theme over the rings', (_, tokens) => {
  const rgba = (name: string) => tokens[name]!.match(/[\d.]+/g)!.map(Number)
  const grounds = ['ring-a', 'ring-b', 'ring-c'].reduce<Rgb[]>(
    (under, name) => {
      const [r, g, b, alpha] = rgba(name)
      return [...under, ...under.map((ground) => mix([r!, g!, b!], ground, alpha!))]
    },
    [colorOf(tokens, 'canvas')],
  )

  it('reads ink', () => {
    for (const ground of grounds) expect(contrast(colorOf(tokens, 'ink'), ground)).toBeGreaterThanOrEqual(4.5)
  })
})

// The veil is painted over the fill: opaque, it would hide the text.
it('hovers buttons with a veil that stays translucent without transparencies', () => {
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8')
  expect(css).toMatch(/--veil: color-mix\(in srgb, var\(--ink\) \d%, transparent\)/)
  expect(css).toContain('background-image: linear-gradient(var(--veil), var(--veil))')
})

it('names no colour the old way, neither in the styles nor in the screens', () => {
  const src = new URL('../src/', import.meta.url)
  const old = 'booth|deck|raise|edge|neon|up|down|warm|rise|known|peak|close'
  const used = new RegExp(
    `--color-(${old})\\b|(?<![\\w-])(bg|text|border|border-[tblrxy]|ring|outline|fill|stroke|accent)-(${old})(?![\\w-])`,
  )
  const files = (readdirSync(src, { recursive: true }) as string[]).filter((file) => /\.(vue|ts|css)$/.test(file))
  expect(files.filter((file) => used.test(readFileSync(new URL(file, src), 'utf8')))).toEqual([])
})

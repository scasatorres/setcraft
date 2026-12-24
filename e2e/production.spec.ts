// Checks .vercel/output: applies the routes of its config.json the way the
// Vercel Build Output API does, over the files and the running function.
import { existsSync, readFileSync, statSync } from 'node:fs'
import { expect, test } from '@playwright/test'

const output = '.vercel/output'
const functionUrl = 'http://127.0.0.1:3100'

interface Route {
  src?: string
  dest?: string
  handle?: string
  continue?: boolean
  headers?: Record<string, string>
}

const isFile = (path: string) => existsSync(path) && statSync(path).isFile()

function resolve(path: string) {
  const { routes } = JSON.parse(readFileSync(`${output}/config.json`, 'utf8')) as { routes: Route[] }
  const headers: Record<string, string> = {}
  const file = (target: string) => `${output}/static${target === '/' ? '/index.html' : target}`
  const isFunction = (target: string) => existsSync(`${output}/functions${target}.func`)
  for (const route of routes) {
    if (route.handle === 'filesystem') {
      if (isFile(file(path))) return { headers, file: file(path) }
      continue
    }
    if (!new RegExp(`^${route.src}$`).test(path)) continue
    Object.assign(headers, route.headers)
    if (route.continue) continue
    const dest = route.dest!
    if (isFunction(dest)) return { headers, function: dest }
    return { headers, file: file(dest) }
  }
  return { headers }
}

test.beforeEach(() => {
  test.skip(test.info().project.name !== 'desktop', 'no browser involved: once is enough')
})

for (const path of ['/', '/sessions/42', '/index.html', '/apiary', '/does-not-exist.js']) {
  test(`serves the web with its security headers on ${path}`, () => {
    const result = resolve(path)

    expect(result.file).toBe(`${output}/static/index.html`)
    expect(result.headers['Content-Security-Policy'] ?? result.headers['content-security-policy']).toContain(
      "default-src 'self'",
    )
    // Vercel adds Strict-Transport-Security itself.
    const names = Object.keys(result.headers).map((name) => name.toLowerCase())
    expect(names).toEqual(
      expect.arrayContaining(['x-content-type-options', 'referrer-policy']),
    )
  })
}

test('serves the assets referenced by the page', () => {
  const html = readFileSync(`${output}/static/index.html`, 'utf8')
  const assets = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((match) => match[1]!)

  expect(assets.length).toBeGreaterThan(0)
  for (const asset of assets) expect(resolve(asset).file).toBe(`${output}/static${asset}`)
})

test('has no inline script or style that the CSP would block', () => {
  const html = readFileSync(`${output}/static/index.html`, 'utf8')

  expect(html).not.toMatch(/<script(?![^>]*\ssrc=)[^>]*>/)
  expect(html).not.toMatch(/<style|\sstyle=/)
})

for (const path of ['/api', '/api/health', '/api/nope', '/api/a/b/c']) {
  test(`sends ${path} to the function`, () => {
    expect(resolve(path).function).toBe('/api')
  })
}

test('answers /api/health from the function, uncached and protected', async ({ request }) => {
  const response = await request.get(`${functionUrl}/api/health`)

  expect(response.status()).toBe(200)
  expect(await response.json()).toEqual({ api: 'up', database: 'up' })
  expect(response.headers()['content-security-policy']).toContain("default-src 'self'")
  expect(response.headers()['cache-control']).toBe('no-store')
  expect(response.headers()).not.toHaveProperty('x-powered-by')
})

const hostile = [
  { name: 'malformed JSON', path: '/api/health', data: '{"a":', type: 'application/json' },
  { name: 'an oversized body', path: '/api/health', data: `"${'a'.repeat(2_000_000)}"`, type: 'application/json' },
  { name: 'an unknown charset', path: '/api/nope', data: '{}', type: 'application/json; charset=nope' },
  { name: 'a broken path encoding', path: '/api/%E0%A4%A', data: '', type: 'text/plain' },
]

for (const { name, path, data, type } of hostile) {
  test(`does not leak internals on ${name}`, async ({ request }) => {
    const response = await request.post(`${functionUrl}${path}`, {
      data: Buffer.from(data),
      headers: { 'content-type': type },
    })
    const body = await response.text()

    expect(response.status()).toBeLessThan(500)
    expect(body).not.toMatch(/node_modules|\s+at\s|Error:|\/Users\/|\/var\/task|<pre>/)
    expect(response.headers()).not.toHaveProperty('x-powered-by')
  })
}

import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import type { Express } from 'express'
import type { Pool } from 'pg'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/app'
import { runMigrations } from '../src/db/migrate'
import { createPool } from '../src/db/pool'

const databaseUrl = process.env.DATABASE_URL!
let server: Server | undefined
let pool: Pool

async function listen(app: Express) {
  const listening = app.listen(0, '127.0.0.1')
  server = listening
  await new Promise((resolve) => listening.once('listening', resolve))
  return `http://127.0.0.1:${(listening.address() as AddressInfo).port}`
}

describe('HTTP API', () => {
  beforeAll(() => runMigrations(databaseUrl))
  afterEach(async () => {
    server?.close()
    server = undefined
    await pool.end()
    vi.restoreAllMocks()
  })

  it('reports the API and the database as up, with security headers', async () => {
    pool = createPool(databaseUrl)
    const response = await fetch(`${await listen(createApp(pool))}/api/health`)

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ api: 'up', database: 'up' })
    expect(response.headers.get('content-security-policy')).toContain("default-src 'self'")
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.has('x-powered-by')).toBe(false)
  })

  it('answers 503 with the database down', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    // Nothing listens on port 1.
    pool = createPool('postgres://nobody@127.0.0.1:1/none')
    const response = await fetch(`${await listen(createApp(pool))}/api/health`)

    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ api: 'up', database: 'down' })
  })

  it('answers unknown routes with a JSON 404', async () => {
    pool = createPool(databaseUrl)
    const response = await fetch(`${await listen(createApp(pool))}/api/nope`)

    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'not_found' })
  })

  it('applies the initial migration', async () => {
    pool = createPool(databaseUrl)
    const { rows } = await pool.query("select to_regclass('public.usage_counters') as name")

    expect(rows[0].name).toBe('usage_counters')
  })
})

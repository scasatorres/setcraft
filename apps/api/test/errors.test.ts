import type { AddressInfo } from 'node:net'
import express from 'express'
import { describe, expect, it, vi } from 'vitest'
import { errorHandler } from '../src/errors'

describe('errorHandler', () => {
  it('does not leak the error message or stack', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const app = express()
    app.get('/boom', () => {
      throw new Error('relation "secret_table" does not exist')
    })
    app.use(errorHandler)
    const server = app.listen(0, '127.0.0.1')
    await new Promise((resolve) => server.once('listening', resolve))

    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/boom`)

    expect(response.status).toBe(500)
    expect(await response.text()).toBe('{"error":"internal_error"}')
    server.close()
    vi.restoreAllMocks()
  })
})

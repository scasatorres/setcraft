import type { AddressInfo } from 'node:net'
import express from 'express'
import { describe, expect, it, vi } from 'vitest'
import { describeError, errorHandler } from '../src/errors'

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

describe('describeError', () => {
  it('does not repeat the values of a failed query', () => {
    const error = Object.assign(new Error('Failed query: insert … params: owner-id'), {
      query: 'insert',
      cause: { code: '23505' },
    })

    expect(describeError(error)).toBe('database query failed (23505)')
  })
})

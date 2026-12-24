import { describe, expect, it } from 'vitest'
import { loadConfig } from '../src/config'

describe('loadConfig', () => {
  it('reads the variables and defaults the port', () => {
    expect(loadConfig({ DATABASE_URL: 'postgres://user@127.0.0.1:5432/db' })).toEqual({
      DATABASE_URL: 'postgres://user@127.0.0.1:5432/db',
      PORT: 3000,
    })
  })

  it('names the wrong variables without printing their values', () => {
    expect(() => loadConfig({ DATABASE_URL: 'https://hunter2.example', PORT: 'abc' })).toThrow(
      /^Invalid or missing environment variables: DATABASE_URL, PORT$/,
    )
  })
})

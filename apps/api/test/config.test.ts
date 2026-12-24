import { describe, expect, it, vi } from 'vitest'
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

  const auth = {
    DATABASE_URL: 'postgres://user@127.0.0.1:5432/db',
    SPOTIFY_CLIENT_ID: 'client',
    OWNER_SPOTIFY_ID: 'owner',
    APP_SECRET: 'x'.repeat(32),
    PUBLIC_URL: 'https://setcraft.example/',
  }

  it('uses the real Spotify and keeps only the origin of the public URL', () => {
    expect(loadConfig(auth).auth).toMatchObject({
      publicUrl: 'https://setcraft.example',
      accountsUrl: 'https://accounts.spotify.com',
      apiUrl: 'https://api.spotify.com',
    })
  })

  it('lets Spotify be replaced by a server on this machine', () => {
    const fake = 'http://127.0.0.1:4180'
    expect(
      loadConfig({ ...auth, SPOTIFY_ACCOUNTS_URL: fake, SPOTIFY_API_URL: fake }).auth,
    ).toMatchObject({ accountsUrl: fake, apiUrl: fake })
  })

  it.each([
    ['SPOTIFY_ACCOUNTS_URL', 'https://evil.example'],
    ['SPOTIFY_API_URL', 'http://127.0.0.1.evil.example'],
    ['PUBLIC_URL', 'http://setcraft.example'],
    ['PUBLIC_URL', 'not a url'],
    ['APP_SECRET', 'too-short-secret'],
  ])('turns the login off with a wrong %s (%s), without printing it', (name, value) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    expect(loadConfig({ ...auth, [name]: value }).auth).toBeUndefined()
    expect(warn).toHaveBeenCalledWith(`Login unavailable, missing or invalid variables: ${name}`)
    warn.mockRestore()
  })
})

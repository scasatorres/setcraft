// Steps shared by the catalog expiry tests.
import { spawn } from 'node:child_process'
import { appDatabaseUrl, RECCOBEATS, SPOTIFY, WEB } from './env'
import { expect, sql } from './helpers'

export async function reccoMode(mode: { down?: boolean; renamed?: boolean; lost?: boolean; hang?: boolean } = {}) {
  const response = await fetch(`${RECCOBEATS}/_mode`, { method: 'POST', body: JSON.stringify(mode) })
  expect(response.ok).toBe(true)
}

export const lookups = async () => ((await (await fetch(`${RECCOBEATS}/_mode`)).json()) as { lookups: number }).lookups

/** A month goes by: a load dates both the tracks and their artist, so both age. */
export async function expire() {
  await sql("update tracks set fetched_at = now() - interval '31 days', tried_at = null")
  await sql("update artists set loaded_at = loaded_at - interval '31 days'")
}

/**
 * An API of its own over the same database. The purge runs at most once in a while in each
 * process, so a shared server cannot be made to purge: a new one does on its first request.
 */
export async function freshApi(port: number) {
  const url = `http://127.0.0.1:${port}`
  const up = () => fetch(`${url}/api/health`).then((r) => r.ok, () => false)
  expect(await up(), `port ${port} is in use`).toBe(false)
  const child = spawn('node', ['scripts/serve-function.mjs'], {
    stdio: 'ignore',
    env: {
      ...process.env,
      PORT: String(port),
      DATABASE_URL: appDatabaseUrl(),
      RECCOBEATS_URL: `${RECCOBEATS}/v1`,
      SPOTIFY_CLIENT_ID: 'fake',
      OWNER_SPOTIFY_ID: 'owner-id',
      APP_SECRET: 'fictitious-secret-only-for-browser-tests',
      PUBLIC_URL: WEB,
      SPOTIFY_ACCOUNTS_URL: SPOTIFY,
      SPOTIFY_API_URL: SPOTIFY,
    },
  })
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return
    const exited = new Promise((done) => child.once('exit', done))
    child.kill()
    await exited
  }
  try {
    await expect.poll(up).toBe(true)
  } catch (error) {
    await stop()
    throw error
  }
  return { url, stop }
}

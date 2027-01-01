import { defineConfig, devices } from '@playwright/test'
import {
  API_AHEAD,
  APP_DATABASE_PASSWORD,
  appDatabaseUrl,
  CRON_SECRET,
  RECCOBEATS,
  SPOTIFY,
  testDatabaseUrl,
  WEB,
  WEB_WITHOUT_SPOTIFY,
} from './e2e/env'

// Runs against the production build: the bundled API function and the built web.
// Own ports and database, so a running `pnpm dev` does not get in the way.
// The API connects like in production, without permission to change the tables.
const OWNER_DATABASE_URL = testDatabaseUrl()
const DATABASE_URL = appDatabaseUrl()
const spotify = {
  SPOTIFY_CLIENT_ID: 'fake',
  OWNER_SPOTIFY_ID: 'owner-id',
  APP_SECRET: 'fictitious-secret-only-for-browser-tests',
  PUBLIC_URL: WEB,
  SPOTIFY_ACCOUNTS_URL: SPOTIFY,
  SPOTIFY_API_URL: SPOTIFY,
  CRON_SECRET,
}
const unset = Object.fromEntries(Object.keys(spotify).map((name) => [name, '']))
const api = (port: string, settings: Record<string, string>) => ({
  // Always the fake catalog: the build under test never calls the real one.
  env: { PORT: port, DATABASE_URL, RECCOBEATS_URL: `${RECCOBEATS}/v1`, ...settings },
  url: `http://127.0.0.1:${port}/api/health`,
})
const firstApi = api('3100', spotify)
const apiSpecs = /.*\.api\.spec\.ts/

export default defineConfig({
  testDir: 'e2e',
  forbidOnly: !!process.env.CI,
  retries: 0,
  // One owner, one IP and one database: the tests cannot run at the same time.
  workers: 1,
  use: { baseURL: WEB, locale: 'es-ES', trace: 'retain-on-failure', actionTimeout: 5_000 },
  projects: [
    { name: 'api', testMatch: apiSpecs },
    { name: 'mobile', testIgnore: apiSpecs, use: { ...devices['Pixel 7'] } },
    { name: 'desktop', testIgnore: apiSpecs, use: { ...devices['Desktop Chrome'] } },
    // Other engines, on demand and only locally: CI installs Chromium alone.
    ...(process.env.E2E_ENGINES
      ? (['Desktop Safari', 'Desktop Firefox'] as const).map((device) => ({
          name: device === 'Desktop Safari' ? 'webkit' : 'firefox',
          testMatch: /(simple-screens|move)\.spec\.ts/,
          use: { ...devices[device] },
        }))
      : []),
  ],
  webServer: [
    { command: 'node e2e/fake-spotify.mjs', url: `${SPOTIFY}/_mode` },
    { command: 'node e2e/fake-reccobeats.mjs', url: `${RECCOBEATS}/_mode` },
    // The first API prepares the database before it listens.
    {
      command: 'node e2e/prepare-db.mjs && node scripts/serve-function.mjs',
      ...firstApi,
      env: { ...firstApi.env, OWNER_DATABASE_URL, APP_DATABASE_PASSWORD },
    },
    { command: 'node scripts/serve-function.mjs', ...api('3101', unset) },
    { command: 'node --import ./e2e/clock-ahead.mjs scripts/serve-function.mjs', ...api(new URL(API_AHEAD).port, spotify) },
    { command: 'pnpm --filter @setcraft/web preview', url: WEB, env: { PORT: '3100' } },
    { command: 'pnpm --filter @setcraft/web preview --port 4174 --bypass-lock', url: WEB_WITHOUT_SPOTIFY, env: { PORT: '3101' } },
  ],
})

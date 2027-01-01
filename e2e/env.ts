// Addresses and fictitious settings shared by the Playwright configuration and the tests.
export const WEB = 'http://127.0.0.1:4173'
export const WEB_WITHOUT_SPOTIFY = 'http://127.0.0.1:4174'
export const API_AHEAD = 'http://127.0.0.1:3102'
export const SPOTIFY = 'http://127.0.0.1:4180'
export const RECCOBEATS = 'http://127.0.0.1:4181'

export const CRON_SECRET = 'fictitious-cron-secret-only-for-tests'

// Its own database: the tests empty it, and the development one may hold a user.
export function testDatabaseUrl() {
  const url = new URL(process.env.DATABASE_URL ?? 'postgres://setcraft@127.0.0.1:5432/setcraft')
  if (url.pathname !== '/setcraft_e2e') url.pathname = '/setcraft_e2e'
  return url.href
}

// The API connects like in production, as a role without permission to change the tables.
export const APP_DATABASE_PASSWORD = 'fictitious-password-only-for-browser-tests'
export function appDatabaseUrl() {
  const url = new URL(testDatabaseUrl())
  url.username = 'setcraft_app'
  url.password = APP_DATABASE_PASSWORD
  return url.href
}

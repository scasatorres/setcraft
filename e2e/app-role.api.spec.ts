// The other browser tests only prove criterion 4 if the APIs they use connect as setcraft_app.
import { API_AHEAD, WEB, WEB_WITHOUT_SPOTIFY } from './env'
import { expect, sql, test } from './helpers'

test('the APIs under test are connected to the database as setcraft_app, never as the owner', async ({ request }) => {
  for (const origin of [WEB, WEB_WITHOUT_SPOTIFY, API_AHEAD]) {
    await expect
      .poll(async () => (await (await request.get(`${origin}/api/health`)).json()).database)
      .toBe('up')
  }

  const rows = await sql(`select usename from pg_stat_activity
    where datname = current_database() and pid <> pg_backend_pid() and backend_type = 'client backend'`)
  expect(rows.length).toBeGreaterThanOrEqual(3)
  expect([...new Set(rows.map((row) => row.usename))]).toEqual(['setcraft_app'])
})

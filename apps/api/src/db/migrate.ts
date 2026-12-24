import { fileURLToPath } from 'node:url'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { loadConfig } from '../config'
import { createPool } from './pool'

export async function runMigrations(connectionString: string) {
  const pool = createPool(connectionString)
  try {
    await migrate(drizzle(pool), {
      migrationsFolder: fileURLToPath(new URL('../../drizzle', import.meta.url)),
    })
  } finally {
    await pool.end()
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await runMigrations(loadConfig(process.env).DATABASE_URL)
  console.log('Migrations applied.')
}

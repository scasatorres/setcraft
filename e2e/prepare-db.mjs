// Creates and migrates the database of the browser tests (OWNER_DATABASE_URL points to
// it) and the role the API connects with.
import { execSync } from 'node:child_process'
import { createRequire } from 'node:module'

const pg = createRequire(new URL('../apps/api/package.json', import.meta.url))('pg')
const owner = process.env.OWNER_DATABASE_URL
const admin = new URL(owner)
const name = admin.pathname.slice(1)
admin.pathname = '/postgres'

const client = new pg.Client({ connectionString: admin.href })
await client.connect()
const { rowCount } = await client.query('select 1 from pg_database where datname = $1', [name])
if (!rowCount) await client.query(`create database "${name}"`)
await client.end()
// No pooler here: the role logs in to the server itself.
const env = { ...process.env, DATABASE_URL: owner, DATABASE_POOLER_URL: owner }
execSync('pnpm --filter @setcraft/api db:migrate', { stdio: 'inherit', env })
execSync('pnpm --filter @setcraft/api db:app-role', { stdio: 'inherit', env })

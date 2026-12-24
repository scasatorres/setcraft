// Creates and migrates the database of the browser tests (DATABASE_URL points to it).
import { execSync } from 'node:child_process'
import { createRequire } from 'node:module'

const pg = createRequire(new URL('../apps/api/package.json', import.meta.url))('pg')
const admin = new URL(process.env.DATABASE_URL)
const name = admin.pathname.slice(1)
admin.pathname = '/postgres'

const client = new pg.Client({ connectionString: admin.href })
await client.connect()
const { rowCount } = await client.query('select 1 from pg_database where datname = $1', [name])
if (!rowCount) await client.query(`create database "${name}"`)
await client.end()
execSync('pnpm --filter @setcraft/api db:migrate', { stdio: 'inherit' })

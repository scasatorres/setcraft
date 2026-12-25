import { spawnSync } from 'node:child_process'
import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { setUpAppRole } from '../src/db/app-role'
import { runMigrations } from '../src/db/migrate'

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

// Its own database and roles. The owner is no superuser, like that of Neon.
const id = randomBytes(4).toString('hex')
const database = `setcraft_role_${id}`
const owner = `owner_${id}`
const role = `app_${id}`
const other = `other_${id}`
const password = 'a1'.repeat(32)

const adminUrl = new URL(process.env.DATABASE_URL!)
const url = (user: string, name = database) => {
  const result = new URL(adminUrl)
  result.username = user
  result.pathname = `/${name}`
  return result.href
}
const options = { ownerUrl: url(owner), poolerUrl: url(owner), password, role }

async function query(connectionString: string, text: string) {
  const client = new pg.Client({ connectionString })
  await client.connect()
  try {
    return (await client.query(text)).rows
  } finally {
    await client.end()
  }
}
const admin = (text: string) => query(adminUrl.href, text)
const asApp = (text: string) => query(url(role), text)
const asOwner = (text: string) => query(url(owner), text)

const tables = async () =>
  (await asOwner("select tablename from pg_tables where schemaname = 'public'")).map((row) => row.tablename as string)

const privileges = () =>
  asOwner(`
    select 'relation' as kind, n.nspname || '.' || c.relname as name, c.relacl::text as acl
      from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'drizzle')
    union all select 'schema', nspname, nspacl::text from pg_namespace where nspname in ('public', 'drizzle')
    union all select 'default', defaclobjtype::text, defaclacl::text from pg_default_acl
    union all select 'database', datname, datacl::text from pg_database where datname = current_database()
    order by 1, 2`)

/** Whether the stored SCRAM verifier is that of the password: the local server trusts everyone. */
async function hasPassword(value: string) {
  const [row] = await admin(`select rolpassword from pg_authid where rolname = '${role}'`)
  const [, iterations, salt, storedKey] = /^SCRAM-SHA-256\$(\d+):([^$]+)\$([^:]+):/.exec(row!.rolpassword)!
  const salted = pbkdf2Sync(value, Buffer.from(salt!, 'base64'), Number(iterations), 32, 'sha256')
  const clientKey = createHmac('sha256', salted).update('Client Key').digest()
  return createHash('sha256').update(clientKey).digest('base64') === storedKey
}

beforeAll(async () => {
  await admin(`create role ${owner} login createrole`)
  await admin(`create database ${database} owner ${owner}`)
  await runMigrations(url(owner))
  await setUpAppRole(options)
})

afterAll(async () => {
  await admin(`drop database if exists ${database} with (force)`)
  for (const name of [role, other, owner]) await admin(`drop role if exists ${name}`)
})

describe('the application role', () => {
  it('has the password it is given', async () => {
    expect(await hasPassword(password)).toBe(true)
    expect(await hasPassword('another')).toBe(false)
  })

  it('reads and writes every table, without TRUNCATE', async () => {
    expect((await tables()).length).toBeGreaterThan(1)
    for (const table of await tables()) {
      const [row] = await asApp(`select
        has_table_privilege('public.${table}', 'select') as read,
        has_table_privilege('public.${table}', 'insert') as add,
        has_table_privilege('public.${table}', 'update') as change,
        has_table_privilege('public.${table}', 'delete') as remove,
        has_table_privilege('public.${table}', 'truncate') as empty`)
      expect(row, table).toEqual({ read: true, add: true, change: true, remove: true, empty: false })
      await expect(asApp(`select * from public.${table}`)).resolves.toBeDefined()
    }
    await asApp("insert into usage_counters (key, window_start) values ('k', now())")
    await asApp("update usage_counters set count = 3 where key = 'k'")
    expect(await asApp("select count from usage_counters where key = 'k'")).toEqual([{ count: 3 }])
    await asApp("delete from usage_counters where key = 'k'")
    expect(await asApp('select 1 from usage_counters')).toEqual([])
  })

  it.each([
    'create table public.mine (id int)',
    'create schema mine',
    'alter table usage_counters add column mine int',
    'drop table usage_counters',
    'truncate usage_counters',
    'create temp table mine (id int)',
    'select * from drizzle.__drizzle_migrations',
  ])('cannot run «%s»', async (statement) => {
    // 42501: insufficient_privilege, also for «must be owner of table».
    await expect(asApp(statement)).rejects.toMatchObject({ code: '42501' })
  })

  it('reaches the tables of a later migration with no other step', async () => {
    await asOwner('create table later (id serial primary key, name text)')
    await asApp("insert into later (name) values ('a'), ('a')")
    await asApp("update later set name = 'b' where id = 1")
    await asApp('delete from later where id = 2')

    expect(await asApp('select * from later')).toEqual([{ id: 1, name: 'b' }])
    await expect(asApp('truncate later')).rejects.toMatchObject({ code: '42501' })
  })

  it('keeps the same permissions when the step runs again', async () => {
    const before = await privileges()

    await setUpAppRole(options)

    expect(await privileges()).toEqual(before)
  })

  it('takes the new password of a new run', async () => {
    await setUpAppRole({ ...options, password: 'b2'.repeat(32) })

    expect(await hasPassword('b2'.repeat(32))).toBe(true)
  })
})

describe('the step fails', () => {
  it('when the role cannot log in through the pooler', async () => {
    const poolerUrl = new URL(url(owner))
    poolerUrl.port = '1'

    await expect(setUpAppRole({ ...options, poolerUrl: poolerUrl.href })).rejects.toThrow('ECONNREFUSED')
  })

  it('when the role can create tables', async () => {
    await asOwner(`grant create on schema public to ${role}`)

    await expect(setUpAppRole(options)).rejects.toThrow('can create tables')
    expect(await tables()).not.toContain('app_role_check')
    await asOwner(`revoke create on schema public from ${role}`)
  })

  it('when the role is a member of another', async () => {
    await admin(`create role ${other}`)
    await admin(`grant ${other} to ${role}`)

    await expect(setUpAppRole(options)).rejects.toThrow('member of another role')
    await admin(`revoke ${other} from ${role}`)
  })

  it('when the role cannot be created, leaving permissions as they were', async () => {
    const before = await privileges()

    // Names starting with pg_ are reserved.
    await expect(setUpAppRole({ ...options, role: 'pg_mine' })).rejects.toThrow()
    expect(await privileges()).toEqual(before)
  })

  it.each([
    ['the owner cannot connect', { DATABASE_URL: 'postgres://o:fake-owner-password@127.0.0.1:1/db' }],
    ['a variable is missing', { DATABASE_URL: '' }],
  ])('as a command, without printing secrets, when %s', (_, env) => {
    const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/db/app-role.ts'], {
      cwd: resolve(import.meta.dirname, '..'),
      env: {
        PATH: process.env.PATH,
        DATABASE_POOLER_URL: 'postgres://o:fake-owner-password@127.0.0.1:1/db',
        APP_DATABASE_PASSWORD: 'fake-app-password',
        ...env,
      },
      encoding: 'utf8',
    })
    const output = result.stdout + result.stderr

    expect(result.status).toBe(1)
    expect(output).toContain('Application role not set up:')
    expect(output).not.toMatch(/fake-(owner|app)-password|127\.0\.0\.1/)
  })
})

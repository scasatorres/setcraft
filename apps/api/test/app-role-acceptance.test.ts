// Acceptance criteria of the database role of the app, on a real PostgreSQL.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createServer, type Server, type Socket } from 'node:net'
import { resolve } from 'node:path'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { setUpAppRole } from '../src/db/app-role'
import { runMigrations } from '../src/db/migrate'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 30_000 })

const id = randomBytes(4).toString('hex')
const database = `setcraft_accept_${id}`
const role = `accept_${id}`
const password = 'c3'.repeat(32)

const adminUrl = new URL(process.env.DATABASE_URL!)
const url = (user = adminUrl.username) => {
  const result = new URL(adminUrl)
  result.username = user
  result.pathname = `/${database}`
  return result.href
}
const options = { ownerUrl: url(), poolerUrl: url(), password, role }

async function query(connectionString: string, text: string) {
  const client = new pg.Client({ connectionString })
  await client.connect()
  try {
    return (await client.query(text)).rows
  } finally {
    await client.end()
  }
}

let tables: string[] = []

beforeAll(async () => {
  await query(adminUrl.href, `create database ${database}`)
  await runMigrations(url())
  await setUpAppRole(options)
  const rows = await query(url(), "select tablename from pg_tables where schemaname = 'public' order by 1")
  tables = rows.map((row) => row.tablename)
})

afterAll(async () => {
  await query(adminUrl.href, `drop database if exists ${database} with (force)`)
  await query(adminUrl.href, `drop role if exists ${role}`)
})

describe('1: what the role can and cannot do', () => {
  it('cannot alter, drop, truncate or index any table', async () => {
    expect(tables.length).toBeGreaterThan(1)
    for (const table of tables) {
      for (const statement of [
        `alter table public."${table}" add column mine int`,
        `alter table public."${table}" rename to mine`,
        `drop table public."${table}" cascade`,
        `truncate public."${table}" cascade`,
        `create index mine on public."${table}" ((1))`,
      ]) {
        await expect(query(url(role), statement), statement).rejects.toMatchObject({ code: '42501' })
      }
    }
  })

  it.each([
    'create view public.mine as select 1',
    'create sequence public.mine',
    "create type public.mine as enum ('a')",
    "create function public.mine() returns int language sql as 'select 1'",
    'create table drizzle.mine (id int)',
    'create temporary table mine (id int)',
    'select 1 as id into temp mine',
    'drop schema public cascade',
    'alter schema public rename to mine',
    'create role mine_role',
    'create database mine_database',
  ])('cannot run «%s»', async (statement) => {
    await expect(query(url(role), statement)).rejects.toMatchObject({ code: '42501' })
  })

  it('runs select, insert, update and delete on every table', async () => {
    for (const table of tables) {
      const [first] = await query(
        url(),
        `select column_name as name from information_schema.columns
          where table_schema = 'public' and table_name = '${table}' and is_identity = 'NO' and is_generated = 'NEVER'
          order by ordinal_position limit 1`,
      )
      const target = `public."${table}"`
      for (const statement of [
        `select * from ${target}`,
        `insert into ${target} select * from ${target} where false`,
        `update ${target} set "${first!.name}" = "${first!.name}"`,
        `delete from ${target} where false`,
      ]) {
        await expect(query(url(role), statement), statement).resolves.toEqual([])
      }
    }
  })
})

/** A pooler that does not let the role in: it rejects the password or never answers. */
async function fakePooler(answer: 'rejects' | 'silent') {
  const sockets: Socket[] = []
  const server: Server = createServer((socket) => {
    sockets.push(socket)
    socket.on('error', () => {})
    socket.once('data', () => {
      if (answer === 'silent') return
      const fields = Buffer.from('SFATAL\0C28P01\0Mpassword authentication failed\0\0')
      const header = Buffer.alloc(5)
      header.write('E')
      header.writeInt32BE(fields.length + 4, 1)
      socket.end(Buffer.concat([header, fields]))
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const address = server.address() as { port: number }
  return {
    url: `postgres://o:fake-owner-password@127.0.0.1:${address.port}/${database}`,
    close: () => {
      for (const socket of sockets) socket.destroy()
      server.close()
    },
  }
}

describe('3 and 5: a pooler that does not let the role in', () => {
  it('fails the step when it rejects the password, and the next run succeeds', async () => {
    const pooler = await fakePooler('rejects')
    try {
      await expect(setUpAppRole({ ...options, poolerUrl: pooler.url })).rejects.toMatchObject({ code: '28P01' })
    } finally {
      pooler.close()
    }

    await expect(setUpAppRole(options)).resolves.toBeUndefined()
  })

  it('fails the step instead of waiting for ever when it never answers', async () => {
    const pooler = await fakePooler('silent')
    try {
      await expect(setUpAppRole({ ...options, poolerUrl: pooler.url })).rejects.toThrow(/timeout/i)
    } finally {
      pooler.close()
    }
  })
})

/** The command as scripts/deploy.sh runs it. */
function command(env: Record<string, string>) {
  const child = spawn('pnpm', ['--filter', '@setcraft/api', 'db:app-role'], {
    cwd: resolve(import.meta.dirname, '../../..'),
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env },
  })
  let output = ''
  child.stdout.on('data', (chunk) => (output += chunk))
  child.stderr.on('data', (chunk) => (output += chunk))
  return new Promise<{ status: number | null; output: string }>((done) =>
    child.on('close', (status) => done({ status, output })),
  )
}

describe('5 and 6: the command of the release', () => {
  const secret = /fake-(owner|app)-password/

  it.each([
    ['the owner URL is malformed', 'postgres://o:fake-owner-password@[bad/db'],
    ['the owner cannot connect', 'postgres://o:fake-owner-password@127.0.0.1:1/db'],
  ])('exits with an error and prints no secret when %s', async (_, ownerUrl) => {
    const run = await command({
      DATABASE_URL: ownerUrl,
      DATABASE_POOLER_URL: ownerUrl,
      APP_DATABASE_PASSWORD: 'fake-app-password',
    })

    expect(run.status).not.toBe(0)
    expect(run.output).toContain('Application role not set up:')
    expect(run.output).not.toMatch(secret)
    expect(run.output).not.toContain('postgres://')
  })

  // The command has no role option: this one is the real setcraft_app of the local server,
  // whose password the browser tests set again on every run.
  it('exits with an error when the pooler rejects the role, and without one succeeds, printing no secret', async () => {
    const env = { DATABASE_URL: url(), APP_DATABASE_PASSWORD: 'fake-app-password' }
    const pooler = await fakePooler('rejects')
    try {
      const failed = await command({ ...env, DATABASE_POOLER_URL: pooler.url })

      expect(failed.status).not.toBe(0)
      expect(failed.output).toContain('Application role not set up:')
      expect(failed.output).not.toMatch(secret)
      expect(failed.output).not.toContain('postgres://')
    } finally {
      pooler.close()
    }

    const done = await command({ ...env, DATABASE_POOLER_URL: url() })

    expect(done.status, done.output).toBe(0)
    expect(done.output).toContain('Application role ready.')
    expect(done.output).not.toMatch(secret)
    expect(done.output).not.toContain('postgres://')
  })
})

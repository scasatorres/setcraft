import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'

const script = resolve(import.meta.dirname, 'with-db.mjs')
const remote = 'postgres://user@db.example.com/prod'
const print = 'node -p process.env.DATABASE_URL'

function run(args: string[], dotenv: string, databaseUrl: string) {
  const cwd = mkdtempSync(join(tmpdir(), 'with-db-'))
  writeFileSync(join(cwd, '.env'), dotenv)
  const env: NodeJS.ProcessEnv = { ...process.env, DATABASE_URL: databaseUrl }
  delete env.PORT
  return spawnSync('node', [script, ...args], { cwd, env, encoding: 'utf8' })
}

it('refuses to run tests against a remote database', () => {
  const result = run(['--local', print], '', remote)

  expect(result.status).toBe(1)
  expect(result.stderr).toContain('local database')
  expect(result.stdout).toBe('')
})

it('ignores .env for tests', () => {
  // PORT is not in the child environment, so it could only come from .env.
  const result = run(['--local', 'node -p process.env.PORT'], 'PORT=1\n', 'postgres://u@127.0.0.1/x')

  expect(result.stdout.trim()).toBe('undefined')
})

it.each([
  'postgres://u@127.0.0.1/x?host=db.example.com',
  'postgres://u:se/cret@db.example.com/x',
])('rejects %s without printing it', (databaseUrl) => {
  const result = run(['--local', print], '', databaseUrl)

  expect(result.status).toBe(1)
  expect(result.stdout + result.stderr).not.toContain('example.com')
})

it('keeps an exported database over .env outside tests', () => {
  const result = run([print], 'DATABASE_URL=postgres://ignored@127.0.0.1/x\n', remote)

  expect(result.stdout.trim()).toBe(remote)
})

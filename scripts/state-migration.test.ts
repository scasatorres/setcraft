// migrate_state of the wizard with the real terraform and a throwaway schema in the
// local PostgreSQL. No provider and no real resource: only `terraform_data`.
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

const script = resolve(import.meta.dirname, 'setup-wizard.sh')
const database = new URL(process.env.DATABASE_URL ?? 'postgres://invalid')
database.searchParams.set('sslmode', 'disable')
const schemas: string[] = []

const env = { ...process.env, PG_CONN_STR: database.href }

function terraform(dir: string, ...args: string[]) {
  const result = spawnSync('terraform', ['-chdir=infra', ...args], { cwd: dir, env, encoding: 'utf8' })
  if (result.status !== 0) throw new Error(result.stderr)
  return result.stdout
}

function configure(dir: string, backend: string, value: string) {
  writeFileSync(
    join(dir, 'infra/main.tf'),
    `terraform {\n  backend ${backend}\n}\nresource "terraform_data" "a" {\n  input = "${value}"\n}\n`,
  )
}

// A computer with the local state of earlier runs, as the previous wizard left it.
function computer(value: string) {
  const dir = mkdtempSync(join(tmpdir(), 'state-'))
  mkdirSync(join(dir, 'infra'))
  configure(dir, '"local" {}', value)
  terraform(dir, 'init', '-input=false', `-backend-config=path=${join(dir, 'local.tfstate')}`)
  terraform(dir, 'apply', '-input=false', '-auto-approve')
  return dir
}

// Runs migrate_state, answering "yes" to Terraform as the wizard tells you to.
function migrate(dir: string, schema: string, value: string) {
  configure(dir, `"pg" {\n    schema_name = "${schema}"\n  }`, value)
  return spawnSync('bash', ['-c', 'source "$1"; STATE="$2"; migrate_state', '_', script, join(dir, 'local.tfstate')], {
    cwd: dir,
    env: { ...env, NEON_API_KEY: 'fake', VERCEL_API_TOKEN: 'fake' },
    input: 'yes\n',
    encoding: 'utf8',
  })
}

const stored = (dir: string) =>
  (JSON.parse(terraform(dir, 'state', 'pull')) as { resources: { instances: { attributes: { input: { value: string } } }[] }[] })
    .resources.map((resource) => resource.instances[0]!.attributes.input.value)

function newSchema() {
  const schema = `qa_state_${randomBytes(6).toString('hex')}`
  schemas.push(schema)
  return schema
}

afterAll(async () => {
  const { Client } = createRequire(resolve(import.meta.dirname, '../apps/api/package.json'))('pg')
  const client = new Client({ connectionString: process.env.DATABASE_URL })
  await client.connect()
  for (const schema of schemas) await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
  await client.end()
})

describe('moving the state to PostgreSQL', { timeout: 60_000 }, () => {
  it('keeps the resources, also when repeated', () => {
    const schema = newSchema()
    const dir = computer('v1')

    for (let run = 0; run < 2; run++) {
      expect(migrate(dir, schema, 'v1').status).toBe(0)
      expect(stored(dir)).toEqual(['v1'])
    }
    expect(spawnSync('terraform', ['-chdir=infra', 'plan', '-detailed-exitcode'], { cwd: dir, env }).status).toBe(0)
  })

  it('does not replace a newer state of the destination with a stale local one', () => {
    const schema = newSchema()
    const newer = computer('newer')
    expect(migrate(newer, schema, 'newer').status).toBe(0)
    const stale = computer('stale')

    migrate(stale, schema, 'stale')

    expect(stored(newer)).toEqual(['newer'])
  })
})

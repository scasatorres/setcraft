// The helpers of the wizard, loaded without running it (all but its last line),
// with fake curl, terraform, gh and pnpm. The wizard itself is never run.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it, vi } from 'vitest'

// These tests start many processes: on a busy machine they take longer than 5 s.
vi.setConfig({ testTimeout: 30_000 })

const script = resolve(import.meta.dirname, 'setup-wizard.sh')
const databaseUrl = 'postgres://app@db.example.com/setcraft?sslmode=require'

function run(call: string, fakes: Record<string, string> = {}, input = '') {
  const dir = mkdtempSync(join(tmpdir(), 'wizard-'))
  for (const [name, body] of Object.entries(fakes)) {
    writeFileSync(join(dir, name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 })
  }
  const code = `eval "$(sed '$d' "$1")"
    STATE="$2/state" NEON_API_KEY=neon-test VERCEL_API_TOKEN=vercel-test POLL_SECONDS=0
    GITHUB_REPOSITORY=owner/repo
    ${call}`
  const result = spawnSync('bash', ['-c', code, 'bash', script, dir], {
    cwd: dir,
    env: { PATH: `${dir}:${process.env.PATH}`, HOME: dir },
    input,
    encoding: 'utf8',
  })
  const read = (name: string) =>
    existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : ''
  return { status: result.status, output: result.stdout + result.stderr, read }
}

const site = (health: string, page = '<div id="app"></div>') => ({
  curl: `case "\${@: -1}" in */api/health) echo '${health}' ;; *) echo '${page}' ;; esac`,
})

it('accepts a site that serves the web with API and database up', () => {
  const result = run('check_site example.test', site('{"api":"up","database":"up"}'))

  expect(result.status).toBe(0)
})

it('rejects a site whose database is down', () => {
  const result = run('check_site example.test', site('{"api":"up","database":"down"}'))

  expect(result.status).toBe(1)
  expect(result.output).toContain('/api/health')
})

it('checks "/" even when the health endpoint is fine', () => {
  const fakes = site('{"api":"up","database":"up"}', 'NOT_FOUND')
  const result = run('check_site example.test', fakes)

  expect(result.status).toBe(1)
  expect(result.output).toContain('«/»')
})

it('takes the vercel.app address of the project when the expected name is taken', () => {
  const domains = JSON.stringify({
    domains: [
      { name: 'other.example.com', verified: true },
      { name: 'setcraft-abc.vercel.app', verified: true, redirect: null },
    ],
  })
  const result = run(
    'PROJECT_ID=prj_1 TEAM_QUERY=""; find_domain setcraft.vercel.app; echo "got=$DOMAIN"',
    { curl: `echo '${domains}'` },
  )

  expect(result.output).toContain('got=setcraft-abc.vercel.app')
})

// The state holds no password: the connection string is asked to Neon.
const migrate = 'migrate_database prj-1 db app'
const neon = (answer: string) => ({
  curl: `echo "$*" > curl.log; cat > /dev/null; echo '${answer}'`,
  pnpm: 'echo "$*" > args; printf %s "$DATABASE_URL" > url',
})

it('gives the connection string from Neon to the migration only through the environment', () => {
  const result = run(migrate, neon(JSON.stringify({ uri: databaseUrl })))

  expect(result.status).toBe(0)
  expect(result.read('url')).toBe(databaseUrl)
  expect(result.read('curl.log')).toContain(
    '/projects/prj-1/connection_uri?database_name=db&role_name=app&pooled=false',
  )
  expect(result.read('curl.log')).not.toContain('neon-test')
  expect(result.read('args') + result.read('state') + result.output).not.toContain('db.example.com')
})

it('does not migrate when Neon gives no connection string', () => {
  const result = run(migrate, neon('{}'))

  expect(result.status).toBe(1)
  expect(result.read('args')).toBe('')
})

it('hides the connection string and its password from the log of GitHub Actions', () => {
  const uri = 'postgres://app:fake-password@db.example.com/setcraft'
  const result = run(`GITHUB_ACTIONS=true; ${migrate}`, neon(JSON.stringify({ uri })))

  expect(result.output).toContain(`::add-mask::${uri}\n`)
  expect(result.output).toContain('::add-mask::fake-password\n')
})

it.each([
  [
    'postgresql://u:p@host/db?sslmode=require&channel_binding=require',
    'postgresql://u:p@host/db?sslmode=require',
  ],
  [
    'postgresql://u:p@host/db?channel_binding=require&sslmode=require',
    'postgresql://u:p@host/db?sslmode=require',
  ],
  ['postgresql://u:p@host/db?channel_binding=require', 'postgresql://u:p@host/db'],
  ['postgresql://u:p@host/db', 'postgresql://u:p@host/db'],
])('takes channel_binding out of %s', (given, clean) => {
  expect(run(`clean_connection '${given}'`).output).toBe(clean)
})

// lib/pq, inside Terraform, only sends the server name (SNI) with verify-full,
// and Neon needs it to find the database.
it.each([
  [
    'postgresql://u:p@ep-a.eu-central-1.aws.neon.tech/db?sslmode=require&channel_binding=require',
    'postgresql://u:p@ep-a.eu-central-1.aws.neon.tech/db?sslmode=verify-full',
  ],
  [
    'postgresql://u:p@ep-a.eu-central-1.aws.neon.tech/db',
    'postgresql://u:p@ep-a.eu-central-1.aws.neon.tech/db?sslmode=verify-full',
  ],
  [
    'postgresql://u:p@ep-a.neon.tech:5432/db?connect_timeout=5',
    'postgresql://u:p@ep-a.neon.tech:5432/db?connect_timeout=5&sslmode=verify-full',
  ],
  ['postgresql://u:p@host/db?sslmode=require', 'postgresql://u:p@host/db?sslmode=require'],
])('makes Terraform name the Neon server in %s', (given, clean) => {
  expect(run(`clean_connection '${given}'`).output).toBe(clean)
})

it('gives Terraform the keys without putting them in its arguments', () => {
  const result = run('PG_CONN_STR=conn-test; tf plan', {
    terraform: 'echo "$*" > args; echo "$NEON_API_KEY $VERCEL_API_TOKEN $PG_CONN_STR" > env',
  })

  expect(result.read('env')).toBe('neon-test vercel-test conn-test\n')
  expect(result.read('args')).toBe('-chdir=infra plan\n')
})

const settings = 'ENV_FILE=setup.env; '

it('clears a saved setting with "-"', () => {
  const result = run(
    `${settings}write_env TF_VAR_vercel_team old; load_settings
    ask_optional TF_VAR_vercel_team Team; save_answer TF_VAR_vercel_team
    echo "team=\${TF_VAR_vercel_team-unset}"`,
    {},
    '-\n',
  )

  expect(result.output).toContain('«-»')
  expect(result.output).toContain('team=unset')
  expect(result.read('setup.env')).toBe('')
})

it.each([
  'TF_VAR_github_repository',
  'TF_VAR_neon_region',
  'TF_VAR_vercel_region',
])('remembers %s for the next run', (key) => {
  const result = run(
    `${settings}export ${key}=given; load_settings; unset ${key}; load_settings
    bash -c 'echo "got=$${key}"'`,
  )

  expect(result.output).toContain('got=given')
})

it('lists what is missing without claiming the setup is complete', () => {
  const result = run('incomplete_notice "Despliegue"')

  expect(result.output).toContain('incompleta')
  expect(result.output).toContain('- Despliegue')
  expect(result.output).not.toContain('Setup complete')
})

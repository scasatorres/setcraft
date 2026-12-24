// The helpers of the wizard, loaded without running it (all but its last line),
// with fake curl, terraform and pnpm. The wizard itself is never run.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'

const script = resolve(import.meta.dirname, 'setup-wizard.sh')
const databaseUrl = 'postgres://app@db.example.com/setcraft?sslmode=require'

function run(call: string, fakes: Record<string, string> = {}, input = '') {
  const dir = mkdtempSync(join(tmpdir(), 'wizard-'))
  for (const [name, body] of Object.entries(fakes)) {
    writeFileSync(join(dir, name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 })
  }
  const code = `eval "$(sed '$d' "$1")"
    STATE="$2/state" NEON_API_KEY=neon-test VERCEL_API_TOKEN=vercel-test POLL_SECONDS=0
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

// Keeps its arguments, and reads the header from stdin as curl -K - does.
const vercel = (state: string) => ({
  curl: `echo "$*" >> curl.log; cat > /dev/null
    case "$*" in *-d*) echo '{"id":"dpl_1"}' ;; *) echo '{"readyState":"${state}"}' ;; esac`,
})
const deploy =
  'PROJECT_ID=prj_1 TEAM_QUERY="" TF_VAR_project_name=setcraft GITHUB_REPOSITORY=owner/repo; deploy_production'

it('deploys the main branch of GitHub and keeps the token out of the arguments', () => {
  const result = run(deploy, vercel('READY'))

  expect(result.status).toBe(0)
  expect(result.read('curl.log')).toContain('"ref": "main"')
  expect(result.read('curl.log')).not.toContain('vercel-test')
})

it('fails when the build fails', () => {
  expect(run(deploy, vercel('ERROR')).status).toBe(1)
})

// The state holds no password: the wizard asks Neon for the connection string.
const neonState = JSON.stringify({
  resources: [
    {
      type: 'neon_project',
      instances: [{ attributes: { id: 'prj-1', database_name: 'db', database_user: 'app' } }],
    },
  ],
})
const migrate = `printf %s '${neonState}' > "$STATE"; migrate_database`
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

const terraform = { terraform: 'echo "$2" >> tf.log' }

it('does not apply a plan that is not confirmed', () => {
  const result = run('apply_infra', terraform, 'n\n')

  // 2: declined, which the wizard tells apart from a failure.
  expect(result.status).toBe(2)
  expect(result.read('tf.log')).toBe('plan\n')
})

it('applies a confirmed plan', () => {
  const result = run('apply_infra', terraform, 'y\n')

  expect(result.status).toBe(0)
  expect(result.read('tf.log')).toBe('plan\napply\n')
})

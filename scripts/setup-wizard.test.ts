// The helpers of the wizard, loaded without running it (all but its last line),
// with fake curl, terraform and pnpm and, for Git, a local repository that stands
// for GitHub. The wizard itself is never run.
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

// A Vercel project and one of its variables, as Terraform keeps them.
const variable = {
  module: 'module.hosting',
  type: 'vercel_project_environment_variable',
  name: 'corepack',
}
const project = (teamId: string | null) => ({
  module: 'module.hosting',
  type: 'vercel_project',
  name: 'this',
  instances: [{ identity: { team_id: teamId, project_id: 'prj_1' } }],
})
const stateOf = (...resources: object[]) => JSON.stringify({ resources })

// `state rm` of the project leaves only its variable; `import` answers as asked.
const repairFakes = (importStatus: number, httpCode = '200') => ({
  terraform: `echo "$*" >> tf.log
    case "$2 $3" in
      "state rm") printf %s '${stateOf(variable)}' > state ;;
      import*) exit ${importStatus} ;;
    esac`,
  curl: `echo "$*" >> curl.log; cat > /dev/null; printf ${httpCode}`,
})
const repair = (...resources: object[]) =>
  `printf %s '${stateOf(...resources)}' > "$STATE"; TF_VAR_project_name=setcraft; repair_project_state`

it('imports again a project stored without its team', () => {
  const result = run(repair(project(null), variable), repairFakes(0))

  expect(result.status).toBe(0)
  expect(result.read('tf.log')).toMatch(/state rm .*module\.hosting\.vercel_project\.this\n/)
  expect(result.read('tf.log')).toMatch(/import .*module\.hosting\.vercel_project\.this prj_1\n/)
  expect(result.read('state.reimport-pending')).toBe('')
})

it('leaves a project stored with its team alone', () => {
  const result = run(repair(project('team_1'), variable), repairFakes(0))

  expect(result.status).toBe(0)
  expect(result.read('tf.log')).toBe('')
})

it('imports the same project on the run after a failed import', () => {
  const rerun = `${repair(project(null), variable)} && exit 9
    cat "$STATE.reimport-pending" > marker
    tf() { echo "$*" >> second.log; }
    repair_project_state`
  const result = run(rerun, repairFakes(1))

  expect(result.status).toBe(0)
  expect(result.read('marker')).toBe('prj_1\n')
  expect(result.read('second.log')).toBe(
    'import -input=false module.hosting.vercel_project.this prj_1\n',
  )
  expect(result.read('state.reimport-pending')).toBe('')
})

it.each([
  ['stored without its team', [project(null), variable]],
  ['of which only the variables are left', [variable]],
])('drops the variables of a deleted project %s, so the plan can go on', (_, resources) => {
  const result = run(repair(...resources), repairFakes(1, '404'))

  expect(result.status).toBe(0)
  expect(result.read('tf.log')).toMatch(
    /state rm .*module\.hosting\.vercel_project_environment_variable\.corepack\n/,
  )
  expect(result.read('state.reimport-pending')).toBe('')
})

it('keeps the variables when Vercel does not say the project is gone', () => {
  const result = run(repair(variable), repairFakes(1, '403'))

  expect(result.status).toBe(1)
  expect(result.read('tf.log')).not.toContain('state rm')
})

// The folder of the wizard is a repository; a bare one stands for GitHub.
const publishedRepo = `export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com
  export GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com
  git config --global url."$2/github.git".insteadOf https://github.com/owner/repo.git
  git init -q --bare github.git
  git init -q -b main work && cd work
  git commit -q --allow-empty -m one
  git push -q "$2/github.git" main
  GITHUB_REPOSITORY=owner/repo`

it('accepts a clean copy of the published main', () => {
  const result = run(`${publishedRepo}; require_published_code`)

  expect(result.status).toBe(0)
})

it.each([
  ['an untracked file', 'touch new-file'],
  ['a commit not in main', 'git commit -q --allow-empty -m two'],
  ['an older commit than main', 'git commit -q --allow-empty -m two && git push -q "$2/github.git" main && git reset -q --hard HEAD~1'],
  ['a repository it cannot fetch', 'rm -rf "$2/github.git"'],
])('rejects a copy with %s', (_, change) => {
  const result = run(`${publishedRepo}; ${change}; require_published_code`)

  expect(result.status).toBe(1)
  expect(result.output).toContain('⚠')
})

it('publishes the same commit that was checked', () => {
  const result = run(`HEAD_SHA=abc123; ${deploy}`, vercel('READY'))

  expect(result.read('curl.log')).toContain('"sha": "abc123"')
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

// scripts/deploy.sh, as deploy.yml runs it, on a copy in a temporary directory with
// fake terraform, curl and pnpm. Nothing real is reached.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const dbUrl = 'postgres://app:fake-db-password@db.example.com/setcraft'
const stateConn = 'postgresql://state:fake-state-password@ep-state.example.com/neondb'
const secrets = {
  NEON_API_KEY: 'fake-neon-key',
  VERCEL_API_TOKEN: 'fake-vercel-token',
  PG_CONN_STR: stateConn,
}
const settings = {
  TF_VAR_owner_spotify_id: 'fake-owner-id',
  TF_VAR_spotify_client_id: 'client',
  TF_VAR_project_name: 'setcraft',
  TF_VAR_vercel_team: 'team_1',
  TF_VAR_production_domain: 'setcraft.vercel.app',
  // Unset GitHub variables arrive empty.
  TF_VAR_neon_org_id: '',
  TF_VAR_database_url_version: '',
}
const login =
  'https://accounts.spotify.com/authorize?client_id=client&redirect_uri=https%3A%2F%2Fsetcraft.vercel.app%2Fapi%2Fauth%2Fcallback'

const plan = (actions = ['update'], address = 'module.hosting.vercel_project.this', value = 'old') =>
  JSON.stringify({
    format_version: '1.2',
    resource_changes: [{ address, change: { actions, after: { value: `fake-plan-${value}` } } }],
    output_changes: { production_domain: { actions: ['no-op'], after: `fake-plan-${value}` } },
  })

const prelude = `#!/usr/bin/env bash
step() { echo "$1" >> "$FX/steps"; if [[ "\${FAIL:-}" == "$1" ]]; then echo "fake error in $1" >&2; exit 1; fi; }
`
const fakes: Record<string, string> = {
  terraform: `echo "terraform $*" >> "$FX/argv"; env >> "$FX/terraform.env"
case "$2" in
  init) step init ;;
  plan) step plan
    for arg in "$@"; do [[ "$arg" != -out=* ]] || { echo plan > "\${arg#-out=}"; echo "\${arg#-out=}" >> "$FX/plan-files"; }; done
    exit "\${PLAN_STATUS:-0}" ;;
  show) step show; [[ -f "$4" ]] && printf '%s' "$PLAN_JSON" ;;
  apply) [[ -f "\${@: -1}" ]] || exit 1; step apply ;;
  output)
    [[ "\${NO_OUTPUT:-}" != "$4" ]] || exit 1
    [[ "\${EMPTY_OUTPUT:-}" != "$4" ]] || exit 0
    case "$4" in
      neon_project_id) printf neon-1 ;; neon_database_name) printf db ;; neon_database_user) printf app ;;
      vercel_project_id) printf prj_1 ;; vercel_team_id) printf team_1 ;; production_domain) printf setcraft.vercel.app ;;
      *) exit 1 ;;
    esac ;;
esac`,
  // TIP is the commit at the head of main; empty stands for no answer.
  git: `echo "git $*" >> "$FX/argv"; [[ -n "\${TIP:-}" ]] || exit 1
printf '%s\\trefs/heads/main\\n' "$TIP"`,
  pnpm: `echo "pnpm $*" >> "$FX/argv"
if [[ "$1 $2" == "exec vercel" ]]; then env >> "$FX/vercel.env"; step deploy; exit; fi
env >> "$FX/pnpm.env"
case "$*" in
  *db:migrate) step migrate; printf %s "$DATABASE_URL" > "$FX/migrated" ;;
  build) step build ;;
esac`,
  curl: `echo "curl $*" >> "$FX/argv"; env >> "$FX/curl.env"
[[ "$1" == -K ]] && cat > /dev/null
case "$*" in
  */environments/infra-approval*) step reviewers; printf '%s' "$ENVIRONMENT" ;;
  *connection_uri*) step neon; printf '{"uri":"${dbUrl}"}' ;;
  */domains*) step domains; printf '{"domains":[{"name":"%s","verified":true,"redirect":null}]}' "\${REAL_DOMAIN:-setcraft.vercel.app}" ;;
  */api/health*) step health; if [[ -n "\${HEALTH:-}" ]]; then echo "$HEALTH"; else echo '{"api":"up","database":"up"}'; fi ;;
  */api/auth/login*) step login; printf '%s' "$LOGIN_ANSWER" ;;
  *) step site; echo '<div id="app"></div>' ;;
esac`,
}

function deploy(command: string, env: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'deploy-'))
  const fx = join(root, 'fx')
  const repo = join(root, 'repo')
  for (const dir of [join(fx, 'bin'), join(repo, 'scripts'), join(repo, 'infra')])
    mkdirSync(dir, { recursive: true })
  for (const file of ['deploy.sh', 'setup-wizard.sh'])
    copyFileSync(resolve(import.meta.dirname, file), join(repo, 'scripts', file))
  for (const [name, body] of Object.entries(fakes))
    writeFileSync(join(fx, 'bin', name), prelude + body + '\n', { mode: 0o755 })
  const result = spawnSync('bash', [join(repo, 'scripts/deploy.sh'), command], {
    env: {
      PATH: `${fx}/bin:/usr/bin:/bin`,
      HOME: root,
      FX: fx,
      POLL_SECONDS: '0',
      GITHUB_OUTPUT: join(fx, 'github-output'),
      LOGIN_ANSWER: JSON.stringify({ url: login }),
      PLAN_JSON: plan(),
      RUNNER_TEMP: root,
      GITHUB_TOKEN: 'fake-github-token',
      GITHUB_REPOSITORY: 'owner/setcraft',
      ENVIRONMENT: JSON.stringify({
        protection_rules: [{ type: 'required_reviewers', reviewers: [{ type: 'User' }] }],
      }),
      ...secrets,
      ...settings,
      ...env,
    },
    encoding: 'utf8',
    timeout: 30_000,
  })
  const log = (name: string) => (existsSync(join(fx, name)) ? readFileSync(join(fx, name), 'utf8') : '')
  return {
    status: result.status,
    output: result.stdout + result.stderr,
    steps: log('steps').split('\n').filter(Boolean),
    log,
  }
}

describe('plan', () => {
  it.each([
    ['0', 'false'],
    ['2', 'true'],
  ])('with exit code %s of Terraform, says changes=%s', (code, changes) => {
    const run = deploy('plan', { PLAN_STATUS: code })

    expect(run.status).toBe(0)
    expect(run.log('github-output')).toMatch(new RegExp(`^changes=${changes}\ndigest=[0-9a-f]{64}\n$`))
    expect(run.log('argv')).toContain('plan -input=false -detailed-exitcode')
  })

  it('fails when the plan fails, without saying anything about changes', () => {
    const run = deploy('plan', { PLAN_STATUS: '1' })

    expect(run.status).not.toBe(0)
    expect(run.log('github-output')).toBe('')
  })

  it('leaves unset the settings that arrive empty', () => {
    const env = deploy('plan').log('terraform.env')

    expect(env).toContain('TF_VAR_vercel_team=team_1\n')
    expect(env).toContain('TF_VAR_owner_spotify_id=fake-owner-id\n')
    expect(env).not.toContain('TF_VAR_neon_org_id')
    expect(env).not.toContain('TF_VAR_database_url_version')
  })

  it.each(['NEON_API_KEY', 'VERCEL_API_TOKEN', 'PG_CONN_STR', ...Object.keys(settings).slice(0, 5)])(
    'does not reach Terraform without %s',
    (name) => {
      const run = deploy('plan', { [name]: '' })

      expect(run.status).not.toBe(0)
      expect(run.output).toContain(name)
      expect(run.steps).toEqual([])
    },
  )

  it('deletes the saved plan, and prints none of its values', () => {
    const run = deploy('plan', { PLAN_STATUS: '2' })
    const file = run.log('plan-files').trim()

    expect(file).not.toBe('')
    expect(existsSync(file)).toBe(false)
    expect(run.output + run.log('github-output') + run.log('argv')).not.toContain('fake-plan-old')
  })

  it('fails when the plan cannot be read, without saying anything about changes', () => {
    for (const env of [{ FAIL: 'show' }, { PLAN_JSON: '' }, { PLAN_JSON: '{}' }]) {
      const run = deploy('plan', env)

      expect(run.status).not.toBe(0)
      expect(run.log('github-output')).toBe('')
    }
  })
})

// The digest that the plan job publishes for a plan.
const digestOf = (json: string) =>
  /digest=(\w+)/.exec(deploy('plan', { PLAN_JSON: json }).log('github-output'))![1]!

describe('apply', () => {
  const approved = digestOf(plan())
  const apply = (env: Record<string, string> = {}) => deploy('apply', { PLAN_DIGEST: approved, ...env })

  it('applies the plan it has just saved, and deletes it', () => {
    const run = apply()
    const file = run.log('plan-files').trim()

    expect(run.status).toBe(0)
    expect(run.steps).toEqual(['reviewers', 'init', 'plan', 'show', 'apply'])
    expect(run.log('argv')).toContain(`apply -input=false ${file}\n`)
    expect(run.log('argv')).not.toContain('-auto-approve')
    expect(existsSync(file)).toBe(false)
  })

  it('keeps the owner ID, the keys and the values of the plan out of the arguments and the log', () => {
    const run = apply()

    for (const secret of [...Object.values(secrets), 'fake-owner-id', 'fake-github-token', 'fake-plan-old']) {
      expect(run.log('argv')).not.toContain(secret)
      expect(run.output).not.toContain(secret)
    }
    for (const log of ['curl.env', 'terraform.env']) expect(run.log(log)).not.toContain('fake-github-token')
  })

  it('applies a plan where only the values differ', () => {
    expect(apply({ PLAN_JSON: plan(['update'], 'module.hosting.vercel_project.this', 'new') }).status).toBe(0)
  })

  it.each([
    ['the actions differ', { PLAN_JSON: plan(['delete', 'create']) }],
    ['the addresses differ', { PLAN_JSON: plan(['update'], 'module.database.neon_project.this') }],
    ['no plan was approved', { PLAN_DIGEST: '' }],
  ])('applies nothing when %s', (_, env: Record<string, string>) => {
    const run = apply(env)

    expect(run.status).not.toBe(0)
    expect(run.output).toContain('no es el aprobado')
    expect(run.steps).not.toContain('apply')
    expect(existsSync(run.log('plan-files').trim())).toBe(false)
  })

  it.each([
    ['has no rules, as one that GitHub has just created', { ENVIRONMENT: '{"protection_rules":[]}' }],
    ['only has other rules', { ENVIRONMENT: '{"protection_rules":[{"type":"wait_timer"}]}' }],
    ['has nobody to review', { ENVIRONMENT: '{"protection_rules":[{"type":"required_reviewers","reviewers":[]}]}' }],
    ['cannot be read', { FAIL: 'reviewers' }],
  ])('applies nothing when «infra-approval» %s', (_, env: Record<string, string>) => {
    const run = apply(env)

    expect(run.status).not.toBe(0)
    expect(run.output).toContain('infra-approval')
    expect(run.steps).toEqual(['reviewers'])
  })

  it('asks for the environment of its own repository', () => {
    expect(apply().log('argv')).toContain('https://api.github.com/repos/owner/setcraft/environments/infra-approval\n')
  })

  it('fails when the apply fails', () => {
    expect(apply({ FAIL: 'apply' }).status).not.toBe(0)
  })
})

describe('release', () => {
  const order = ['init', 'neon', 'migrate', 'build', 'deploy', 'domains', 'site', 'health', 'login']

  it('migrates, builds, publishes and checks, in that order', () => {
    const run = deploy('release')

    expect(run.status).toBe(0)
    expect(run.steps).toEqual(order)
    expect(run.log('migrated')).toBe(dbUrl)
    expect(run.log('argv')).toContain('pnpm exec vercel deploy --prebuilt --prod --yes\n')
    expect(run.log('argv')).toContain('-X POST -H Origin: https://setcraft.vercel.app')
    expect(run.log('vercel.env')).toContain('VERCEL_ORG_ID=team_1\n')
    expect(run.log('vercel.env')).toContain('VERCEL_PROJECT_ID=prj_1\n')
  })

  it.each(order)('stops at a failure of %s', (step) => {
    const run = deploy('release', { FAIL: step })

    expect(run.status).not.toBe(0)
    // The site and health checks are retried.
    expect([...new Set(run.steps)]).toEqual(order.slice(0, order.indexOf(step) + 1))
  })

  it('gives pnpm and curl no key, and the Vercel CLI only its token', () => {
    const run = deploy('release')

    for (const log of ['pnpm.env', 'curl.env']) {
      for (const secret of [...Object.values(secrets), 'fake-owner-id'])
        expect(run.log(log)).not.toContain(secret)
    }
    expect(run.log('vercel.env')).toContain('VERCEL_TOKEN=fake-vercel-token\n')
    for (const secret of ['fake-neon-key', stateConn, 'fake-owner-id'])
      expect(run.log('vercel.env')).not.toContain(secret)
    for (const secret of [...Object.values(secrets), dbUrl]) {
      expect(run.log('argv')).not.toContain(secret)
      expect(run.output).not.toContain(secret)
    }
  })

  it('masks the connection strings in GitHub Actions, and prints them nowhere else', () => {
    const run = deploy('release', { GITHUB_ACTIONS: 'true' })
    const rest = run.output.replace(/^::add-mask::.*$/gm, '')

    for (const value of [dbUrl, 'fake-db-password', stateConn, 'fake-state-password'])
      expect(run.output).toContain(`::add-mask::${value}\n`)
    expect(rest).not.toMatch(/fake-(db|state)-password/)
  })

  it('says which output is missing from the state', () => {
    const run = deploy('release', { NO_OUTPUT: 'neon_project_id' })

    expect(run.status).not.toBe(0)
    expect(run.output).toContain('neon_project_id')
  })

  it('stops at an output that comes back empty, as from a state without outputs', () => {
    const run = deploy('release', { EMPTY_OUTPUT: 'neon_project_id' })

    expect(run.status).not.toBe(0)
    expect(run.output).toContain('no tiene «neon_project_id»')
    expect(run.steps).toEqual(['init'])
  })

  it.each([
    ['the database is down', { HEALTH: '{"api":"up","database":"down"}' }],
    ['the login is off', { LOGIN_ANSWER: '{"error":"login_unavailable"}' }],
    ['the login returns to another address', { LOGIN_ANSWER: JSON.stringify({ url: login.replace('setcraft.vercel.app', 'old.vercel.app') }) }],
    ['the project has another address', { REAL_DOMAIN: 'setcraft-abc.vercel.app' }],
  ])('fails when %s', (_, env: Record<string, string>) => {
    expect(deploy('release', env).status).not.toBe(0)
  })
})

describe.each(['plan', 'apply', 'release'])('%s of a run of GitHub Actions', (command) => {
  it('goes on when its commit is the tip of main', () => {
    const run = deploy(command, { GITHUB_SHA: 'abc123', TIP: 'abc123', PLAN_DIGEST: digestOf(plan()) })

    expect(run.status).toBe(0)
    expect(run.log('argv')).toContain('git ls-remote origin refs/heads/main\n')
  })

  it.each([
    ['main has moved on', 'def456'],
    ['the tip of main is unknown', ''],
  ])('touches nothing when %s', (_, tip) => {
    const run = deploy(command, { GITHUB_SHA: 'abc123', TIP: tip })

    expect(run.status).not.toBe(0)
    expect(run.output).toContain('punta de main')
    expect(run.steps).toEqual([])
  })
})

it('rejects an unknown command', () => {
  const run = deploy('destroy')

  expect(run.status).not.toBe(0)
  expect(run.steps).toEqual([])
})

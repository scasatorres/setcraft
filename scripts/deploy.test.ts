// scripts/deploy.sh, as deploy.yml runs it, on a copy in a temporary directory with
// fake terraform, curl and pnpm. Nothing real is reached.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

// Every test runs the script, which starts dozens of processes: on a busy machine
// that takes longer than the default 5 s. Same ceiling as the run of the script.
vi.setConfig({ testTimeout: 30_000 })

const dbUrl = 'postgres://app:fake-db-password@db.example.com/setcraft'
const poolerUrl = 'postgres://app:fake-db-password@db-pooler.example.com/setcraft'
// printf 'setcraft_app:fake-db-password' | openssl dgst -sha256
const appPassword = '74d03a0c3a757f12d8ccf1b8224fe2ce4b44143785bd3da3fab139081756d56e'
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

const plan = (actions = ['update'], type = 'vercel_project') =>
  JSON.stringify({
    format_version: '1.2',
    resource_changes: [
      { address: `module.x.${type}.this`, type, change: { actions, after: { value: 'fake-plan-value' } } },
    ],
  })

const prelude = `#!/usr/bin/env bash
step() { echo "$1" >> "$FX/steps"; if [[ "\${FAIL:-}" == "$1" ]]; then echo "fake error in $1" >&2; exit 1; fi; }
`
const fakes: Record<string, string> = {
  terraform: `echo "terraform $*" >> "$FX/argv"; env >> "$FX/terraform.env"
case "$2" in
  init) step init ;;
  plan) step plan
    for arg in "$@"; do [[ "$arg" != -out=* ]] || { echo plan > "\${arg#-out=}"; echo "\${arg#-out=}" >> "$FX/plan-files"; }; done ;;
  show) step show; [[ -f "$4" ]] && printf '%s' "$PLAN_JSON"; exit "\${SHOW_STATUS:-0}" ;;
  apply) [[ -f "\${@: -1}" ]] || exit 1; [[ -z "\${CANCEL:-}" ]] || kill -TERM "$PPID"; step apply ;;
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
  *db:app-role) step role
    printf '%s\\n' "$DATABASE_URL" "$DATABASE_POOLER_URL" "$APP_DATABASE_PASSWORD" > "$FX/role" ;;
  build) step build ;;
esac`,
  curl: `echo "curl $*" >> "$FX/argv"; env >> "$FX/curl.env"
[[ "$1" == -K ]] && cat > /dev/null
case "$*" in
  *connection_uri*pooled=true*) step neon-pooler
    if [[ -n "\${POOLER_ANSWER:-}" ]]; then printf %s "$POOLER_ANSWER"; else printf '{"uri":"${poolerUrl}"}'; fi ;;
  *connection_uri*)
    if [[ -f "$FX/migrated" ]]; then step neon-owner; else step neon; fi
    printf '{"uri":"%s"}' "\${DIRECT_URL:-${dbUrl}}" ;;
  */domains*) step domains; printf '{"domains":[{"name":"%s","verified":true,"redirect":null}]}' "\${REAL_DOMAIN:-setcraft.vercel.app}" ;;
  */api/health*) step health; if [[ -n "\${HEALTH:-}" ]]; then echo "$HEALTH"; else echo '{"api":"up","database":"up"}'; fi ;;
  */api/auth/login*) step login; printf '%s' "$LOGIN_ANSWER" ;;
  *) step site; echo '<div id="app"></div>' ;;
esac`,
}

function deploy(command: string, env: Record<string, string> = {}, extra: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'deploy-'))
  const fx = join(root, 'fx')
  const repo = join(root, 'repo')
  for (const dir of [join(fx, 'bin'), join(repo, 'scripts'), join(repo, 'infra')])
    mkdirSync(dir, { recursive: true })
  for (const file of ['deploy.sh', 'setup-wizard.sh'])
    copyFileSync(resolve(import.meta.dirname, file), join(repo, 'scripts', file))
  for (const [name, body] of Object.entries({ ...fakes, ...extra }))
    writeFileSync(join(fx, 'bin', name), prelude + body + '\n', { mode: 0o755 })
  const result = spawnSync('bash', [join(repo, 'scripts/deploy.sh'), command], {
    env: {
      PATH: `${fx}/bin:/usr/bin:/bin`,
      HOME: root,
      FX: fx,
      POLL_SECONDS: '0',
      LOGIN_ANSWER: JSON.stringify({ url: login }),
      PLAN_JSON: plan(),
      RUNNER_TEMP: root,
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

describe('apply', () => {
  const apply = (env: Record<string, string> = {}) => deploy('apply', env)

  it('applies the plan it has just saved and checked, without asking, and deletes it', () => {
    const run = apply()
    const file = run.log('plan-files').trim()

    expect(run.status).toBe(0)
    expect(run.steps).toEqual(['init', 'plan', 'show', 'apply'])
    expect(run.log('argv')).toContain(`show -json ${file}\n`)
    expect(run.log('argv')).toContain(`apply -input=false ${file}\n`)
    expect(existsSync(file)).toBe(false)
  })

  it('keeps the owner ID, the keys and the values of the plan out of the arguments and the log', () => {
    const run = apply()

    for (const secret of [...Object.values(secrets), 'fake-owner-id', 'fake-plan-value']) {
      expect(run.log('argv')).not.toContain(secret)
      expect(run.output).not.toContain(secret)
    }
  })

  it('leaves unset the settings that arrive empty', () => {
    const env = apply().log('terraform.env')

    expect(env).toContain('TF_VAR_vercel_team=team_1\n')
    expect(env).toContain('TF_VAR_owner_spotify_id=fake-owner-id\n')
    expect(env).not.toContain('TF_VAR_neon_org_id')
    expect(env).not.toContain('TF_VAR_database_url_version')
  })

  it.each(['NEON_API_KEY', 'VERCEL_API_TOKEN', 'PG_CONN_STR', ...Object.keys(settings).slice(0, 5)])(
    'does not reach Terraform without %s',
    (name) => {
      const run = apply({ [name]: '' })

      expect(run.status).not.toBe(0)
      expect(run.output).toContain(name)
      expect(run.steps).toEqual([])
    },
  )

  describe.each(['vercel_project', 'neon_project'])('a plan that deletes a %s', (type) => {
    it.each([[['delete']], [['delete', 'create']], [['create', 'delete']]])(
      'with actions %j applies nothing, and names it',
      (actions) => {
        for (const env of [{}, { ALLOW_DESTROY: '' }, { ALLOW_DESTROY: 'false' }] as Record<string, string>[]) {
          const run = apply({ PLAN_JSON: plan(actions, type), ...env })

          expect(run.status).not.toBe(0)
          expect(run.output).toContain(`borra o recrea module.x.${type}.this`)
          expect(run.output).not.toContain('fake-plan-value')
          expect(run.steps).not.toContain('apply')
          expect(existsSync(run.log('plan-files').trim())).toBe(false)
        }
      },
    )

    it('is applied when the run allows it', () => {
      const run = apply({ PLAN_JSON: plan(['delete', 'create'], type), ALLOW_DESTROY: 'true' })

      expect(run.status).toBe(0)
      expect(run.steps).toContain('apply')
    })
  })

  it.each([
    ['updates a project', plan(['update'])],
    ['creates a project', plan(['create'], 'neon_project')],
    ['replaces another resource', plan(['delete', 'create'], 'vercel_project_environment_variable')],
    ['changes nothing', '{"format_version":"1.2"}'],
  ])('applies a plan that %s', (_, json) => {
    const run = apply({ PLAN_JSON: json })

    expect(run.status).toBe(0)
    expect(run.steps).toContain('apply')
  })

  it.each([
    ['cannot be shown', { FAIL: 'show' }],
    ['comes back empty', { PLAN_JSON: '' }],
    ['is not a plan', { PLAN_JSON: '{}' }],
  ])('applies nothing when the plan %s', (_, env: Record<string, string>) => {
    const run = apply(env)

    expect(run.status).not.toBe(0)
    expect(run.steps).not.toContain('apply')
  })

  it.each(['init', 'plan', 'apply'])('fails when %s fails', (step) => {
    const run = apply({ FAIL: step })

    expect(run.status).not.toBe(0)
    expect(run.steps.at(-1)).toBe(step)
  })
})

describe('the check of the plan does not fail open', () => {
  const change = (address: string, type: string, actions: string[], rest: object = {}) => ({
    address,
    type,
    change: { actions },
    ...rest,
  })
  const json = (...changes: object[]) => JSON.stringify({ format_version: '1.2', resource_changes: changes })
  const refused = (run: ReturnType<typeof deploy>) => {
    expect(run.status).not.toBe(0)
    expect(run.steps).toContain('show')
    expect(run.steps).not.toContain('apply')
    expect(existsSync(run.log('plan-files').trim())).toBe(false)
  }

  it.each([
    ['is cut short', { PLAN_JSON: plan(['delete']).slice(0, 60) }],
    ['has something after the JSON', { PLAN_JSON: `${plan()} not json` }],
    ['is null', { PLAN_JSON: 'null' }],
    ['is shown in full by a command that then fails', { SHOW_STATUS: '1' }],
  ])('applies nothing when the plan %s', (_, env: Record<string, string>) => {
    refused(deploy('apply', env))
  })

  it.each([
    ['fails', 'exit 2'],
    ['is killed', 'kill -KILL $$'],
  ])('applies nothing when jq %s', (_, jq) => {
    refused(deploy('apply', {}, { jq }))
  })

  it('names every project, in nested modules, with indexes and deposed objects', () => {
    const run = deploy('apply', {
      PLAN_JSON: json(
        change('module.a.module.b.neon_project.this["eu"]', 'neon_project', ['delete']),
        change('vercel_project.this[0]', 'vercel_project', ['create', 'delete']),
        change('module.hosting.vercel_project.old', 'vercel_project', ['delete'], { deposed: '00000001' }),
        change('module.hosting.vercel_project.kept', 'vercel_project', ['no-op']),
      ),
    })

    refused(run)
    expect(run.output).toContain(
      'borra o recrea module.a.module.b.neon_project.this["eu"] vercel_project.this[0] module.hosting.vercel_project.old: no aplico',
    )
    expect(run.output).not.toContain('kept')
  })

  it.each(['TRUE', '1', 'yes', ' true'])('does not take «%s» as leave to delete', (value) => {
    refused(deploy('apply', { PLAN_JSON: plan(['delete']), ALLOW_DESTROY: value }))
  })

  it.each([
    ['the apply fails', { FAIL: 'apply' }],
    ['the run is cancelled during the apply', { CANCEL: '1' }],
  ])('deletes the saved plan when %s', (_, env: Record<string, string>) => {
    const run = deploy('apply', env)

    expect(run.status).not.toBe(0)
    expect(run.steps).toContain('apply')
    expect(run.log('plan-files').trim()).not.toBe('')
    expect(existsSync(run.log('plan-files').trim())).toBe(false)
  })
})

describe('release', () => {
  const order = ['init', 'neon', 'migrate', 'neon-owner', 'neon-pooler', 'role', 'build', 'deploy', 'domains', 'site', 'health', 'login']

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

  it('sets up the role with the direct and pooled URLs and the derived password', () => {
    const run = deploy('release')

    expect(run.log('role')).toBe(`${dbUrl}\n${poolerUrl}\n${appPassword}\n`)
    expect(run.log('argv')).toContain('pnpm --filter @setcraft/api db:app-role\n')
    expect(run.log('argv')).not.toContain(appPassword)
    expect(run.output).not.toContain(appPassword)
    // Only the step that needs it receives it.
    expect(run.log('pnpm.env').split(`APP_DATABASE_PASSWORD=${appPassword}`)).toHaveLength(2)
    expect(run.log('vercel.env')).not.toContain(appPassword)
    expect(run.log('curl.env')).not.toContain(appPassword)
  })

  it('says that Neon gave no connection string', () => {
    expect(deploy('release', { POOLER_ANSWER: '{}' }).output).toContain('Neon no ha devuelto la cadena de conexión.')
  })

  it.each([
    ['Neon gives no pooled URL', { POOLER_ANSWER: '{}' }],
    ['the URL of the owner has no password', { DIRECT_URL: 'postgres://app@db.example.com/setcraft' }],
  ])('publishes nothing when %s', (_, env: Record<string, string>) => {
    const run = deploy('release', env)

    expect(run.status).not.toBe(0)
    expect(run.output).toContain('rol de la aplicación')
    expect(run.steps).not.toContain('role')
    expect(run.steps).not.toContain('build')
    expect(run.steps).not.toContain('deploy')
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
    for (const secret of [...Object.values(secrets), dbUrl, poolerUrl]) {
      expect(run.log('argv')).not.toContain(secret)
      expect(run.output).not.toContain(secret)
    }
  })

  it('masks the connection strings in GitHub Actions, and prints them nowhere else', () => {
    const run = deploy('release', { GITHUB_ACTIONS: 'true' })
    const rest = run.output.replace(/^::add-mask::.*$/gm, '')

    for (const value of [dbUrl, poolerUrl, 'fake-db-password', appPassword, stateConn, 'fake-state-password'])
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

describe.each(['apply', 'release'])('%s of a run of GitHub Actions', (command) => {
  it('goes on when its commit is the tip of main', () => {
    const run = deploy(command, { GITHUB_SHA: 'abc123', TIP: 'abc123' })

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

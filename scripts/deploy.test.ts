// scripts/deploy.sh, as deploy.yml runs it, on a copy in a temporary directory with
// fake terraform, curl, pnpm and npx. Nothing real is reached.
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

const prelude = `#!/usr/bin/env bash
step() { echo "$1" >> "$FX/steps"; if [[ "\${FAIL:-}" == "$1" ]]; then echo "fake error in $1" >&2; exit 1; fi; }
`
const fakes: Record<string, string> = {
  terraform: `echo "terraform $*" >> "$FX/argv"; env >> "$FX/terraform.env"
case "$2" in
  init) step init ;;
  plan) step plan; exit "\${PLAN_STATUS:-0}" ;;
  apply) step apply ;;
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
  pnpm: `echo "pnpm $*" >> "$FX/argv"; env >> "$FX/pnpm.env"
case "$*" in
  *db:migrate) step migrate; printf %s "$DATABASE_URL" > "$FX/migrated" ;;
  build) step build ;;
esac`,
  npx: `echo "npx $*" >> "$FX/argv"; env >> "$FX/npx.env"; step deploy`,
  curl: `echo "curl $*" >> "$FX/argv"; env >> "$FX/curl.env"
[[ "$1" == -K ]] && cat > /dev/null
case "$*" in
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
    expect(run.log('github-output')).toBe(`changes=${changes}\n`)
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
})

describe('apply', () => {
  it('applies, with the owner ID and the keys out of the arguments and the log', () => {
    const run = deploy('apply')

    expect(run.status).toBe(0)
    expect(run.steps).toEqual(['init', 'apply'])
    expect(run.log('argv')).toContain('apply -input=false -auto-approve')
    for (const secret of [...Object.values(secrets), 'fake-owner-id']) {
      expect(run.log('argv')).not.toContain(secret)
      expect(run.output).not.toContain(secret)
    }
  })

  it('fails when the apply fails', () => {
    expect(deploy('apply', { FAIL: 'apply' }).status).not.toBe(0)
  })
})

describe('release', () => {
  const order = ['init', 'neon', 'migrate', 'build', 'deploy', 'domains', 'site', 'health', 'login']

  it('migrates, builds, publishes and checks, in that order', () => {
    const run = deploy('release')

    expect(run.status).toBe(0)
    expect(run.steps).toEqual(order)
    expect(run.log('migrated')).toBe(dbUrl)
    expect(run.log('argv')).toContain('npx --yes vercel@69.8.0 deploy --prebuilt --prod --yes\n')
    expect(run.log('argv')).toContain('-X POST -H Origin: https://setcraft.vercel.app')
    expect(run.log('npx.env')).toContain('VERCEL_ORG_ID=team_1\n')
    expect(run.log('npx.env')).toContain('VERCEL_PROJECT_ID=prj_1\n')
  })

  it.each(order)('stops at a failure of %s', (step) => {
    const run = deploy('release', { FAIL: step })

    expect(run.status).not.toBe(0)
    // The site and health checks are retried.
    expect([...new Set(run.steps)]).toEqual(order.slice(0, order.indexOf(step) + 1))
  })

  it('gives pnpm, npx and curl no key, and npx only the Vercel token', () => {
    const run = deploy('release')

    for (const log of ['pnpm.env', 'curl.env']) {
      for (const secret of [...Object.values(secrets), 'fake-owner-id'])
        expect(run.log(log)).not.toContain(secret)
    }
    expect(run.log('npx.env')).toContain('VERCEL_TOKEN=fake-vercel-token\n')
    for (const secret of ['fake-neon-key', stateConn, 'fake-owner-id'])
      expect(run.log('npx.env')).not.toContain(secret)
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

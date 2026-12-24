// The whole wizard, run on a copy of the script in a temporary directory, with a
// temporary HOME and fake terraform, curl, pnpm, git and open. Nothing real is reached.
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const script = resolve(import.meta.dirname, 'setup-wizard.sh')
const neonKey = 'fake-neon-key-1234'
const vercelToken = 'fake-vercel-token-5678'
const dbUrl = 'postgres://app:fake-db-password@db.example.com/setcraft'
const clientId = 'a'.repeat(32)
const ownerId = 'owner.user-1'

const state = JSON.stringify({
  resources: [
    {
      type: 'neon_project',
      instances: [{ attributes: { id: 'neon-1', database_name: 'setcraft', database_user: 'setcraft' } }],
    },
    {
      type: 'vercel_project',
      instances: [{ attributes: { id: 'prj_1', team_id: null }, identity: { team_id: 'team_1', project_id: 'prj_1' } }],
    },
  ],
})

// FAIL names one step, optionally "@n" for its nth call only.
const prelude = `#!/usr/bin/env bash
step() { echo "$1" >> "$FX/steps"; n=$(grep -cx "$1" "$FX/steps")
  if [[ "\${FAIL:-}" == "$1" || "\${FAIL:-}" == "$1@$n" ]]; then echo "fake error in $1" >&2; exit 1; fi; }
`
const fakes: Record<string, string> = {
  terraform: `echo "terraform $*" >> "$FX/argv"
case "$2" in
  init) step init ;;
  plan) step plan ;;
  apply) step apply; cp "$FX/state.json" "$HOME/.config/setcraft/terraform/terraform.tfstate" ;;
  output) step output; printf setcraft.vercel.app ;;
  *) step "$2" ;;
esac`,
  pnpm: `echo "pnpm $*" >> "$FX/argv"; env >> "$FX/pnpm.env"
case "$*" in
  install*) step install ;;
  *db:migrate) step migrate ;;
esac`,
  curl: `echo "curl $*" >> "$FX/argv"; env >> "$FX/curl.env"
[[ "$1" == -K ]] && cat > /dev/null
case "$*" in
  *connection_uri*) step neon; printf '{"uri":"%s"}' "$(cat "$FX/db-url")" ;;
  */domains*) step domains; echo '{"domains":[{"name":"setcraft.vercel.app","verified":true,"redirect":null}]}' ;;
  *-d*/v13/deployments*) step deploy; echo '{"id":"dpl_1"}' ;;
  */v13/deployments/*) echo status >> "$FX/steps"
    if [[ "\${FAIL:-}" == status ]]; then echo '{"readyState":"ERROR"}'; else echo '{"readyState":"READY"}'; fi ;;
  */api/health*) step health; echo '{"api":"up","database":"up"}' ;;
  *) step site; echo '<div id="app"></div>' ;;
esac`,
  // DIRTY and BEHIND stand for uncommitted changes and a HEAD other than main's.
  git: `echo "git $*" >> "$FX/argv"; env >> "$FX/git.env"
case "$1" in
  status) step git-status; [[ -z "\${DIRTY:-}" ]] || echo "?? $DIRTY" ;;
  fetch) step fetch ;;
  rev-parse) step rev-parse; if [[ "$2" == HEAD && -n "\${BEHIND:-}" ]]; then echo def456; else echo abc123; fi ;;
  *) echo "unexpected git $*" >&2; exit 1 ;;
esac`,
  // Never the real keychain. SAVED stands for keys kept by an earlier run.
  security: `echo "security $*" >> "$FX/argv"
case "$1" in
  find-*) [[ -n "\${SAVED:-}" ]] || exit 44; if [[ "$5" == neon-api-key ]]; then echo ${neonKey}; else echo ${vercelToken}; fi ;;
  delete-*) exit "\${DELETE_STATUS:-44}" ;;
  -i) cat >> "$FX/keychain" ;;
esac`,
  open: 'exit 0',
  'xdg-open': 'exit 0',
}

function sandbox() {
  const root = mkdtempSync(join(tmpdir(), 'wizard-flow-'))
  const fx = join(root, 'fx')
  const repo = join(root, 'repo')
  const home = join(root, 'home')
  for (const dir of [fx, join(fx, 'bin'), join(repo, 'scripts'), join(repo, 'infra'), home])
    mkdirSync(dir, { recursive: true })
  copyFileSync(script, join(repo, 'scripts/setup-wizard.sh'))
  writeFileSync(join(fx, 'state.json'), state)
  writeFileSync(join(fx, 'db-url'), dbUrl)
  for (const [name, body] of Object.entries(fakes))
    writeFileSync(join(fx, 'bin', name), prelude + body + '\n', { mode: 0o755 })
  return { root, fx, repo, home }
}

type Answers = Partial<
  Record<'plan' | 'migrate' | 'publish' | 'secondPlan' | 'project' | 'client' | 'owner', string>
>

function wizard(box = sandbox(), answers: Answers = {}, env: Record<string, string> = {}) {
  const a = { plan: 'y', migrate: 'y', publish: 'y', secondPlan: 'y', project: '', client: clientId, owner: ownerId, ...answers }
  const input = [
    '', ...(env.SAVED ? [] : [neonKey]), '', ...(env.SAVED ? [] : [vercelToken]), '', a.project, '', // stage 1
    '', // stage 2
    a.plan, // stage 3
    a.migrate, a.publish, '', // stage 4
    a.client, a.owner, a.secondPlan, // stage 5
    '', // stage 6
    '',
  ].join('\n')
  for (const log of ['steps', 'argv', 'pnpm.env', 'curl.env', 'git.env']) writeFileSync(join(box.fx, log), '')
  const result = spawnSync('bash', [join(box.repo, 'scripts/setup-wizard.sh')], {
    env: { PATH: `${box.fx}/bin:/usr/bin:/bin`, HOME: box.home, FX: box.fx, POLL_SECONDS: '0', ...env },
    input,
    encoding: 'utf8',
    timeout: 30_000,
  })
  const read = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : '')
  return {
    box,
    status: result.status,
    output: result.stdout + result.stderr,
    steps: read(join(box.fx, 'steps')).split('\n').filter(Boolean),
    log: (name: string) => read(join(box.fx, name)),
    file: (path: string) => read(join(box.root, path)),
  }
}

const filesUnder = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? filesUnder(path) : [path]
  })

const allSteps = [
  'init', 'plan', 'apply', 'install', 'git-status', 'fetch', 'rev-parse', 'rev-parse', 'neon', 'migrate', 'deploy', 'status',
  'output', 'domains', 'site', 'health', 'plan', 'apply', 'deploy', 'status', 'site', 'health',
]

describe('whole wizard', { timeout: 30_000 }, () => {
  it('keeps the API keys in the keychain, out of the arguments, once Terraform used them', () => {
    const run = wizard()

    expect(run.status).toBe(0)
    expect(run.log('keychain')).toBe(
      `add-generic-password -s setcraft -a neon-api-key -T "" -w "${neonKey}"\n` +
        `add-generic-password -s setcraft -a vercel-token -T "" -w "${vercelToken}"\n`,
    )
    expect(run.log('argv')).not.toContain(neonKey)
    expect(run.log('argv')).not.toContain(vercelToken)
  })

  it('does not ask for saved keys again', () => {
    const run = wizard(sandbox(), {}, { SAVED: '1' })

    expect(run.status).toBe(0)
    expect(run.output).not.toContain('Pega la clave de Neon')
    expect(run.output).not.toContain('Pega el token de Vercel')
  })

  it('prefers the environment to the keychain, and does not overwrite the saved keys with it', () => {
    const run = wizard(sandbox(), {}, { SAVED: '1', NEON_API_KEY: 'temporary-neon-key' })

    expect(run.output).toContain('Uso NEON_API_KEY del entorno.')
    expect(run.log('argv')).not.toContain('find-generic-password -s setcraft -a neon-api-key')
    expect(run.log('keychain')).toBe('')
  })

  it('says so when a saved key cannot be deleted', () => {
    const box = sandbox()
    for (const log of ['steps', 'argv']) writeFileSync(join(box.fx, log), '')
    const result = spawnSync('bash', [join(box.repo, 'scripts/setup-wizard.sh'), '--olvidar-claves'], {
      env: { PATH: `${box.fx}/bin:/usr/bin:/bin`, HOME: box.home, FX: box.fx, DELETE_STATUS: '51' },
      encoding: 'utf8',
      timeout: 30_000,
    })

    expect(result.status).toBe(1)
    expect(result.stdout + result.stderr).toContain('No he podido borrar')
    expect(result.stdout).not.toContain('Claves borradas')
  })

  it('saves no key when Terraform fails', () => {
    const run = wizard(sandbox(), {}, { FAIL: 'apply@1' })

    expect(run.status).not.toBe(0)
    expect(run.log('keychain')).toBe('')
    expect(run.output).toContain('--olvidar-claves')
  })

  it('deletes the saved keys on request, and does nothing else', () => {
    const box = sandbox()
    for (const log of ['steps', 'argv']) writeFileSync(join(box.fx, log), '')
    const result = spawnSync('bash', [join(box.repo, 'scripts/setup-wizard.sh'), '--olvidar-claves'], {
      env: { PATH: `${box.fx}/bin:/usr/bin:/bin`, HOME: box.home, FX: box.fx },
      encoding: 'utf8',
      timeout: 30_000,
    })

    expect(result.status).toBe(0)
    expect(readFileSync(join(box.fx, 'argv'), 'utf8')).toBe(
      'security delete-generic-password -s setcraft -a neon-api-key\n' +
        'security delete-generic-password -s setcraft -a vercel-token\n',
    )
  })

  it('walks the six stages in order and finishes', () => {
    const run = wizard()

    expect(run.output).toContain('Setup complete')
    expect(run.status).toBe(0)
    expect(run.output.match(/Stage \d\/6/g)).toEqual([1, 2, 3, 4, 5, 6].map((n) => `Stage ${n}/6`))
    expect(run.steps).toEqual(allSteps)
  })

  it('keeps secrets out of the screen, the disk, the arguments and other tools', () => {
    const run = wizard()
    const written = [...filesUnder(run.box.repo), ...filesUnder(run.box.home)]
      .map((path) => readFileSync(path, 'utf8'))
      .join('\n')

    for (const secret of [neonKey, vercelToken, 'fake-db-password']) {
      expect(run.output).not.toContain(secret)
      expect(run.log('argv')).not.toContain(secret)
      expect(written).not.toContain(secret)
    }
    for (const key of [neonKey, vercelToken]) {
      expect(run.log('pnpm.env')).not.toContain(key)
      expect(run.log('curl.env')).not.toContain(key)
      expect(run.log('git.env')).not.toContain(key)
    }
  })

  it('does not pass keys exported in the calling shell to pnpm or curl', () => {
    const run = wizard(undefined, {}, { NEON_API_KEY: 'exported-neon', VERCEL_API_TOKEN: 'exported-vercel' })

    expect(run.log('pnpm.env') + run.log('curl.env') + run.log('git.env')).not.toMatch(/exported-(neon|vercel)/)
  })

  it('keeps the state outside the repository', () => {
    const run = wizard()

    expect(run.log('argv')).toContain(`path=${run.box.home}/.config/setcraft/terraform/terraform.tfstate`)
    expect(filesUnder(run.box.repo).filter((f) => f.includes('tfstate'))).toEqual([])
  })

  it('can be run again, without duplicating what it saved', () => {
    const first = wizard()
    const second = wizard(first.box, { client: '', owner: '' })

    expect(second.status).toBe(0)
    expect(second.file('repo/.env')).toBe(
      `SPOTIFY_CLIENT_ID='${clientId}'\nOWNER_SPOTIFY_ID='${ownerId}'\n`,
    )
    expect(second.file('home/.config/setcraft/setup.env')).toBe(
      "TF_VAR_project_name='setcraft'\nTF_VAR_production_domain='setcraft.vercel.app'\n",
    )
  })

  it('keeps the organization and team given in the environment when left empty', () => {
    const run = wizard(undefined, {}, { TF_VAR_neon_org_id: 'org-fake', TF_VAR_vercel_team: 'team_fake' })
    const saved = run.file('home/.config/setcraft/setup.env')

    expect(saved).toContain("TF_VAR_neon_org_id='org-fake'")
    expect(saved).toContain("TF_VAR_vercel_team='team_fake'")
  })

  it('keeps a project name given in the environment when the question is left empty', () => {
    const run = wizard(undefined, {}, { TF_VAR_project_name: 'my-other-name' })

    expect(run.file('home/.config/setcraft/setup.env')).toContain("TF_VAR_project_name='my-other-name'")
  })
})

describe('login configuration', { timeout: 30_000 }, () => {
  it('gives Terraform the owner and the real address before the second plan', () => {
    const box = sandbox()
    const terraform = join(box.fx, 'bin/terraform')
    writeFileSync(
      terraform,
      readFileSync(terraform, 'utf8').replace(
        'plan) step plan ;;',
        'plan) step plan; echo "$TF_VAR_owner_spotify_id|$TF_VAR_production_domain" >> "$FX/tfvars" ;;',
      ),
    )

    const run = wizard(box)

    expect(run.log('tfvars')).toBe(`|\n${ownerId}|setcraft.vercel.app\n`)
  })

  it.each(['', 'https://open.spotify.com/user/someone', 'two words'])(
    'stops on "%s" as owner ID, before the second plan',
    (owner) => {
      const run = wizard(undefined, { owner })

      expect(run.status).not.toBe(0)
      expect(run.output).toContain('solo el ID')
      expect(run.steps.filter((step) => step === 'plan')).toHaveLength(1)
    },
  )
})

describe('nothing is applied without confirmation', { timeout: 30_000 }, () => {
  it('does not apply a declined plan and stops', () => {
    const run = wizard(undefined, { plan: 'n' })

    expect(run.status).not.toBe(0)
    expect(run.steps).toEqual(['init', 'plan'])
  })

  const expectIncomplete = (run: ReturnType<typeof wizard>) => {
    expect(run.status).toBe(0)
    expect(run.output).toContain('Puesta en marcha incompleta')
    expect(run.output).not.toContain('Setup complete')
  }

  it('does not migrate or deploy when the migrations are declined, and says it is incomplete', () => {
    const run = wizard(undefined, { migrate: 'n' })

    expectIncomplete(run)
    for (const step of ['neon', 'migrate', 'deploy']) expect(run.steps).not.toContain(step)
  })

  it('does not deploy when publishing is declined, and says it is incomplete', () => {
    const run = wizard(undefined, { publish: 'n' })

    expectIncomplete(run)
    expect(run.steps).not.toContain('deploy')
  })

  it('does not apply a declined second plan, and says it is incomplete', () => {
    const run = wizard(undefined, { secondPlan: 'n' })

    expectIncomplete(run)
    expect(run.steps.filter((step) => step === 'apply')).toHaveLength(1)
    expect(run.output).toContain('SPOTIFY_CLIENT_ID en Vercel')
  })
})

describe('only the published code goes to production', { timeout: 30_000 }, () => {
  it.each([
    ['there are uncommitted changes', { DIRTY: 'apps/api/drizzle/0001_new.sql' }, 'cambios sin confirmar'],
    ['HEAD is not the last commit of main', { BEHIND: '1' }, 'no está en el último commit de main'],
  ])('neither migrates nor deploys when %s', (_, env: Record<string, string>, message) => {
    const run = wizard(undefined, {}, env)

    expect(run.status).not.toBe(0)
    expect(run.output).toContain(message)
    expect(run.output).not.toContain('Setup complete')
    for (const step of ['neon', 'migrate', 'deploy']) expect(run.steps).not.toContain(step)
  })

  it('compares with main of the deployed repository and deploys the checked commit', () => {
    const run = wizard()

    expect(run.log('argv')).toContain('fetch --quiet https://github.com/scasatorres/setcraft.git main')
    expect(run.log('argv')).toContain('"sha": "abc123"')
  })
})

describe('a failing command', () => {
  const failures = [
    'init', 'plan', 'apply', 'install', 'git-status', 'fetch', 'rev-parse', 'neon', 'migrate',
    'deploy', 'status', 'output', 'domains', 'site', 'health', 'plan@2', 'apply@2', 'deploy@2',
  ]

  // The warning mark is how the wizard says what went wrong, beyond the tool's own error.
  it.each(failures)('%s: stops with its message, and a second run finishes', (fail) => {
    const first = wizard(undefined, {}, { FAIL: fail })

    expect.soft(first.status, 'exit code').not.toBe(0)
    expect.soft(first.output, 'success reported').not.toContain('Setup complete')
    expect.soft(first.output, 'message from the wizard').toMatch(/⚠ (?!Terraform no gestiona)/)

    const second = wizard(first.box)

    expect(second.status).toBe(0)
    expect(second.output).toContain('Setup complete')
  }, 30_000)
})

describe('stage 4', () => {
  const health = (body: string) => {
    const box = sandbox()
    const curl = join(box.fx, 'bin/curl')
    writeFileSync(curl, readFileSync(curl, 'utf8').replace('{"api":"up","database":"up"}', body))
    return wizard(box)
  }

  it.each([
    ['database down', '{"api":"up","database":"down"}'],
    ['API down', '{"api":"down","database":"up"}'],
    ['no database field', '{"api":"up"}'],
    ['not JSON', 'Internal Server Error'],
    ['empty', ''],
  ])('does not report success with %s', (_, body) => {
    const run = health(body)

    expect(run.status).not.toBe(0)
    expect(run.output).not.toContain('Setup complete')
    expect(run.output).not.toContain('da API y base de datos operativas.')
  }, 30_000)
})

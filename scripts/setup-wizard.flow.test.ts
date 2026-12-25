// The whole wizard, run on a copy of the script in a temporary directory, with a
// temporary HOME and fake terraform, gh, curl, security and open. Nothing real is
// reached: not the keychain, not GitHub.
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
import { describe, expect, it, vi } from 'vitest'

// These tests start many processes: on a busy machine they take longer than 5 s.
vi.setConfig({ testTimeout: 30_000 })

const script = resolve(import.meta.dirname, 'setup-wizard.sh')
const neonKey = 'fake-neon-key-1234'
const vercelToken = 'fake-vercel-token-5678'
const stateConn = 'postgresql://state:fake-state-password@ep-state.example.com/neondb?sslmode=require'
// As the console of Neon shows it.
const copiedConn = `${stateConn}&channel_binding=require`
const clientId = 'a'.repeat(32)
const ownerId = 'owner.user-1'

const state = JSON.stringify({
  resources: [
    { type: 'neon_project', instances: [{ attributes: { id: 'neon-1' } }] },
    { type: 'vercel_project', instances: [{ attributes: { id: 'prj_1', team_id: 'team_1' } }] },
  ],
})

// FAIL names one step, optionally "@n" for its nth call only.
const prelude = `#!/usr/bin/env bash
step() { echo "$1" >> "$FX/steps"; n=$(grep -cx "$1" "$FX/steps")
  if [[ "\${FAIL:-}" == "$1" || "\${FAIL:-}" == "$1@$n" ]]; then echo "fake error in $1" >&2; exit 1; fi; }
`
const fakes: Record<string, string> = {
  // The remote state is a file, which only "state push" writes.
  terraform: `echo "terraform $*" >> "$FX/argv"
echo "$PG_CONN_STR|$TF_VAR_owner_spotify_id|$TF_VAR_vercel_team|$TF_VAR_production_domain" >> "$FX/tf.env"
case "$2 $3" in
  init*) step init ;;
  "state pull") step pull; cat "$FX/remote" 2>/dev/null || true ;;
  "state push") step push; cp "$4" "$FX/remote" ;;
  plan*) step plan ;;
  *) step "unexpected-$2" ;;
esac`,
  // Secrets arrive through stdin and end up in one file each.
  gh: `echo "gh $*" >> "$FX/argv"; env >> "$FX/gh.env"
case "$1 $2" in
  "auth status") step auth ;;
  "api -X")
    case "$4" in
      */environments/production) step env-production; cat > "$FX/env.production" ;;
      */deployment-branch-policies) step branch; echo main >> "$FX/branches" ;;
    esac ;;
  "api repos/"*) step branches; cat "$FX/branches" 2>/dev/null || true ;;
  "secret set") step secret; cat > "$FX/secret.$3" ;;
  # "variables" holds a "NAME value" line per variable of the environment.
  "variable list") step variables; [[ ! -e "$FX/no-environment" ]] || { echo "HTTP 404: Not Found" >&2; exit 1; }
    cat "$FX/variables" 2>/dev/null || true ;;
  "variable set") step variable ;;
  "variable delete") exit 1 ;;
  "run list") step list; echo $((1 + $(cat "$FX/dispatched" 2>/dev/null | wc -l))) ;;
  "workflow run") step dispatch; echo >> "$FX/dispatched" ;;
  "run watch") step watch ;;
  *) echo "unexpected gh $*" >&2; exit 1 ;;
esac`,
  curl: `echo "curl $*" >> "$FX/argv"; exit 1`,
  // Never the real keychain. SAVED stands for keys kept by an earlier run.
  security: `echo "security $*" >> "$FX/argv"
case "$1" in
  find-*) [[ -n "\${SAVED:-}" ]] || exit 44
    case "$5" in neon-api-key) echo ${neonKey} ;; vercel-token) echo ${vercelToken} ;; *) echo '${stateConn}' ;; esac ;;
  delete-*) exit "\${DELETE_STATUS:-44}" ;;
  -i) cat >> "$FX/keychain" ;;
esac`,
  open: 'exit 0',
  'xdg-open': 'exit 0',
}

// The computer of someone with the state of earlier runs, unless "fresh".
function sandbox({ fresh = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'wizard-flow-'))
  const fx = join(root, 'fx')
  const repo = join(root, 'repo')
  const home = join(root, 'home')
  const stateDir = join(home, '.config/setcraft/terraform')
  for (const dir of [fx, join(fx, 'bin'), join(repo, 'scripts'), join(repo, 'infra'), stateDir])
    mkdirSync(dir, { recursive: true })
  copyFileSync(script, join(repo, 'scripts/setup-wizard.sh'))
  if (!fresh) writeFileSync(join(stateDir, 'terraform.tfstate'), state)
  for (const [name, body] of Object.entries(fakes))
    writeFileSync(join(fx, 'bin', name), prelude + body + '\n', { mode: 0o755 })
  return { root, fx, repo, home }
}

type Answers = Partial<
  Record<'team' | 'project' | 'conn' | 'domain' | 'client' | 'owner' | 'github' | 'launch', string>
> & { push?: string }

function wizard(box = sandbox(), answers: Answers = {}, env: Record<string, string> = {}) {
  const a = { team: '', project: '', conn: copiedConn, domain: '', client: clientId, owner: ownerId, github: 'y', launch: 'y', ...answers }
  const saved = (value: string) => (env.SAVED ? [] : [value])
  // The copy of the state is only offered while the new one is empty.
  const copies =
    existsSync(join(box.home, '.config/setcraft/terraform/terraform.tfstate')) && !existsSync(join(box.fx, 'remote'))
  const input = [
    '', ...saved(neonKey), '', ...saved(vercelToken), a.team, a.project, '', // stage 1
    '', // stage 2
    ...saved(a.conn), ...(copies ? [a.push ?? 'y'] : []), // stage 3
    a.domain, a.client, a.owner, // stage 4
    a.github, // stage 5
    a.launch, '', // stage 6
    '', // stage 7
    '',
  ].join('\n')
  for (const log of ['steps', 'argv', 'tf.env', 'gh.env']) writeFileSync(join(box.fx, log), '')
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

const forget = (env: Record<string, string> = {}) => {
  const box = sandbox()
  for (const log of ['steps', 'argv']) writeFileSync(join(box.fx, log), '')
  const result = spawnSync('bash', [join(box.repo, 'scripts/setup-wizard.sh'), '--olvidar-claves'], {
    env: { PATH: `${box.fx}/bin:/usr/bin:/bin`, HOME: box.home, FX: box.fx, ...env },
    encoding: 'utf8',
    timeout: 30_000,
  })
  return { status: result.status, output: result.stdout + result.stderr, argv: readFileSync(join(box.fx, 'argv'), 'utf8') }
}

describe('whole wizard', { timeout: 30_000 }, () => {
  it('walks the seven stages: moves the state, fills GitHub and launches the workflow', () => {
    const run = wizard()

    expect(run.output).toContain('Setup complete')
    expect(run.status).toBe(0)
    expect(run.output.match(/Stage \d\/7/g)).toEqual([1, 2, 3, 4, 5, 6, 7].map((n) => `Stage ${n}/7`))
    expect(run.steps.filter((step) => !['secret', 'variable'].includes(step))).toEqual([
      'auth', 'variables', 'init', 'pull', 'push', 'plan',
      'env-production', 'branches', 'branch',
      'list', 'dispatch', 'list', 'watch',
    ])
    expect(run.log('argv')).toContain('terraform -chdir=infra init -reconfigure -input=false\n')
    expect(run.log('argv')).toContain('gh workflow run deploy.yml --repo scasatorres/setcraft --ref main')
    expect(run.log('argv')).toContain('gh run watch 2 --repo scasatorres/setcraft --exit-status')
  })

  it('uploads the secrets to the production environment through stdin only', () => {
    const run = wizard()

    expect(run.log('secret.NEON_API_KEY')).toBe(neonKey)
    expect(run.log('secret.VERCEL_API_TOKEN')).toBe(vercelToken)
    expect(run.log('secret.TF_STATE_CONN_STR')).toBe(stateConn)
    expect(run.log('secret.OWNER_SPOTIFY_ID')).toBe(ownerId)
    for (const line of run.log('argv').split('\n').filter((l) => l.startsWith('gh secret')))
      expect(line).toContain('--env production --repo scasatorres/setcraft')
  })

  it('sets the settings as variables of that environment', () => {
    const argv = wizard().log('argv')
    const set = (name: string, value: string) =>
      `gh variable set ${name} --env production --repo scasatorres/setcraft --body ${value}\n`

    expect(argv).toContain(set('SPOTIFY_CLIENT_ID', clientId))
    expect(argv).toContain(set('PROJECT_NAME', 'setcraft'))
    expect(argv).toContain(set('VERCEL_TEAM', 'team_1'))
    expect(argv).toContain(set('PRODUCTION_DOMAIN', 'setcraft.vercel.app'))
    expect(argv).toContain('gh variable delete NEON_ORG_ID --env production')
  })

  it('creates only the production environment, limited to main, with no approval', () => {
    const run = wizard()

    expect(JSON.parse(run.log('env.production'))).toEqual({
      deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
    })
    expect(run.log('argv')).toContain('-f name=main -f type=branch')
    expect(run.log('argv')).not.toContain('infra-approval')
    expect(run.output).not.toMatch(/aprob|aprué|Review deployments/i)
  })

  it('says which scope the Vercel token needs', () => {
    expect(wizard().output).toMatch(/Scope.*equipo.*todos sus proyectos.*team_unauthorized/)
  })

  it('keeps secrets out of the screen, the disk, the arguments and gh', () => {
    const run = wizard()
    const written = [...filesUnder(run.box.repo), ...filesUnder(run.box.home)]
      .map((path) => readFileSync(path, 'utf8'))
      .join('\n')

    for (const secret of [neonKey, vercelToken, 'fake-state-password']) {
      expect(run.output).not.toContain(secret)
      expect(run.log('argv')).not.toContain(secret)
      expect(written).not.toContain(secret)
      expect(run.log('gh.env')).not.toContain(secret)
    }
  })

  it('does not pass keys exported in the calling shell to gh', () => {
    const run = wizard(undefined, {}, {
      SAVED: '1', NEON_API_KEY: 'exported-neon', VERCEL_API_TOKEN: 'exported-vercel', PG_CONN_STR: 'postgresql://exported',
    })

    expect(run.status).toBe(0)
    expect(run.log('gh.env')).not.toContain('exported')
  })

  it('gives Terraform the state database, the owner, the team and the address', () => {
    const run = wizard()

    expect(run.log('tf.env').trim().split('\n').at(-1)).toBe(
      `${stateConn}|${ownerId}|team_1|setcraft.vercel.app`,
    )
  })

  it('keeps the keys in the keychain, the connection without channel_binding', () => {
    const run = wizard()
    const add = (account: string, value: string) =>
      `add-generic-password -s setcraft -a ${account} -T "" -w "${value}"\n`

    expect(run.log('keychain')).toBe(
      add('tf-state-conn-str', stateConn) + add('neon-api-key', neonKey) + add('vercel-token', vercelToken),
    )
  })

  it('does not ask for saved keys again, nor save them twice', () => {
    const run = wizard(undefined, {}, { SAVED: '1' })

    expect(run.status).toBe(0)
    expect(run.output).not.toContain('Pega')
    expect(run.log('keychain')).toBe('')
  })

  it('can be run again', () => {
    const first = wizard()
    const second = wizard(first.box, { client: '', owner: '' })

    expect(second.status).toBe(0)
    expect(second.steps).not.toContain('branch')
    expect(second.file('repo/.env')).toBe(`SPOTIFY_CLIENT_ID='${clientId}'\nOWNER_SPOTIFY_ID='${ownerId}'\n`)
    expect(second.file('home/.config/setcraft/setup.env')).toBe(
      "TF_VAR_project_name='setcraft'\nTF_VAR_vercel_team='team_1'\nTF_VAR_production_domain='setcraft.vercel.app'\n",
    )
  })

  it('deletes the three saved keys on request, and does nothing else', () => {
    const run = forget()

    expect(run.status).toBe(0)
    expect(run.argv).toBe(
      ['neon-api-key', 'vercel-token', 'tf-state-conn-str']
        .map((account) => `security delete-generic-password -s setcraft -a ${account}\n`)
        .join(''),
    )
  })

  it('says so when a saved key cannot be deleted', () => {
    const run = forget({ DELETE_STATUS: '51' })

    expect(run.status).toBe(1)
    expect(run.output).toContain('No he podido borrar')
    expect(run.output).not.toContain('Claves borradas')
  })
})

describe('the Terraform state', { timeout: 30_000 }, () => {
  it('pushes the local state when the new one comes up empty, after asking', () => {
    const run = wizard()

    expect(run.status).toBe(0)
    expect(run.steps.slice(2, 6)).toEqual(['init', 'pull', 'push', 'plan'])
    expect(run.log('remote')).toBe(state)
    expect(run.file('home/.config/setcraft/terraform/terraform.tfstate')).toBe(state)
  })

  it('stops before planning or touching GitHub if that copy is declined', () => {
    const run = wizard(undefined, { push: 'n' })

    expect(run.status).not.toBe(0)
    expect(run.steps).toEqual(['auth', 'variables', 'init', 'pull'])
  })

  it('leaves a remote state with resources alone', () => {
    const box = sandbox()
    writeFileSync(join(box.fx, 'remote'), state)
    const run = wizard(box)

    expect(run.status).toBe(0)
    expect(run.steps).not.toContain('push')
  })

  it('has nothing to move on a new computer, where the team must be typed', () => {
    const run = wizard(sandbox({ fresh: true }), { team: 'my-team' })

    expect(run.status).toBe(0)
    expect(run.steps).not.toContain('pull')
    expect(run.log('argv')).toContain('variable set VERCEL_TEAM --env production --repo scasatorres/setcraft --body my-team')
  })

  it('does not go on without a Vercel team', () => {
    const run = wizard(sandbox({ fresh: true }))

    expect(run.status).not.toBe(0)
    expect(run.output).toContain('equipo de Vercel, o no es válido')
    expect(run.steps).toEqual(['auth', 'variables'])
  })

  it.each([
    ['of the pooler', 'postgresql://u:p@ep-x-pooler.example.com/neondb', 'pooler'],
    ['that is not a URL', 'psql something', 'postgresql://'],
  ])('rejects a connection string %s', (_, conn, message) => {
    const run = wizard(undefined, { conn })

    expect(run.status).not.toBe(0)
    expect(run.output).toContain(message)
    expect(run.steps).toEqual(['auth', 'variables'])
  })
})

describe('nothing changes without confirmation', { timeout: 30_000 }, () => {
  const expectIncomplete = (run: ReturnType<typeof wizard>) => {
    expect(run.status).toBe(0)
    expect(run.output).toContain('Puesta en marcha incompleta')
    expect(run.output).not.toContain('Setup complete')
  }

  it('writes nothing in GitHub when declined', () => {
    const run = wizard(undefined, { github: 'n' })

    expectIncomplete(run)
    for (const step of ['env-production', 'secret', 'variable', 'dispatch']) expect(run.steps).not.toContain(step)
  })

  it('does not launch the workflow when declined', () => {
    const run = wizard(undefined, { launch: 'n' })

    expectIncomplete(run)
    expect(run.steps).not.toContain('dispatch')
  })
})

describe('a failing command', () => {
  const failures = [
    'auth', 'variables', 'init', 'pull', 'push', 'plan', 'env-production', 'branches', 'branch',
    'secret', 'secret@4', 'variable', 'list', 'dispatch', 'watch',
  ]

  it.each(failures)('%s: stops with its message, and a second run finishes', (fail) => {
    const first = wizard(undefined, {}, { FAIL: fail })

    expect.soft(first.status, 'exit code').not.toBe(0)
    expect.soft(first.output, 'success reported').not.toContain('Setup complete')
    expect.soft(first.output, 'message from the wizard').toMatch(/⚠ (?!Terraform no gestiona)/)

    const second = wizard(first.box)

    expect(second.status).toBe(0)
    expect(second.output).toContain('Setup complete')
  }, 30_000)

  it('saves no API key when the plan fails', () => {
    const run = wizard(undefined, {}, { FAIL: 'plan' })

    expect(run.log('keychain')).not.toContain(neonKey)
    expect(run.output).toContain('--olvidar-claves')
  })
})

// README: to rotate, raise the variable in the "production" environment and keep it.
describe('a setting that only GitHub has', { timeout: 30_000 }, () => {
  it.each(['DATABASE_URL_VERSION', 'APP_SECRET_VERSION'])('%s is not deleted by running the wizard again', (name) => {
    const run = wizard()

    expect(run.status).toBe(0)
    expect(run.log('argv')).not.toContain(`gh variable delete ${name} `)
  })
})

describe('the variables already in GitHub', { timeout: 30_000 }, () => {
  const set = (name: string, value: string) =>
    `gh variable set ${name} --env production --repo scasatorres/setcraft --body ${value}\n`
  const published = {
    SPOTIFY_CLIENT_ID: 'b'.repeat(32),
    PROJECT_NAME: 'edited-name',
    VERCEL_TEAM: 'edited-team',
    PRODUCTION_DOMAIN: 'edited.vercel.app',
    NEON_ORG_ID: 'org-edited',
    DATABASE_URL_VERSION: '3',
    APP_SECRET_VERSION: '4',
  }
  const publish = (box: ReturnType<typeof sandbox>) =>
    writeFileSync(
      join(box.fx, 'variables'),
      Object.entries(published).map(([name, value]) => `${name} ${value}\n`).join(''),
    )

  it.each([
    ['a computer without saved settings', ''],
    [
      'a computer with older saved settings',
      "TF_VAR_project_name='old-name'\nTF_VAR_vercel_team='old-team'\nTF_VAR_production_domain='old.vercel.app'\n" +
        "TF_VAR_neon_org_id='org-old'\nTF_VAR_database_url_version='2'\n",
    ],
  ])('are the starting point on %s', (_, saved) => {
    const box = sandbox()
    publish(box)
    writeFileSync(join(box.home, '.config/setcraft/setup.env'), saved)
    writeFileSync(join(box.repo, '.env'), `SPOTIFY_CLIENT_ID='${clientId}'\n`)

    const run = wizard(box, { client: '' })

    expect(run.status).toBe(0)
    for (const [name, value] of Object.entries(published)) expect(run.log('argv')).toContain(set(name, value))
    expect(run.log('argv')).not.toContain('gh variable delete')
  })

  it('give way to a typed answer, and "-" deletes the organization', () => {
    const box = sandbox()
    publish(box)
    // Stage 1 asks for the organization between the two keys.
    for (const log of ['steps', 'argv']) writeFileSync(join(box.fx, log), '')
    const input = ['', neonKey, '-', vercelToken, 'typed-team', '', '', '', stateConn, 'y', '', '', ownerId, 'y', 'y', '', '', ''].join('\n')
    const result = spawnSync('bash', [join(box.repo, 'scripts/setup-wizard.sh')], {
      env: { PATH: `${box.fx}/bin:/usr/bin:/bin`, HOME: box.home, FX: box.fx, POLL_SECONDS: '0' },
      input,
      encoding: 'utf8',
      timeout: 30_000,
    })
    const argv = readFileSync(join(box.fx, 'argv'), 'utf8')

    expect(result.status).toBe(0)
    expect(argv).toContain(set('VERCEL_TEAM', 'typed-team'))
    expect(argv).toContain('gh variable delete NEON_ORG_ID --env production')
  })

  it('are not needed before the environment exists', () => {
    const box = sandbox()
    writeFileSync(join(box.fx, 'no-environment'), '')

    expect(wizard(box).status).toBe(0)
  })
})

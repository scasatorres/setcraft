// What the workflows may do with secrets, read from their files. Running them is
// only possible in GitHub.
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

interface Job {
  needs?: string | string[]
  if?: string
  uses?: string
  environment?: string
  secrets?: unknown
  outputs?: Record<string, string>
  permissions?: Record<string, string>
  steps?: { uses?: string; env?: Record<string, string> }[]
}
interface Workflow {
  on: Record<string, unknown>
  concurrency?: unknown
  permissions: unknown
  jobs: Record<string, Job>
}

const root = resolve(import.meta.dirname, '..')
const folder = join(root, '.github/workflows')
const files = readdirSync(folder)
const text = (file: string) => readFileSync(join(folder, file), 'utf8')
const workflow = (file: string) => parse(text(file)) as Workflow

describe.each(files)('%s', (file) => {
  it('pins every action by its full commit, with the version', () => {
    const uses = text(file)
      .split('\n')
      .filter((line) => /^\s*(- )?uses:/.test(line) && !line.includes('uses: ./'))

    for (const line of uses) expect(line).toMatch(/@[0-9a-f]{40} # v\d+\.\d+\.\d+$/)
  })

  it('only reads the repository, and has no trigger that hands secrets to a fork', () => {
    expect(workflow(file).permissions).toEqual({ contents: 'read' })
    expect(Object.keys(workflow(file).on)).not.toContain('pull_request_target')
    expect(text(file)).not.toContain('secrets: inherit')
  })

  it('gives secrets only to jobs of the production environment', () => {
    for (const job of Object.values(workflow(file).jobs)) {
      if (JSON.stringify(job).includes('secrets.')) expect(job.environment).toBe('production')
    }
  })
})

it('runs the checks of pull requests without secrets', () => {
  expect(Object.keys(workflow('ci.yml').on)).toEqual(['pull_request', 'workflow_call'])
  expect(text('ci.yml')).not.toContain('secrets.')
})

describe('deploy', () => {
  const { on, jobs, concurrency } = workflow('deploy.yml')

  it('runs on main only, one at a time', () => {
    expect(on).toEqual({ push: { branches: ['main'] }, workflow_dispatch: null })
    expect(jobs.checks.if).toBe("github.ref == 'refs/heads/main'")
    expect(concurrency).toMatchObject({ 'cancel-in-progress': false })
  })

  // The group is also a JavaScript expression.
  const group = (ref: string) => {
    const expression = (concurrency as { group: string }).group.replace(/^\$\{\{(.*)\}\}$/, '$1')
    return new Function('github', `return ${expression}`)({ ref, run_id: 7 }) as unknown
  }

  it('keeps runs of other branches out of the queue of main', () => {
    expect(group('refs/heads/main')).toBe('deploy')
    expect(group('refs/heads/other')).toBe(7)
  })

  it('touches production only after the checks, and applies only after the review', () => {
    expect(jobs.checks.uses).toBe('./.github/workflows/ci.yml')
    expect(jobs.plan.needs).toBe('checks')
    expect(jobs.approve.environment).toBe('infra-approval')
    expect(jobs.approve.if).toBe("needs.plan.outputs.changes == 'true'")
    expect(jobs.apply.needs).toEqual(['plan', 'approve'])
    expect(jobs.apply.if).toBeUndefined()
    expect(jobs.release.needs).toEqual(['plan', 'apply'])
  })

  it('hands apply the digest of the approved plan, and leave to read the environment', () => {
    expect(jobs.plan.outputs?.digest).toBe('${{ steps.plan.outputs.digest }}')
    expect(jobs.apply.steps?.at(-1)?.env).toMatchObject({
      PLAN_DIGEST: '${{ needs.plan.outputs.digest }}',
      GITHUB_TOKEN: '${{ github.token }}',
    })
    expect(jobs.apply.permissions).toEqual({ contents: 'read', actions: 'read' })
  })

  // The condition is also a JavaScript expression.
  const releases = (plan: string, apply: string, changes: string, cancelled = false) =>
    new Function('needs', 'cancelled', `return ${jobs.release.if}`)(
      { plan: { result: plan, outputs: { changes } }, apply: { result: apply } },
      () => cancelled,
    ) as boolean

  it('publishes without changes, or once they are applied', () => {
    expect(releases('success', 'skipped', 'false')).toBe(true)
    expect(releases('success', 'success', 'true')).toBe(true)
  })

  it.each([
    ['the changes are rejected', 'success', 'skipped', 'true'],
    ['the apply fails', 'success', 'failure', 'true'],
    ['the plan fails', 'failure', 'skipped', ''],
    ['the checks fail', 'skipped', 'skipped', ''],
  ])('publishes nothing when %s', (_, plan, apply, changes) => {
    expect(releases(plan, apply, changes)).toBe(false)
  })

  it('publishes nothing when cancelled', () => {
    expect(releases('success', 'success', 'true', true)).toBe(false)
  })
})

it('keeps Vercel from deploying on its own', () => {
  const config = JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8'))

  expect(config.git.deploymentEnabled).toBe(false)
})

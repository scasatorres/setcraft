// What the workflows may do with secrets, read from their files. Running them is
// only possible in GitHub.
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import playwright from '../playwright.config'

interface Job {
  needs?: string | string[]
  if?: string
  uses?: string
  environment?: string
  'timeout-minutes'?: number
  strategy?: { matrix: { include: { projects: string }[] } }
  secrets?: unknown
  permissions?: Record<string, string>
  steps?: { uses?: string; run?: string; env?: Record<string, string> }[]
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

describe('checks', () => {
  const { jobs } = workflow('ci.yml')

  it('limits every job to 10 minutes', () => {
    for (const job of Object.values(jobs)) expect(job['timeout-minutes']).toBe(10)
  })

  it('runs every Playwright project in exactly one job of the matrix', () => {
    const run = jobs.e2e.strategy!.matrix.include.flatMap(({ projects }) =>
      [...projects.matchAll(/--project=(\S+)/g)].map(([, name]) => name),
    )

    expect(run.sort()).toEqual(playwright.projects!.map(({ name }) => name).sort())
    expect(jobs.e2e.steps!.at(-1)!.run).toContain('playwright test ${{ matrix.projects }}')
  })
})

describe('deploy', () => {
  const { on, jobs, concurrency } = workflow('deploy.yml')

  it('runs on main only, one at a time', () => {
    expect(on).toEqual({
      push: { branches: ['main'] },
      workflow_dispatch: { inputs: { allow_destroy: expect.objectContaining({ type: 'boolean', default: false }) } },
    })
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

  it('goes from the checks to the release without pauses', () => {
    expect(Object.keys(jobs)).toEqual(['checks', 'apply', 'release'])
    expect(jobs.checks.uses).toBe('./.github/workflows/ci.yml')
    expect(jobs.apply.needs).toBe('checks')
    expect(jobs.release.needs).toBe('apply')
    // Without a condition of their own, a failure before them skips them.
    expect(jobs.apply.if).toBeUndefined()
    expect(jobs.release.if).toBeUndefined()
    for (const job of [jobs.apply, jobs.release]) {
      expect(job.environment).toBe('production')
      expect(job.permissions).toBeUndefined()
    }
  })

  it('never uploads the plan', () => {
    expect(text('deploy.yml')).not.toContain('upload-artifact')
  })

  // The value is also a JavaScript expression. A push has no inputs.
  const allows = (event_name: string, inputs: { allow_destroy?: boolean }) => {
    const value = jobs.apply.steps!.at(-1)!.env!.ALLOW_DESTROY!
    const expression = value.replace(/^\$\{\{(.*)\}\}$/, '$1')
    return String(new Function('github', 'inputs', `return ${expression}`)({ event_name }, inputs))
  }

  it('allows deleting a project only by hand, asking for it', () => {
    expect(allows('workflow_dispatch', { allow_destroy: true })).toBe('true')
    expect(allows('workflow_dispatch', { allow_destroy: false })).toBe('false')
    expect(allows('push', {})).toBe('false')
    expect(allows('push', { allow_destroy: true })).toBe('false')
  })

  it('writes no input into a script', () => {
    for (const job of Object.values(jobs))
      for (const step of job.steps ?? []) expect(step.run ?? '').not.toContain('${{')
  })
})

it('keeps Vercel from deploying on its own', () => {
  const config = JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8'))

  expect(config.git.deploymentEnabled).toBe(false)
})

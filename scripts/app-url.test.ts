// The URL Terraform gives Vercel, evaluated with `terraform console` on a copy of the
// expression: no state, providers or Neon. scripts/deploy.test.ts checks that
// deploy.sh derives the same password from the same owner URL.
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// Only for tests run without Terraform installed: the CI has it.
const missing = !process.env.CI && spawnSync('terraform', ['version']).error !== undefined

describe.skipIf(missing)('the database URL of the app', () => {
  it('is that of the owner with the role setcraft_app and the derived password', () => {
    const dir = mkdtempSync(join(tmpdir(), 'app-url-'))
    copyFileSync(resolve(import.meta.dirname, '../infra/modules/database/app_url.tf'), join(dir, 'app_url.tf'))
    writeFileSync(
      join(dir, 'owner.tf'),
      'locals {\n  owner_url = "postgres://app:fake-db-password@db-pooler.example.com/setcraft?sslmode=require"\n}\n',
    )
    const result = spawnSync('terraform', [`-chdir=${dir}`, 'console'], { input: 'local.app_url\n', encoding: 'utf8' })

    expect(result.stderr).toBe('')
    expect(result.stdout.trim()).toBe(
      '"postgres://setcraft_app:74d03a0c3a757f12d8ccf1b8224fe2ce4b44143785bd3da3fab139081756d56e@db-pooler.example.com/setcraft?sslmode=require"',
    )
  }, 30_000)
})

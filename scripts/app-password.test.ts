// The release checks the login with the password deploy.sh derives, and Vercel gets the one
// Terraform derives: they must match for any owner password, or a broken URL is published.
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// Only for tests run without Terraform installed: the CI has it.
const missing = !process.env.CI && spawnSync('terraform', ['version']).error !== undefined

const passwords = ['npg_AbC123xyz', 'a%40b%3Ac%2F', "q$x`y'z!*", 'with:colon', '-n\\n%s']

/** The function alone: the script runs as soon as it is loaded. */
function fromScript(ownerUrl: string) {
  const script = `warn() { echo "$1"; }
eval "$(sed -n '/^app_password()/,/^}/p' "$1")"
app_password "$OWNER_URL"`
  return spawnSync('bash', ['-c', script, 'bash', resolve(import.meta.dirname, 'deploy.sh')], {
    env: { PATH: '/usr/bin:/bin', OWNER_URL: ownerUrl },
    encoding: 'utf8',
  })
}

function fromTerraform(ownerUrl: string) {
  const dir = mkdtempSync(join(tmpdir(), 'app-password-'))
  copyFileSync(resolve(import.meta.dirname, '../infra/modules/database/app_url.tf'), join(dir, 'app_url.tf'))
  // ${ and %{ are templates for Terraform, and JSON escapes are also valid in HCL.
  const literal = JSON.stringify(ownerUrl).replaceAll('${', '$${').replaceAll('%{', '%%{')
  writeFileSync(join(dir, 'owner.tf'), `locals {\n  owner_url = ${literal}\n}\n`)
  return spawnSync('terraform', [`-chdir=${dir}`, 'console'], { input: 'local.app_url\n', encoding: 'utf8' })
}

describe.skipIf(missing)('the password of setcraft_app', () => {
  it.each(passwords)('is the same in deploy.sh and Terraform, direct or pooled, for «%s»', (password) => {
    const script = fromScript(`postgresql://setcraft:${password}@db.example.com/setcraft?sslmode=require`)
    const terraform = fromTerraform(
      `postgresql://setcraft:${password}@db-pooler.example.com/setcraft?sslmode=require&channel_binding=require`,
    )
    const derived = script.stdout.trim()

    expect(script.status).toBe(0)
    expect(derived).toMatch(/^[0-9a-f]{64}$/)
    expect(terraform.stderr).toBe('')
    expect(terraform.stdout.trim()).toBe(
      `"postgresql://setcraft_app:${derived}@db-pooler.example.com/setcraft?sslmode=require&channel_binding=require"`,
    )
  }, 30_000)
})

// Runs a command with a database available: the one in DATABASE_URL (from the
// environment or .env) or, if there is none, the local Docker Compose one.
// With --local (tests) .env is ignored and only a database on this machine is accepted.
import { execSync, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'

const args = process.argv.slice(2)
const localOnly = args[0] === '--local'
if (localOnly) args.shift()

if (!localOnly && existsSync('.env')) process.loadEnvFile('.env')
// Empty values (as in .env.example) count as unset.
for (const name of ['DATABASE_URL', 'PORT']) {
  if (!process.env[name]) delete process.env[name]
}

function isLocal(connectionString) {
  const local = ['127.0.0.1', 'localhost', '[::1]']
  try {
    const url = new URL(connectionString)
    // pg gives the `host` query parameter priority over the host of the URL.
    return local.includes(url.hostname) && local.includes(url.searchParams.get('host') ?? url.hostname)
  } catch {
    // Not printed: the value may hold a password.
    return false
  }
}

if (localOnly && process.env.DATABASE_URL && !isLocal(process.env.DATABASE_URL)) {
  console.error('Tests only run against a local database. Unset DATABASE_URL.')
  process.exit(1)
}

if (!process.env.DATABASE_URL) {
  execSync('docker compose up -d --wait db', { stdio: 'inherit' })
  process.env.DATABASE_URL = 'postgres://setcraft@127.0.0.1:5432/setcraft'
}

const child = spawn(args[0], { shell: true, stdio: 'inherit' })
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
child.on('exit', (code) => process.exit(code ?? 1))

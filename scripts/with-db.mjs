// Runs a command with a database available: the one in DATABASE_URL (from the
// environment or .env) or, if there is none, the local Docker Compose one.
import { execSync, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'

if (existsSync('.env')) process.loadEnvFile('.env')
// Empty values (as in .env.example) count as unset.
for (const name of ['DATABASE_URL', 'PORT']) {
  if (!process.env[name]) delete process.env[name]
}

if (!process.env.DATABASE_URL) {
  execSync('docker compose up -d --wait db', { stdio: 'inherit' })
  process.env.DATABASE_URL = 'postgres://setcraft@127.0.0.1:5432/setcraft'
}

const child = spawn(process.argv[2], { shell: true, stdio: 'inherit' })
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
child.on('exit', (code) => process.exit(code ?? 1))

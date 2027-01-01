// Assembles .vercel/output (Vercel Build Output API): the built web as static
// files and the API, bundled with the workspace packages, as one function.
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import { build } from 'esbuild'
import { securityHeaders } from '../security-headers.mjs'

const output = '.vercel/output'
const functionDir = `${output}/functions/api.func`
// Optional modules that `pg` and `debug` try to load and work without.
const optional = ['pg-native', 'supports-color']

rmSync(output, { recursive: true, force: true })
mkdirSync(functionDir, { recursive: true })
cpSync('apps/web/dist', `${output}/static`, { recursive: true })

const { metafile } = await build({
  entryPoints: ['apps/api/src/vercel.ts'],
  outfile: `${functionDir}/index.cjs`,
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  external: optional,
  footer: { js: 'module.exports = module.exports.default;' },
  metafile: true,
})

// The function ships without node_modules, so everything else must be inlined.
const missing = Object.values(metafile.outputs)
  .flatMap((file) => file.imports)
  .filter((i) => i.external && !isBuiltin(i.path) && !optional.includes(i.path))
if (missing.length) {
  throw new Error(`Not bundled: ${missing.map((i) => i.path).join(', ')}`)
}

const json = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2))

json(`${functionDir}/.vc-config.json`, {
  runtime: 'nodejs24.x',
  handler: 'index.cjs',
  launcherType: 'Nodejs',
  shouldAddHelpers: false,
  // Making a set may wait 45 s for the catalog.
  maxDuration: 60,
})
json(`${output}/config.json`, {
  version: 3,
  routes: [
    { src: '/(?!api(?:/|$)).*', headers: securityHeaders, continue: true },
    { src: '/api(?:/.*)?', dest: '/api' },
    { handle: 'filesystem' },
    { src: '/.*', dest: '/index.html' },
  ],
  // Once a day, the most the free plan allows. Vercel sends CRON_SECRET with it.
  crons: [{ path: '/api/cron/daily', schedule: '0 4 * * *' }],
})

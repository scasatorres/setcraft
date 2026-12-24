// Serves the built Vercel function locally, so the browser tests exercise it.
import { createRequire } from 'node:module'

const app = createRequire(import.meta.url)('../.vercel/output/functions/api.func/index.cjs')
app.listen(Number(process.env.PORT ?? 3000), '127.0.0.1')

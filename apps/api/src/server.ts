import { createApp } from './app'
import { loadConfig } from './config'
import { createPool } from './db/pool'

const config = loadConfig(process.env)

createApp(createPool(config.DATABASE_URL), {
  auth: config.auth,
  cronSecret: config.cronSecret,
  reccoBeatsUrl: config.RECCOBEATS_URL,
}).listen(config.PORT, '127.0.0.1', (error) => {
  if (error) throw error
  console.log(`API on http://127.0.0.1:${config.PORT}`)
})

// Entry of the serverless function (see scripts/build-vercel.mjs).
import { createApp } from './app'
import { loadConfig } from './config'
import { createPool } from './db/pool'

export default createApp(createPool(loadConfig(process.env).DATABASE_URL))

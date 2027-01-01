// Entry of the serverless function (see scripts/build-vercel.mjs).
import type { Request } from 'express'
import { createApp } from './app'
import { loadConfig } from './config'
import { createPool } from './db/pool'

const config = loadConfig(process.env)

// Vercel overwrites X-Real-IP with the address of the caller. Anywhere else the
// header is whatever the caller sends, so it is ignored.
const clientIp = process.env.VERCEL
  ? (request: Request) => request.get('x-real-ip') ?? request.socket.remoteAddress
  : undefined

export default createApp(createPool(config.DATABASE_URL), {
  auth: config.auth,
  clientIp,
  cronSecret: config.cronSecret,
  reccoBeatsUrl: config.RECCOBEATS_URL,
})

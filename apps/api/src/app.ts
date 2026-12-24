import type { Health } from '@setcraft/shared'
import express from 'express'
import helmet from 'helmet'
import type { Pool } from 'pg'
import { errorHandler, notFound } from './errors'
import { identityRouter, type IdentityOptions } from './modules/identity'

const safeMethods = ['GET', 'HEAD', 'OPTIONS']

export function createApp(pool: Pool, options: IdentityOptions = {}) {
  const app = express()
  app.use(helmet())

  // Every write must come from the web of this app. Without PUBLIC_URL there is
  // nothing to write: the login is off.
  const origin = options.auth?.publicUrl
  app.use((request, response, next) => {
    if (!origin || safeMethods.includes(request.method) || request.headers.origin === origin) {
      return next()
    }
    response.status(403).json({ error: 'forbidden_origin' })
  })

  app.get('/api/health', async (_request, response) => {
    let database: Health['database'] = 'up'
    try {
      await pool.query('select 1')
    } catch (error) {
      database = 'down'
      console.error('Database check failed:', error instanceof Error ? error.message : 'unknown')
    }
    const body: Health = { api: 'up', database }
    response
      .status(database === 'up' ? 200 : 503)
      .set('Cache-Control', 'no-store')
      .json(body)
  })

  app.use('/api', identityRouter(pool, options))

  app.use(notFound)
  app.use(errorHandler)
  return app
}

import type { Health } from '@setcraft/shared'
import express from 'express'
import helmet from 'helmet'
import type { Pool } from 'pg'
import { errorHandler, notFound } from './errors'

export function createApp(pool: Pool) {
  const app = express()
  app.use(helmet())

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

  app.use(notFound)
  app.use(errorHandler)
  return app
}

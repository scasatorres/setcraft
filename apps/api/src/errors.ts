import type { ErrorRequestHandler, RequestHandler } from 'express'

export const notFound: RequestHandler = (_request, response) => {
  response.status(404).json({ error: 'not_found' })
}

/** Logs the cause and answers with a generic code, so internals never leak. */
export const errorHandler: ErrorRequestHandler = (error, _request, response, next) => {
  console.error('Request failed:', error instanceof Error ? error.message : 'unknown error')
  if (response.headersSent) return next(error)
  const status: unknown = error?.status
  if (typeof status === 'number' && status >= 400 && status < 500) {
    response.status(status).json({ error: 'bad_request' })
    return
  }
  response.status(500).json({ error: 'internal_error' })
}

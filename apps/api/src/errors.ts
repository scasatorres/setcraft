import type { ErrorRequestHandler, RequestHandler } from 'express'

export const notFound: RequestHandler = (_request, response) => {
  response.status(404).json({ error: 'not_found' })
}

/**
 * What can be logged about an error. A failed query repeats its values, which may
 * be identifiers or tokens: only its database code is kept.
 */
export function describeError(error: unknown) {
  if (!(error instanceof Error)) return 'unknown error'
  // A body that cannot be read is quoted in the message, and it may carry an invitation.
  if ('body' in error && 'type' in error) return `unreadable request body (${String(error.type)})`
  if (!('query' in error)) return error.message
  const code = (error.cause as { code?: unknown } | undefined)?.code
  return `database query failed (${typeof code === 'string' ? code : 'no code'})`
}

/** Logs the cause and answers with a generic code, so internals never leak. */
export const errorHandler: ErrorRequestHandler = (error, _request, response, next) => {
  console.error('Request failed:', describeError(error))
  if (response.headersSent) return next(error)
  const status: unknown = error?.status
  if (typeof status === 'number' && status >= 400 && status < 500) {
    response.status(status).json({ error: 'bad_request' })
    return
  }
  response.status(500).json({ error: 'internal_error' })
}

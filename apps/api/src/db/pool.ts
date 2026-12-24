import pg from 'pg'

export function createPool(connectionString: string) {
  const pool = new pg.Pool({ connectionString, connectionTimeoutMillis: 3000, query_timeout: 3000 })
  // Without a listener, losing an idle connection would crash the process.
  pool.on('error', (error) => console.error('Database connection lost:', error.message))
  return pool
}

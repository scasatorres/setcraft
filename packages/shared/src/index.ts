import { z } from 'zod'

/** Body of GET /api/health. Sent with 200, or 503 when the database is down. */
export const healthSchema = z.object({
  api: z.literal('up'),
  database: z.enum(['up', 'down']),
})

export type Health = z.infer<typeof healthSchema>

// For the browser, imported before the schemas: otherwise Zod tries `new Function` to
// speed them up, and the CSP of the web reports it.
import { z } from 'zod'

z.config({ jitless: true })

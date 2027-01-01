import { z } from 'zod'
import { RECCOBEATS_URL } from './modules/catalog'
import { SPOTIFY_ACCOUNTS_URL, SPOTIFY_API_URL, type AuthConfig } from './modules/identity'

const loopback = ['127.0.0.1', '[::1]', 'localhost']
const isLoopback = (url: string) => loopback.includes(new URL(url).hostname)

const webUrl = z.url({ protocol: /^https?$/ })
// HTTPS, or HTTP only on this machine.
const publicUrl = webUrl
  .refine((url) => !URL.canParse(url) || url.startsWith('https:') || isLoopback(url))
  .transform((url) => new URL(url).origin)
// An outside service can only be replaced by a fake one on this machine, for tests.
const serviceUrl = (real: string) =>
  webUrl
    .refine((url) => !URL.canParse(url) || url === real || isLoopback(url))
    .transform((url) => url.replace(/\/+$/, ''))

const envSchema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  // Unset means the real one. An empty value, as in .env.example, counts as unset.
  RECCOBEATS_URL: z.preprocess((value) => value || undefined, serviceUrl(RECCOBEATS_URL).optional()),
})

const authSchema = z.object({
  SPOTIFY_CLIENT_ID: z.string(),
  OWNER_SPOTIFY_ID: z.string(),
  APP_SECRET: z.string().min(32),
  PUBLIC_URL: publicUrl,
  SPOTIFY_ACCOUNTS_URL: serviceUrl(SPOTIFY_ACCOUNTS_URL).default(SPOTIFY_ACCOUNTS_URL),
  SPOTIFY_API_URL: serviceUrl(SPOTIFY_API_URL).default(SPOTIFY_API_URL),
})

/** The login stays off, without stopping the app, until its variables are all valid. */
function loadAuth(env: NodeJS.ProcessEnv): AuthConfig | undefined {
  // An empty value, as in .env.example, counts as unset.
  const set = Object.fromEntries(Object.entries(env).filter(([, value]) => value))
  const result = authSchema.safeParse(set)
  if (result.success) {
    return {
      clientId: result.data.SPOTIFY_CLIENT_ID,
      ownerSpotifyId: result.data.OWNER_SPOTIFY_ID,
      appSecret: result.data.APP_SECRET,
      publicUrl: result.data.PUBLIC_URL,
      accountsUrl: result.data.SPOTIFY_ACCOUNTS_URL,
      apiUrl: result.data.SPOTIFY_API_URL,
    }
  }
  const names = [...new Set(result.error.issues.map((issue) => issue.path.join('.')))]
  console.warn(`Login unavailable, missing or invalid variables: ${names.join(', ')}`)
  return undefined
}

/** Vercel asks for 16 characters at least. Without a valid one the daily task stays closed. */
function loadCronSecret({ CRON_SECRET: secret }: NodeJS.ProcessEnv) {
  if (!secret) return undefined
  if (secret.length >= 16) return secret
  console.warn('Daily task unavailable, missing or invalid variables: CRON_SECRET')
  return undefined
}

/** Validates the environment. The error names the variables, never their values. */
export function loadConfig(env: NodeJS.ProcessEnv) {
  const result = envSchema.safeParse(env)
  if (!result.success) {
    const names = [...new Set(result.error.issues.map((issue) => issue.path.join('.')))]
    throw new Error(`Invalid or missing environment variables: ${names.join(', ')}`)
  }
  return { ...result.data, auth: loadAuth(env), cronSecret: loadCronSecret(env) }
}

import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
} from 'node:crypto'

export const randomId = () => randomBytes(32).toString('base64url')

export const sha256 = (value: string) => createHash('sha256').update(value).digest('base64url')

/** One key per use, all derived from APP_SECRET. */
export function createVault(appSecret: string) {
  const derive = (use: string) =>
    Buffer.from(hkdfSync('sha256', appSecret, '', `setcraft:${use}`, 32))
  const keys = { cookie: derive('oauth-cookie'), token: derive('spotify-token'), ip: derive('ip'), session: derive('web-session'), invitation: derive('invitation') }

  return {
    /** AES-256-GCM. `context` binds the result to its owner: it must match to open it. */
    seal(use: 'cookie' | 'token', text: string, context = '') {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', keys[use], iv).setAAD(Buffer.from(context))
      const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
      return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url')
    },
    /** Returns null for anything not sealed with this key, or altered since. */
    open(use: 'cookie' | 'token', sealed: string, context = '') {
      const raw = Buffer.from(sealed, 'base64url')
      try {
        const decipher = createDecipheriv('aes-256-gcm', keys[use], raw.subarray(0, 12), {
          authTagLength: 16,
        })
          .setAAD(Buffer.from(context))
          .setAuthTag(raw.subarray(12, 28))
        return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')
      } catch {
        return null
      }
    },
    /** Keyed, so that changing APP_SECRET closes every session. */
    hashSession: (id: string) => createHmac('sha256', keys.session).update(id).digest('base64url'),
    hashInvitation: (code: string) =>
      createHmac('sha256', keys.invitation).update(code).digest('base64url'),
    hashIp: (ip: string) => createHmac('sha256', keys.ip).update(ip).digest('base64url'),
  }
}

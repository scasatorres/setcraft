import { linkCheckSchema, type LinkCheck } from '@setcraft/shared'

const key = 'setcraft.invitation'
// Used when the browser blocks storage: it lasts as long as the page.
let kept: string | null = null

/** The code of the link opened in this tab, until it is used or stops serving. */
export function pendingInvitation(): string | null {
  try {
    return sessionStorage.getItem(key) ?? kept
  } catch {
    return kept
  }
}

export function forgetInvitation() {
  kept = null
  try {
    sessionStorage.removeItem(key)
  } catch {
    // Nothing was stored
  }
}

/** Keeps the code of a link. Returns false if it cannot be one. */
export function keepInvitation(code: string) {
  forgetInvitation()
  const trimmed = code.trim()
  if (!/^[\w-]{1,100}$/.test(trimmed)) return false
  kept = trimmed
  try {
    sessionStorage.setItem(key, trimmed)
  } catch {
    // Kept in memory only
  }
  return true
}

/** Asks whether the link serves, without spending it, and forgets it if it does not. */
export async function checkInvitation(
  invitation: string,
): Promise<LinkCheck | { retryAfter: number } | 'no-disponible'> {
  try {
    const response = await fetch('/api/auth/invitation', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ invitation }),
      signal: AbortSignal.timeout(10_000),
    })
    if (response.status === 429) {
      return { retryAfter: Number(response.headers.get('retry-after')) || 600 }
    }
    if (!response.ok) return 'no-disponible'
    const link = linkCheckSchema.parse(await response.json())
    if (link.status !== 'valid') forgetInvitation()
    return link
  } catch {
    return 'no-disponible'
  }
}

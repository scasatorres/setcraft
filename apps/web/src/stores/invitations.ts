import {
  createdInvitationSchema,
  invitationListSchema,
  type CreatedInvitation,
  type InvitationList,
} from '@setcraft/shared'
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { useSessionStore } from './session'

export type ActionResult = 'done' | 'conflict' | 'expired' | 'failed'

/** Withdrawals sent and not yet seen done: label by invitation id. */
const ASKED = 'setcraft.withdrawals'

function readAsked(): Record<string, string> {
  try {
    return JSON.parse(sessionStorage.getItem(ASKED) ?? '{}')
  } catch {
    return {}
  }
}

export const useInvitationsStore = defineStore('invitations', () => {
  const status = ref<'loading' | 'ready' | 'error'>('loading')
  const list = ref<InvitationList['invitations']>([])
  const seats = ref<InvitationList['seats']>({ people: 0, pending: 0, max: 5 })
  /** The link just created: the server will not give it again. */
  const created = ref<CreatedInvitation | null>(null)
  /** Whose access has been withdrawn, to remind of their Spotify account. */
  const withdrawn = ref<{ id: string; label: string }[]>([])
  // Kept through a reload of the page: the answer to a withdrawal may be lost.
  const asked = readAsked()
  const session = useSessionStore()

  function saveAsked() {
    try {
      sessionStorage.setItem(ASKED, JSON.stringify(asked))
    } catch {
      // Storage blocked: remembered only while the app stays open.
    }
  }

  function settle(id: string, gone: boolean) {
    const label = asked[id]
    if (label === undefined) return
    if (gone) withdrawn.value.push({ id, label })
    delete asked[id]
    saveAsked()
  }

  /**
   * A withdrawal removes the invitation; who deletes their own data leaves it as
   * `left`. While it is `used`, they still have access.
   */
  function settleAll() {
    for (const id of Object.keys(asked)) {
      const found = list.value.find((invitation) => invitation.id === id)
      if (found?.status !== 'used') settle(id, !found)
    }
  }

  async function send(path: string, method = 'GET', body?: object) {
    const response = await fetch(`/api/invitations${path}`, {
      method,
      ...(body && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(10_000),
    })
    if (response.status === 401) session.expire()
    return response
  }

  /** Reads the list again, leaving the current one on screen meanwhile. */
  async function refresh(): Promise<'expired' | void> {
    try {
      const response = await send('')
      if (response.status === 401) return 'expired'
      if (!response.ok) throw new Error()
      const body = invitationListSchema.parse(await response.json())
      list.value = body.invitations
      seats.value = body.seats
      session.waiting = body.invitations.filter((invitation) => invitation.rejectedAt).length
      status.value = 'ready'
      settleAll()
    } catch {
      status.value = 'error'
    }
  }

  /** 'expired' means the access is over: the list will not come. */
  async function load() {
    status.value = 'loading'
    return refresh()
  }

  async function act(
    path: string,
    method: string,
    body?: object,
    onDone?: (response: Response) => Promise<void>,
  ): Promise<ActionResult> {
    try {
      const response = await send(path, method, body)
      if (response.status === 401) return 'expired'
      if (response.ok) await onDone?.(response)
      else if (response.status !== 409) return 'failed'
      if ((await refresh()) === 'expired') return 'expired'
      return response.ok ? 'done' : 'conflict'
    } catch {
      return 'failed'
    }
  }

  /** `conflict` means there are no seats left. */
  const create = (label: string) =>
    act('', 'POST', { label }, async (response) => {
      created.value = createdInvitationSchema.parse(await response.json())
    })

  /** Ends what an invitation gives: its link is no longer worth showing. */
  const end = (id: string, how: 'revoke' | 'withdraw', onDone?: () => void) =>
    act(`/${id}/${how}`, 'POST', undefined, async () => {
      if (created.value?.id === id) created.value = null
      onDone?.()
    })

  const revoke = (id: string) => end(id, 'revoke')

  async function withdraw(id: string, label: string) {
    asked[id] = label
    saveAsked()
    const earlier = new Set(withdrawn.value)
    const result = await end(id, 'withdraw', () => settle(id, true))
    // Done now or found already done when sent again, the earlier reminders give way to this one.
    // Another lost one that the same reading brought to light stays: it has not been said yet.
    if (withdrawn.value.some((person) => person.id === id && !earlier.has(person))) {
      withdrawn.value = withdrawn.value.filter((person) => !earlier.has(person))
    }
    return result
  }

  const dismissWithdrawn = () => (withdrawn.value = [])

  /** The account is now in Spotify, or so says the owner. */
  const registered = (id: string) => act(`/${id}/registered`, 'POST')

  const remove = (id: string) => act(`/${id}`, 'DELETE')

  /** The link is not kept once the screen is left. */
  const forgetLink = () => (created.value = null)

  return {
    status,
    list,
    seats,
    created,
    withdrawn,
    load,
    create,
    revoke,
    withdraw,
    registered,
    remove,
    forgetLink,
    dismissWithdrawn,
  }
})

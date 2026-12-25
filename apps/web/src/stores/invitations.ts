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

export const useInvitationsStore = defineStore('invitations', () => {
  const status = ref<'loading' | 'ready' | 'error'>('loading')
  const list = ref<InvitationList['invitations']>([])
  const seats = ref<InvitationList['seats']>({ people: 0, pending: 0, max: 5 })
  /** The link just created: the server will not give it again. */
  const created = ref<CreatedInvitation | null>(null)
  const session = useSessionStore()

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
      status.value = 'ready'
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
  const end = (id: string, how: 'revoke' | 'withdraw') =>
    act(`/${id}/${how}`, 'POST', undefined, async () => {
      if (created.value?.id === id) created.value = null
    })

  const revoke = (id: string) => end(id, 'revoke')
  const withdraw = (id: string) => end(id, 'withdraw')

  const remove = (id: string) => act(`/${id}`, 'DELETE')

  /** The link is not kept once the screen is left. */
  const forgetLink = () => (created.value = null)

  return { status, list, seats, created, load, create, revoke, withdraw, remove, forgetLink }
})

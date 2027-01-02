// @vitest-environment happy-dom
import type { SetEntry, TrackVote } from '@setcraft/shared'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import TrackDetail from '../src/components/TrackDetail.vue'
import TrackRow from '../src/components/TrackRow.vue'
import VoteList from '../src/components/VoteList.vue'
import { createAppI18n } from '../src/i18n'
import { createAppRouter } from '../src/router'
import { useToastsStore } from '../src/stores/toasts'

beforeEach(() => localStorage.setItem('setcraft.locale', 'es'))
afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

const entry = (vote: 1 | -1 | null): Extract<SetEntry, { type: 'track' }> => ({
  type: 'track',
  id: 'e1',
  position: 0,
  pinned: false,
  mustHave: false,
  title: 'Same title',
  artists: ['One'],
  artistIds: [],
  bpm: 126,
  camelot: '8A',
  energy: 0.5,
  url: 'https://open.spotify.com/track/x',
  vote,
  correction: null,
  transition: null,
})
const global = () => ({ plugins: [createPinia(), createAppI18n()] })

describe('the vote of a song', () => {
  const card = (vote: 1 | -1 | null) =>
    mount(TrackDetail, { props: { entry: entry(vote), phase: 'warm', position: 1, total: 1, previous: undefined, editing: false }, global: global() })

  it.each([
    [null, 'like', 1],
    [null, 'dislike', -1],
    [1, 'dislike', -1],
    [1, 'like', null],
    [-1, 'dislike', null],
  ] as const)('with %s, pressing %s asks for %s', async (vote, action, asked) => {
    const view = card(vote)

    await view.get(`[data-action="${action}"]`).trigger('click')

    expect(view.emitted('vote')).toEqual([[asked]])
  })

  it('marks the one cast, in the card and in the row', () => {
    const pressed = card(-1).findAll('[data-votes] button').map((b) => b.attributes('aria-pressed'))
    expect(pressed).toEqual(['false', 'true'])
    const row = (vote: 1 | -1 | null) =>
      mount(TrackRow, {
        props: { entry: entry(vote), position: 1, transition: null, moved: false, grabbed: false, editing: false, open: false },
        global: global(),
      })
    expect(row(1).get('[data-vote-mark]').text()).toBe('Te gusta')
    expect(row(-1).get('[data-vote-mark]').text()).toBe('No te gusta')
    expect(row(null).find('[data-vote-mark]').exists()).toBe(false)
  })
})

describe('the votes in the account', () => {
  /** Every title and artist repeats: only the IDs tell them apart. */
  const vote = (id: string, over: Partial<TrackVote> = {}): TrackVote => ({
    trackId: id.repeat(22),
    value: 1,
    title: 'Same title',
    artists: ['Same name'],
    restorable: true,
    ...over,
  })

  async function open(votes: TrackVote[], failing = false) {
    const sent: [string, string, string?][] = []
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET'
      if (method === 'GET') return Response.json({ votes })
      sent.push([url, method, init.body as string | undefined])
      return new Response(null, { status: failing ? 500 : 204 })
    })
    const pinia = createPinia()
    const view = mount(VoteList, {
      attachTo: document.body,
      global: { plugins: [pinia, createAppRouter(createMemoryHistory()), createAppI18n()] },
    })
    await flushPromises()
    return { view, sent, toasts: useToastsStore(pinia) }
  }

  it('shows three and the rest on request', async () => {
    const { view } = await open(['a', 'b', 'c', 'd', 'e'].map((id) => vote(id)))
    expect(view.findAll('li')).toHaveLength(3)
    expect(view.get('[data-more]').text()).toBe('Ver 2 más')

    await view.get('[data-more]').trigger('click')

    expect(view.findAll('li')).toHaveLength(5)
    expect(view.find('[data-more]').exists()).toBe(false)
  })

  it('removes only the one pressed, and brings it back', async () => {
    const { view, sent, toasts } = await open([vote('a'), vote('b', { value: -1 })])

    await view.findAll('[data-unvote]')[1]!.trigger('click')
    await flushPromises()

    expect(sent).toEqual([[`/api/votes/${'b'.repeat(22)}`, 'DELETE', undefined]])
    expect(view.findAll('li')).toHaveLength(1)
    expect(toasts.current).toMatchObject({ text: 'Voto quitado: Same title' })

    await toasts.current!.action!.run!()
    await flushPromises()

    expect(sent[1]).toEqual([`/api/votes/${'b'.repeat(22)}`, 'PUT', '{"value":-1}'])
  })

  it('does not offer to undo what could not be cast again', async () => {
    const { view, toasts } = await open([vote('a', { restorable: false })])

    await view.get('[data-unvote]').trigger('click')
    await flushPromises()

    expect(toasts.current!.action).toBeUndefined()
    expect(view.text()).toContain('Todavía no has votado nada.')
  })

  it('keeps the vote and says so when it could not be removed', async () => {
    const { view, toasts } = await open([vote('a')], true)

    await view.get('[data-unvote]').trigger('click')
    await flushPromises()

    expect(view.findAll('li')).toHaveLength(1)
    expect(toasts.current).toMatchObject({ kind: 'error', title: 'No se ha confirmado el cambio' })
  })
})

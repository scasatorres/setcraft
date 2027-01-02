// @vitest-environment happy-dom
import type { SetDetail, SetEntry } from '@setcraft/shared'
import { DOMWrapper, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, Teleport } from 'vue'
import SummaryTabs from '../src/components/SummaryTabs.vue'
import { createAppI18n } from '../src/i18n'

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

const entryId = (position: number) => `10000000-0000-4000-8000-${String(position).padStart(12, '0')}`
const artist = (letter: string) => letter.repeat(22)

type Track = Extract<SetEntry, { type: 'track' }>
/** Every title and artist name repeats: only the IDs tell them apart. */
const track = (position: number, over: Partial<Track> = {}): SetEntry => ({
  type: 'track',
  id: entryId(position),
  position,
  pinned: false,
  mustHave: false,
  title: 'Same title',
  artists: ['Same name'],
  artistIds: [artist('a')],
  bpm: 125,
  camelot: '8A',
  energy: 0.5,
  url: 'https://open.spotify.com/track/x',
  vote: null,
  correction: null,
  transition: null,
  ...over,
})
const phases: SetDetail['phases'] = [
  {
    key: 'warm',
    minutes: 12,
    bpmFrom: 121,
    bpmTo: 123,
    entries: [
      track(0, { pinned: true }),
      track(1, {
        bpm: 130,
        camelot: '10A',
        artistIds: [artist('b')],
        transition: { percent: 4, from: '8A', to: '10A', warnings: ['bpm', 'key'] },
      }),
      track(2, { bpm: 131, camelot: '10A', transition: { percent: 0.8, from: '10A', to: '10A', warnings: [] } }),
    ],
  },
  {
    key: 'rise',
    minutes: 16,
    bpmFrom: 123,
    bpmTo: 126,
    entries: [
      track(3, { bpm: null, camelot: null, transition: { percent: null, from: '10A', to: null, warnings: [] } }),
      { type: 'gap', id: entryId(4), position: 4, reason: 'used', bpmFrom: 124, bpmTo: 128 },
      track(5, { bpm: 128, camelot: '9A' }),
      track(6, { bpm: 126, camelot: '9A', transition: { percent: -1.6, from: '9A', to: '9A', warnings: [] } }),
    ],
  },
]

const references = [{ id: artist('b'), name: 'Same name' }]

function panel(locale = 'es', over: SetDetail['phases'] = phases) {
  localStorage.setItem('setcraft.locale', locale)
  return mount(SummaryTabs, {
    attachTo: document.body,
    props: { phases: over, references, minutes: 4, allowRepeated: false },
    global: { plugins: [createAppI18n(), createPinia()] },
  })
}

const tab = (view: VueWrapper, id: string) => view.get(`[data-tab="${id}"]`)
const page = (view: VueWrapper, id: string) => view.get(`[data-page="${id}"]`)
const flat = (text: string) => text.replace(/\s+/g, ' ').trim()

describe('the panel of a set', () => {
  it('has five tabs, each with its figure over the whole set', () => {
    const view = panel()

    expect(view.findAll('[role="tab"]').map((t) => flat(t.text()))).toEqual([
      '3Revisar',
      '1Tempo',
      '2/3Tonos',
      '2Artistas',
      '6Exportar',
    ])
    expect(tab(view, 'keys').attributes('aria-label')).toBe('Tonos: 2 de 3 transiciones entre tonalidades vecinas')
  })

  it('speaks English', () => {
    const view = panel('en')

    expect(flat(tab(view, 'review').text())).toBe('3Review')
    expect(tab(view, 'export').attributes('aria-label')).toBe('Export: 6 tracks')
  })

  it('goes along the tabs with the arrows, Home and End, and leaves those with a modifier', async () => {
    const view = panel()
    const press = async (key: string, over: object = {}) => {
      await view.get('[aria-selected="true"]').trigger('keydown', { key, ...over })
      return view.get('[aria-selected="true"]').attributes('data-tab')
    }
    ;(tab(view, 'review').element as HTMLElement).focus()

    expect(await press('ArrowLeft')).toBe('export')
    expect(document.activeElement).toBe(tab(view, 'export').element)
    expect(await press('ArrowRight')).toBe('review')
    expect(await press('End')).toBe('export')
    expect(await press('Home')).toBe('review')
    expect(await press('ArrowRight', { metaKey: true })).toBe('review')
    expect(view.findAll('[role="tab"][tabindex="0"]')).toHaveLength(1)
    await tab(view, 'artists').trigger('click')
    expect(page(view, 'artists').attributes('inert')).toBeUndefined()
    expect(page(view, 'review').attributes('inert')).toBeDefined()
  })

  it('lists what to review and says which one was pressed', async () => {
    const view = panel()
    const items = page(view, 'review').findAll('[data-review]')

    expect(items.map((item) => item.attributes('data-review'))).toEqual([entryId(1), entryId(3), entryId(4)])
    expect(flat(items[0]!.text())).toContain('Antes de «Same title»Calentamiento, 2 de 7. Salto forzado. Chocan las tonalidades')
    expect(flat(items[1]!.text())).toContain('Sin datos de BPM ni tonalidad')
    expect(flat(items[2]!.text())).toContain('Hueco de unos 4 minutos')
    await items[1]!.trigger('click')
    expect(view.emitted('open')).toEqual([[entryId(3), items[1]!.element]])
  })

  it('draws the jumps and names the biggest ones', () => {
    const view = panel()

    expect(view.findAll('[data-jump]')).toHaveLength(3)
    expect(view.findAll('[data-jump][data-forced]')).toHaveLength(1)
    const biggest = view.findAll('[data-biggest]').map((item) => flat(item.text()))
    expect(biggest[0]).toContain('+4,0 % antes de «Same title»De 125 a 130 BPM')
    expect(biggest[1]).toContain('-1,6 % antes de «Same title»De 128 a 126 BPM')
    expect(biggest).toHaveLength(3)
  })

  it('lights the keys in use on the wheel', () => {
    const view = panel()

    expect(view.findAll('path[data-used]')).toHaveLength(3)
    expect(flat(page(view, 'keys').text())).toContain('2 de 3')
    expect(flat(page(view, 'keys').text())).toContain('8A: 1, 9A: 2, 10A: 2')
  })

  it('counts each artist by ID, also with the same name, and marks those of reference', () => {
    const view = panel()

    expect(view.findAll('[data-artist]').map((row) => flat(row.text()))).toEqual([
      'Same name 5 canciones',
      'Same name de referencia1 canción',
    ])
  })

  it('says what will be exported', () => {
    const view = panel()

    expect(view.findAll('[data-fact]').map((fact) => fact.get('b').text())).toEqual(['6', '1', '1', '1', '1'])
  })

  it('follows the set it is given', async () => {
    const view = panel()
    await view.setProps({ phases: [{ ...phases[0]!, entries: [phases[0]!.entries[0]!] }] })
    await flushPromises()

    expect(view.findAll('[role="tab"]').map((t) => flat(t.text()))).toEqual([
      '0Revisar',
      '0Tempo',
      '0/0Tonos',
      '1Artistas',
      '1Exportar',
    ])
    expect(page(view, 'review').text()).toContain('Nada que revisar')
    expect(page(view, 'tempo').text()).toContain('No hay saltos que comparar.')
    expect(page(view, 'keys').text()).toContain('No hay transiciones con tonalidad que comparar.')
  })
})

/** That page is 150px tall, each of its lines 50px. happy-dom lays nothing out. */
function shortPage(id = 'review') {
  const isShort = (element: Element) => element.getAttribute('data-page') === id
  const lines = (element: Element) => element.querySelectorAll('li').length
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: Element) {
    return isShort(this) ? 150 : 0
  })
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
    return isShort(this) ? lines(this) * 50 : 0
  })
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const at = this.tagName === 'LI' ? [...this.parentElement!.children].indexOf(this) + 1 : 3
    return { bottom: at * 50 } as DOMRect
  })
}

const dialog = () => new DOMWrapper(document.querySelector('dialog')!)

describe('a review that does not fit', () => {
  /** Twelve songs without BPM, all with the same title and artist. */
  const long: SetDetail['phases'] = [{ ...phases[0]!, entries: Array.from({ length: 12 }, (_, i) => track(i, { bpm: null })) }]
  const inSight = (view: VueWrapper) =>
    page(view, 'review').findAll('li').filter((item) => (item.element as HTMLElement).style.display !== 'none').length

  it('shows what fits and says how many more there are', async () => {
    shortPage()
    const view = panel('es', long)

    await vi.waitFor(() => expect(view.find('[data-more]').exists()).toBe(true))
    expect(inSight(view)).toBe(2)
    expect(view.get('[data-more]').text()).toBe('Ver 10 más')
    expect(flat(tab(view, 'review').text())).toBe('12Revisar')
  })

  it('lists them all in a dialog, and coming from it the focus goes back to what opened it', async () => {
    shortPage()
    const view = panel('en', long)
    await vi.waitFor(() => expect(view.find('[data-more]').exists()).toBe(true))
    const more = view.get('[data-more]')
    expect(more.text()).toBe('See 10 more')

    await more.trigger('click')
    await flushPromises()
    expect(dialog().findAll('[data-spotify-logo]')).toHaveLength(1)
    const listed = dialog().findAll('[data-review]')
    expect(listed).toHaveLength(12)
    await listed[11]!.trigger('click')

    expect(view.emitted('open')).toEqual([[entryId(11), more.element]])
    expect(document.querySelector('dialog')).toBeNull()
  })

  it('shows them all again once they fit', async () => {
    shortPage()
    const view = panel('es', long)
    await vi.waitFor(() => expect(view.find('[data-more]').exists()).toBe(true))

    await view.setProps({ phases: [{ ...long[0]!, entries: long[0]!.entries.slice(0, 3) }] })

    await vi.waitFor(() => expect(view.find('[data-more]').exists()).toBe(false))
    expect(inSight(view)).toBe(3)
  })

  it('lists them all on a phone, also after being cut on a desktop', async () => {
    shortPage()
    const view = panel('es', long)
    await vi.waitFor(() => expect(view.find('[data-more]').exists()).toBe(true))

    await view.setProps({ swipeable: true })

    expect(view.find('[data-more]').exists()).toBe(false)
    expect(inSight(view)).toBe(12)
  })

  it('gives the focus to the tab if the control that had it goes on narrowing to a phone', async () => {
    shortPage()
    const view = panel('es', long)
    await vi.waitFor(() => expect(view.find('[data-more]').exists()).toBe(true))
    ;(view.get('[data-more]').element as HTMLElement).focus()

    await view.setProps({ swipeable: true })
    await flushPromises()

    expect(document.activeElement).toBe(tab(view, 'review').element)
  })

  it('does not lose the focus when the control that had it goes', async () => {
    shortPage()
    const view = panel('es', long)
    await vi.waitFor(() => expect(view.find('[data-more]').exists()).toBe(true))
    ;(view.get('[data-more]').element as HTMLElement).focus()

    await view.setProps({ phases: [{ ...long[0]!, entries: long[0]!.entries.slice(0, 3) }] })

    await vi.waitFor(() => expect(view.find('[data-more]').exists()).toBe(false))
    await vi.waitFor(() => expect(document.activeElement).toBe(tab(view, 'review').element))
  })

  it('keeps the dialog modal and in place when the panel is moved', async () => {
    shortPage()
    const Moved = defineComponent({
      props: { away: Boolean },
      setup: (props) => () =>
        h('div', [
          h('div', { id: 'slot' }),
          h(Teleport, { to: '#slot', disabled: !props.away, defer: true }, [
            h(SummaryTabs, { phases: long, references, minutes: 4, allowRepeated: false }),
          ]),
        ]),
    })
    localStorage.setItem('setcraft.locale', 'es')
    const view = mount(Moved, { attachTo: document.body, global: { plugins: [createAppI18n(), createPinia()] } })
    await vi.waitFor(() => expect(document.querySelector('[data-more]')).not.toBeNull())
    await new DOMWrapper(document.querySelector('[data-more]')!).trigger('click')
    await flushPromises()
    const open = document.querySelector('dialog')!

    await view.setProps({ away: true })
    await flushPromises()

    expect(document.querySelector('#slot [data-summary]')).not.toBeNull()
    expect(open.parentElement).toBe(document.body)
    expect(open.open).toBe(true)
  })

  it('gives the focus to the tab if what opened the dialog is gone on closing it', async () => {
    shortPage()
    const view = panel('es', long)
    await vi.waitFor(() => expect(view.find('[data-more]').exists()).toBe(true))
    await view.get('[data-more]').trigger('click')
    await flushPromises()

    await view.setProps({ phases: [{ ...long[0]!, entries: long[0]!.entries.slice(0, 2) }] })
    await vi.waitFor(() => expect(view.find('[data-more]').exists()).toBe(false))
    await dialog().get('button[aria-label="Cerrar"]').trigger('click')
    await flushPromises()

    expect(document.querySelector('dialog')).toBeNull()
    expect(document.activeElement).toBe(tab(view, 'review').element)
  })
})

describe('more artists than fit', () => {
  /** Twelve artists, all with the same name. */
  const many: SetDetail['phases'] = [
    {
      ...phases[0]!,
      entries: Array.from({ length: 12 }, (_, i) => track(i, { artistIds: [artist(String.fromCharCode(97 + i))] })),
    },
  ]
  const inSight = (view: VueWrapper) =>
    page(view, 'artists').findAll('[data-artist]').filter((row) => (row.element as HTMLElement).style.display !== 'none').length

  it('shows those that fit and all of them in a dialog, with the figure of all', async () => {
    shortPage('artists')
    const view = panel('es', many)
    await vi.waitFor(() => expect(page(view, 'artists').find('[data-more]').exists()).toBe(true))
    const more = page(view, 'artists').get('[data-more]')

    expect(inSight(view)).toBe(2)
    expect(more.text()).toBe('Ver 10 más')
    expect(flat(tab(view, 'artists').text())).toBe('12Artistas')
    expect(page(view, 'review').find('[data-more]').exists()).toBe(false)

    await more.trigger('click')
    await flushPromises()
    expect(dialog().text()).toContain('Quién suena')
    expect(dialog().findAll('[data-artist]')).toHaveLength(12)
    await dialog().get('button[aria-label="Cerrar"]').trigger('click')
    await flushPromises()
    expect(document.querySelector('dialog')).toBeNull()
  })

  it('says it in English and shows them all once they fit', async () => {
    shortPage('artists')
    const view = panel('en', many)
    await vi.waitFor(() => expect(view.find('[data-more]').exists()).toBe(true))
    expect(view.get('[data-more]').text()).toBe('See 10 more')

    await view.setProps({ phases: [{ ...many[0]!, entries: many[0]!.entries.slice(0, 3) }] })

    await vi.waitFor(() => expect(view.find('[data-more]').exists()).toBe(false))
    expect(inSight(view)).toBe(3)
  })

  it('lists them all on a phone, also after being cut on a desktop', async () => {
    shortPage('artists')
    const view = panel('es', many)
    await vi.waitFor(() => expect(view.find('[data-more]').exists()).toBe(true))

    await view.setProps({ swipeable: true })

    expect(view.find('[data-more]').exists()).toBe(false)
    expect(inSight(view)).toBe(12)
  })
})

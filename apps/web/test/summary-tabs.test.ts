// @vitest-environment happy-dom
import type { SetDetail, SetEntry } from '@setcraft/shared'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import SummaryTabs from '../src/components/SummaryTabs.vue'
import { createAppI18n } from '../src/i18n'

afterEach(() => {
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
  title: 'Same title',
  artists: ['Same name'],
  artistIds: [artist('a')],
  bpm: 125,
  camelot: '8A',
  energy: 0.5,
  url: 'https://open.spotify.com/track/x',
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
    global: { plugins: [createAppI18n()] },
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

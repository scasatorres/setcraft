// @vitest-environment happy-dom
import type { SetDetail, SetEntry } from '@setcraft/shared'
import { mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import SessionGraph from '../src/components/SessionGraph.vue'
import { createAppI18n } from '../src/i18n'
import { useToastsStore } from '../src/stores/toasts'

beforeEach(() => localStorage.setItem('setcraft.locale', 'es'))

const track = (id: string, over: object = {}): SetEntry => ({
  type: 'track',
  id,
  pinned: false,
  mustHave: false,
  position: Number(id.slice(1)),
  title: 'Same title',
  artists: ['One', 'Two'],
  artistIds: [],
  vote: null,
  bpm: 124,
  camelot: '8A',
  energy: 0.5,
  url: 'https://open.spotify.com/track/t',
  correction: null,
  transition: null,
  ...over,
})
const phases: SetDetail['phases'] = [
  {
    key: 'warm',
    minutes: 12,
    bpmFrom: 120,
    bpmTo: 128,
    entries: [track('t0'), track('t1', { bpm: 131, transition: { percent: 6, from: '8A', to: '10A', warnings: ['bpm'] } })],
  },
  {
    key: 'rise',
    minutes: 12,
    bpmFrom: 120,
    bpmTo: 128,
    entries: [
      track('t2', { bpm: null, energy: null }),
      { type: 'gap', id: 'g3', position: 3, reason: 'used', bpmFrom: 124, bpmTo: 128 },
    ],
  },
]

function graph(props: { lit?: number; held?: boolean; openId?: string | null } = {}) {
  const pinia = createPinia()
  const view = mount(SessionGraph, {
    props: { phases, bpm: 126, lit: 0, held: false, openId: null, ...props },
    global: { plugins: [pinia, createAppI18n()] },
    attachTo: document.body,
  })
  return { view, pinia, slider: view.find('[role="slider"]') }
}
const value = (slider: ReturnType<typeof graph>['slider']) => [slider.attributes('aria-valuenow'), slider.attributes('aria-valuetext')]

describe('the graph of the set', () => {
  it('is gone along with the arrows, Home and End, saying each song', async () => {
    const { slider } = graph()
    expect(slider.attributes()).toMatchObject({ tabindex: '0', 'aria-valuemin': '1', 'aria-valuemax': '4' })
    expect(value(slider)).toEqual(['1', 'Canción 1 de 4, Calentamiento. Same title, One, Two. 124 BPM, 8A.'])

    await slider.trigger('keydown', { key: 'ArrowRight' })
    expect(value(slider)).toEqual(['2', 'Salto forzado. Canción 2 de 4, Calentamiento. Same title, One, Two. 131 BPM, 8A.'])
    await slider.trigger('keydown', { key: 'End' })
    expect(value(slider)).toEqual(['4', 'Canción 4 de 4, Subida. Hueco.'])
    await slider.trigger('keydown', { key: 'ArrowRight' })
    expect(value(slider)[0]).toBe('4')
    await slider.trigger('keydown', { key: 'ArrowLeft' })
    expect(value(slider)).toEqual(['3', 'Canción 3 de 4, Subida. Same title, One, Two. Sin BPM, 8A, Sin energía.'])
    await slider.trigger('keydown', { key: 'Home' })
    expect(value(slider)[0]).toBe('1')
  })

  it('opens with Enter or Space the one it is on, told apart from others of the same title', async () => {
    const { view, slider } = graph()

    await slider.trigger('keydown', { key: 'ArrowRight' })
    await slider.trigger('keydown', { key: 'Enter' })
    await slider.trigger('keydown', { key: 'End' })
    await slider.trigger('keydown', { key: ' ' })

    expect(view.emitted('open')).toEqual([['t1'], ['g3']])
  })

  it('starts at the open song, and Escape closes it once no notification is up', async () => {
    const { view, pinia, slider } = graph({ openId: 't1' })
    expect(value(slider)[0]).toBe('2')

    useToastsStore(pinia).notify({ kind: 'done', text: 'x' })
    await slider.trigger('keydown', { key: 'Escape' })
    expect(view.emitted('close')).toBeUndefined()
    useToastsStore(pinia).dismiss(useToastsStore(pinia).current!.id)
    await slider.trigger('keydown', { key: 'Escape' })
    expect(view.emitted('close')).toHaveLength(1)
  })

  it('cancels the click that follows a tap, which would land on what the opening moved', () => {
    const { slider } = graph()
    const end = new Event('touchend', { bubbles: true, cancelable: true })

    slider.element.dispatchEvent(end)

    expect(end.defaultPrevented).toBe(true)
  })

  it('keeps the focus after a tap, without a click to give it', async () => {
    const { view, slider } = graph()

    await slider.trigger('pointerdown', { pointerType: 'touch', button: 0, clientX: 0, clientY: 0 })
    await slider.trigger('pointerup', { pointerType: 'touch', button: 0, clientX: 0, clientY: 0 })

    expect(view.emitted('open')).toEqual([['t0']])
    expect(document.activeElement).toBe(slider.element)
  })

  it.each(['altKey', 'ctrlKey', 'metaKey', 'shiftKey'])('leaves the arrows with %s to the browser', async (modifier) => {
    const { slider } = graph()

    await slider.trigger('keydown', { key: 'ArrowRight', [modifier]: true })

    expect(value(slider)[0]).toBe('1')
  })

  it('shows the value of what is looked at, and not after leaving', async () => {
    const { view, slider } = graph()

    await slider.trigger('keydown', { key: 'ArrowRight' })
    expect(view.find('[data-graph-tip]').text()).toContain('131 BPM')
    expect(view.find('[data-graph-tip]').text()).toContain('8A · Same title')
    await slider.trigger('blur')

    expect(view.find('[data-graph-tip]').exists()).toBe(false)
  })

  it('goes on from where it was after leaving, and after opening a gap', async () => {
    const { view, slider } = graph({ openId: 't0' })

    await slider.trigger('keydown', { key: 'ArrowRight' })
    await slider.trigger('blur')
    expect(value(slider)[0]).toBe('2')

    await slider.trigger('keydown', { key: 'End' })
    await slider.trigger('keydown', { key: 'Enter' })
    await slider.trigger('blur')
    expect(view.emitted('open')).toEqual([['g3']])
    expect(value(slider)[0]).toBe('4')
    await slider.trigger('keydown', { key: 'ArrowLeft' })
    expect(value(slider)[0]).toBe('3')
  })

  it('draws the cursor where the focused slider is, and on the open song without focus', async () => {
    const { view, slider } = graph({ openId: 't0' })
    const cursor = () => view.find('[data-graph-cursor]').attributes('style')
    const open = cursor()

    await slider.trigger('keydown', { key: 'ArrowRight' })
    await slider.trigger('blur')
    expect(cursor()).toBe(open)

    await slider.trigger('focus')
    expect(cursor()).not.toBe(open)
    expect(value(slider)[0]).toBe('2')
  })

  it('goes to the song opened elsewhere, and a passing pointer does not move it', async () => {
    const { view, slider } = graph()
    await slider.trigger('keydown', { key: 'ArrowRight' })
    await slider.trigger('blur')

    await view.setProps({ openId: 't2' })
    expect(value(slider)[0]).toBe('3')
    await slider.trigger('pointermove', { pointerType: 'mouse', clientX: 0, clientY: 0 })
    expect(value(slider)[0]).toBe('1')
    await slider.trigger('pointerleave')

    expect(value(slider)[0]).toBe('3')
  })

  it('says in its legend what the stripes are', () => {
    const { view } = graph()

    expect(view.find('figcaption').text()).toContain('Rayada: sin energía')
    expect(view.find('figcaption [data-legend="striped"]').exists()).toBe(true)
  })

  it('tells by shape a warning, missing data, a gap and a track without energy', () => {
    const { view } = graph()

    expect(view.findAll('[data-curve="mark"]').map((mark) => [mark.text(), mark.find('[data-shape]').exists() ? mark.find('[data-shape]').attributes('data-shape') : ''])).toEqual([
      ['', ''],
      ['!', 'circle'],
      ['?', 'square'],
      ['?', 'square'],
    ])
    expect(view.findAll('[data-curve="box"]').map((box) => box.attributes('data-kind'))).toEqual(['noEnergy', 'gap'])
    expect(view.findAll('[data-curve="striped"]')).toHaveLength(1)
  })

  it('lights the open phase and names it, but keeps the title while a track is held', async () => {
    const { view } = graph()
    const title = () => view.find('[data-graph-title]').text()
    const on = () => view.find('[data-graph-axis] [data-on]').text()
    expect(title()).toBe('Calentamiento: 124 a 131 BPM')

    await view.setProps({ held: true })
    await view.setProps({ lit: 1 })
    expect(on()).toContain('Subida')
    expect(title()).toBe('Calentamiento: 124 a 131 BPM')
    await view.setProps({ held: false })

    expect(title()).toBe('Subida: sin datos')
    expect(view.findAll('[data-curve="bar"]').map((bar) => bar.attributes('opacity'))).toEqual(['0.2', '0.2'])
  })
})

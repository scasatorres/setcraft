// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import App from '../src/App.vue'
import { cardTop } from '../src/components/useCenteredCard'
import { createAppI18n } from '../src/i18n'
import { createAppRouter } from '../src/router'
import { popularityWord } from '../src/tuning'

beforeEach(() => {
  localStorage.setItem('setcraft.locale', 'es')
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-25T12:00:00Z'))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  document.body.innerHTML = ''
})

const artistIds = ['a', 'b', 'c'].map((letter) => letter.repeat(22))
let sent: unknown[] = []

const resize = (width: number) => {
  // happy-dom only reports a change of a media query after a first resize has told it where it stands.
  window.dispatchEvent(new Event('resize'))
  ;(window as unknown as { happyDOM: { setViewport(v: object): void } }).happyDOM.setViewport({ width, height: 768 })
  window.dispatchEvent(new Event('resize'))
}

/** Only the network and the clock are replaced. */
async function open(path = '/crear', listsFail = false, answerLost = false) {
  sent = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    if (url === '/api/me') return Response.json({ role: 'member' })
    if (url.startsWith('/api/artists/reference/') && listsFail) return Response.json({}, { status: 500 })
    if (url.startsWith('/api/artists/reference/'))
      return Response.json({ artists: artistIds.map((id) => ({ id, name: 'Same name' })), initial: [] })
    if (url === '/api/sets' && init.method === 'POST') {
      sent.push(JSON.parse(init.body as string))
      if (answerLost) throw new TypeError('Failed to fetch')
    }
    return Response.json({ error: 'catalog_unavailable' }, { status: 503 })
  })
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createAppRouter(createMemoryHistory())
  await router.push(path)
  const view = mount(App, { attachTo: document.body, global: { plugins: [pinia, router, createAppI18n()] } })
  await flushPromises()
  return view
}
type View = Awaited<ReturnType<typeof open>>

/** The sentence as it reads: what only draws or only helps a screen reader is not part of it. */
const sentence = (view: View) => view.get('[data-sentence]').text().replace(/\s+/g, ' ')
const token = (view: View, id: string) => view.get(`[data-token="${id}"]`)
const submit = async (view: View) => {
  await view.get('form').trigger('submit')
  await flushPromises()
}

describe('popularity', () => {
  it.each([
    [0, 'low'],
    [33, 'low'],
    [34, 'mid'],
    [66, 'mid'],
    [67, 'high'],
    [100, 'high'],
  ])('tells %i as %s', (popularity, word) => {
    expect(popularityWord(popularity)).toBe(word)
  })

  it('says the same word in the token, the sliders and the phase names, and never the number', async () => {
    const view = await open()

    await view.get('#popularity').setValue('70')
    await view.get('#popularity-warm').setValue('10')

    expect(token(view, 'popularity').text()).toBe('Popularidad: alta')
    expect(view.get('#popularity').attributes('aria-valuetext')).toBe('alta')
    expect(view.get('#popularity-warm').attributes('aria-valuetext')).toBe('baja')
    expect(view.get('[data-tape="warm"]').attributes('aria-label')).toContain('popularidad baja.')
    expect(view.get('[data-editor="popularity"]').text()).not.toContain('70')
  })
})

describe('reverting what a phase overrides', () => {
  const value = (view: View, selector: string) => (view.get(selector).element as HTMLInputElement).value
  const reset = (view: View, field: string) => view.find(`[data-reset="${field}-warm"]`)

  it('is offered only once the phase has an override', async () => {
    const view = await open()

    expect(view.find('[data-reset]').exists()).toBe(false)
    await view.get('#bpm-warm').setValue('100 a 110')

    expect(reset(view, 'bpm').text()).toBe('Restablecer')
    expect(reset(view, 'bpm').attributes('aria-label')).toBe('Restablecer el BPM de Calentamiento')
    expect(reset(view, 'popularity').exists()).toBe(false)
    expect(view.find('[data-reset="bpm-rise"]').exists()).toBe(false)
  })

  it('gives the BPM back to the profile, to follow the central one again', async () => {
    const view = await open()
    await view.get('#bpm-warm').setValue('100 a 110')
    await view.get('#popularity-warm').setValue('80')

    await reset(view, 'bpm').trigger('click')
    await flushPromises()

    expect(value(view, '#bpm-warm')).toBe('121 a 123')
    expect(document.activeElement).toBe(view.get('#bpm-warm').element)
    expect(reset(view, 'bpm').exists()).toBe(false)
    expect(value(view, '#popularity-warm')).toBe('80')
    await view.get('#bpm').setValue('130')
    expect(value(view, '#bpm-warm')).toBe('125 a 127')
  })

  it('gives the popularity back, and sends nothing of it', async () => {
    const view = await open()
    await view.get('#popularity').setValue('70')
    await view.get('#popularity-warm').setValue('90')

    await reset(view, 'popularity').trigger('click')
    await flushPromises()

    // 20 of the profile, moved by the 20 asked for the whole set.
    expect(value(view, '#popularity-warm')).toBe('40')
    expect(document.activeElement).toBe(view.get('#popularity-warm').element)
    await submit(view)
    expect(sent[0]).not.toHaveProperty('phases')
  })

  it('on a phone leaves the focus on the phase, not on a field that brings the keyboard up', async () => {
    resize(375)
    const view = await open()
    await view.get('#bpm-warm').setValue('100 a 110')

    await reset(view, 'bpm').trigger('click')
    await flushPromises()

    expect(document.activeElement).toBe(view.get('#phase-warm').element)
    resize(1280)
  })

  it('also what came with the settings of another set', async () => {
    const settings = JSON.stringify({ phases: ['warm', 'rise', 'known', 'peak', 'close'].map((key) => ({ key, popularity: 80 })) })
    const view = await open(`/crear?settings=${encodeURIComponent(settings)}`)

    await reset(view, 'popularity').trigger('click')

    expect(value(view, '#popularity-warm')).toBe('20')
  })
})

describe('the sentence', () => {
  it.each([
    ['es', 'Una sesión de 60 min de house a 126 BPM con 3 artistas', 'Popularidad: media'],
    ['en', 'A set of 60 min of house at 126 BPM with 3 artists', 'Popularity: medium'],
  ])('reads as one in %s', async (locale, text, popularity) => {
    localStorage.setItem('setcraft.locale', locale)

    const view = await open()

    expect(sentence(view)).toBe(text)
    expect(token(view, 'popularity').text()).toBe(popularity)
  })

  it('opens one control at a time, and follows what is set in them', async () => {
    const view = await open()
    const expanded = () => view.findAll('[data-token][aria-expanded="true"]').map((t) => t.attributes('data-token'))
    expect(expanded()).toEqual(['duration'])

    await token(view, 'profile').trigger('click')
    await view.get('input[value="techno"]').setValue(true)
    await flushPromises()

    expect(expanded()).toEqual(['profile'])
    expect(token(view, 'profile').attributes('aria-controls')).toBe('editor-profile')
    expect(view.get('#editor-profile').classes()).not.toContain('lg:hidden')
    expect(view.get('#editor-duration').classes()).toContain('lg:hidden')
    expect(sentence(view)).toBe('Una sesión de 60 min de techno a 132 BPM con 3 artistas')
  })

  it('does not mark the artists whose list was not read: creating is still allowed', async () => {
    const view = await open('/crear', true)

    expect(token(view, 'artists').text()).toBe('tus artistas')
    expect(view.get('button[type="submit"]').attributes('aria-disabled')).toBe('false')
  })

  it('marks the datum that cannot be read, and takes whoever creates to its control', async () => {
    const view = await open()
    await view.get('#bpm').setValue('fast')
    expect(token(view, 'bpm').text()).toContain('Revisa los valores')

    await submit(view)

    expect(token(view, 'bpm').attributes('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(view.get('#bpm').element)
    expect(sent).toEqual([])
  })
})

describe('creating from the sentence', () => {
  it('sends the same request whether a value is typed or picked with the new controls', async () => {
    const view = await open()
    await view.findAll('button').find((b) => b.text() === '90 min')!.trigger('click')
    await view.get('input[aria-label="BPM central, deslizador"]').setValue('128')

    await submit(view)

    expect(sent).toEqual([{ profile: 'house', duration: 90, bpm: 128, name: 'House, 25 dic', artistIds }])
  })

  it('moves minutes per song half a minute at a time, and a share five points', async () => {
    const view = await open()
    const press = (label: string) => view.get(`button[aria-label="${label}"]`).trigger('click')

    await press('Alargar cada canción')
    await press('Subir la parte de Calentamiento')
    await press('Bajar la parte de Subida')

    await submit(view)

    expect(sent[0]).toMatchObject({
      trackMinutes: 4.5,
      phases: [{ key: 'warm', share: 25 }, { key: 'rise', share: 15 }, { key: 'known' }, { key: 'peak' }, { key: 'close' }],
    })
  })

  it('starts from the settings handed over by a gap', async () => {
    const settings = { popularity: 20, allowRepeated: true }

    const view = await open(`/crear?profile=techno&duration=120&bpm=134&settings=${encodeURIComponent(JSON.stringify(settings))}`)

    expect(sentence(view)).toBe('Una sesión de 120 min de techno a 134 BPM con 3 artistas')
    expect(token(view, 'popularity').text()).toBe('Popularidad: baja')
    await submit(view)
    expect(sent[0]).toMatchObject({ profile: 'techno', duration: 120, bpm: 134, ...settings })
  })
})

describe('the keyboard in the column of phases', () => {
  it('goes from the open part into its card, then on to the next part, and back the same way', async () => {
    const view = await open()
    const tape = (key: string) => view.get(`[data-tape="${key}"]`).element as HTMLElement
    const fields = () => view.get('[data-phase="rise"]').findAll('button, input')
    const tab = (shiftKey = false) =>
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true }))
    await view.get('[data-tape="rise"]').trigger('click')

    ;(token(view, 'popularity').element as HTMLElement).focus()
    tab()
    expect(document.activeElement).toBe(tape('warm'))

    tape('rise').focus()
    tab()
    expect(document.activeElement).toBe(fields()[0]!.element)
    tab(true)
    expect(document.activeElement).toBe(tape('rise'))

    ;(fields().at(-1)!.element as HTMLElement).focus()
    tab()
    expect(document.activeElement).toBe(tape('known'))
    tab(true)
    expect(document.activeElement).toBe(fields().at(-1)!.element)
  })

  it('reaches the link of the notice between the last part card and the button', async () => {
    const view = await open('/crear', false, true)
    await submit(view)
    const last = view.findAll('[data-tape]').at(-1)!
    await last.trigger('click')
    const fields = view.get(`[data-phase="${last.attributes('data-tape')}"]`).findAll('button, input')

    ;(fields.at(-1)!.element as HTMLElement).focus()
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))

    expect(document.activeElement).toBe(view.get('[data-notices] a').element)
  })
})

describe('a part with something to check', () => {
  it('says so in the description of its button, and only then', async () => {
    const view = await open()
    const described = () => view.get('[data-tape="warm"]').attributes('aria-describedby')
    expect(described()).toBeUndefined()

    await view.get('#bpm-warm').setValue('nada')

    expect(document.getElementById(described()!)!.textContent).toContain('Revisa los valores')
  })
})

describe('the place of the open control', () => {
  it('leaves nothing on any card once the window is no longer a desktop', async () => {
    const view = await open()
    const cards = () => view.findAll('[data-editor]').map((card) => (card.element as HTMLElement).style.cssText)
    await token(view, 'bpm').trigger('click')
    await flushPromises()
    expect(cards().filter(Boolean).length).toBeGreaterThan(0)

    resize(390)
    await new Promise((done) => requestAnimationFrame(done))
    await new Promise((done) => requestAnimationFrame(done))

    expect(cards().filter(Boolean)).toEqual([])
    resize(1024)
  })

  // Whether the line stays still is a matter of layout, for the browser: here, that no notice is outside the kept room.
  it('keeps every notice under the sentence in the room kept for them, above the button', async () => {
    const view = await open('/crear', false, true)

    await submit(view)

    const notices = view.get('[data-notices]')
    expect(notices.text()).toContain('No sabemos si se ha creado')
    expect(notices.element.nextElementSibling?.getAttribute('type')).toBe('submit')
  })

  // A column 600 high and a line 250 down it.
  it('keeps its middle on the line while it grows and when it shrinks back', () => {
    expect([300, 420, 300].map((height) => cardTop(250, height, 600))).toEqual([100, 40, 100])
  })

  it('grows the other way once an end reaches the column', () => {
    expect(cardTop(250, 560, 600)).toBe(0)
    expect(cardTop(450, 400, 600)).toBe(200)
  })

  it('starts at the top when it is taller than the column', () => {
    expect(cardTop(250, 700, 600)).toBe(0)
  })
})

// @vitest-environment happy-dom
/* eslint-disable vue/one-component-per-file -- small harnesses of the two seams */
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, ref, useTemplateRef } from 'vue'
import { enter, vEnter } from '../src/enter'
import { usePhaseSizes } from '../src/usePhaseSizes'

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

const motion = (reduced: boolean) =>
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduced && query.includes('reduced-motion') }))

describe('what is new comes in once', () => {
  it('is marked with its delay until its own animation ends', () => {
    motion(false)
    const element = document.body.appendChild(document.createElement('div'))
    const inside = element.appendChild(document.createElement('span'))

    enter(element, 40)
    inside.dispatchEvent(new Event('animationend', { bubbles: true }))
    expect(element.dataset.enter).toBe('')
    expect(element.style.getPropertyValue('--d')).toBe('40ms')

    element.dispatchEvent(new Event('animationend'))
    expect(element.dataset.enter).toBeUndefined()
  })

  it.each(['animationend', 'animationcancel'])('does not come back after %s, shown again or not', async (type) => {
    motion(false)
    const shown = ref(true)
    const view = mount(
      defineComponent({
        directives: { enter: vEnter },
        setup: () => ({ shown }),
        template: '<p v-enter v-show="shown">New</p>',
      }),
    )
    view.element.dispatchEvent(new Event(type))
    shown.value = false
    await nextTick()
    shown.value = true
    await nextTick()

    expect(view.attributes('data-enter')).toBeUndefined()
  })

  it('leaves alone what was already there, and everything with reduced motion', () => {
    motion(false)
    const there = mount({ directives: { enter: vEnter }, template: '<p v-enter="false">Old</p>' })
    expect(there.attributes('data-enter')).toBeUndefined()

    motion(true)
    const still = mount({ directives: { enter: vEnter }, template: '<p v-enter>New</p>' })
    expect(still.attributes('data-enter')).toBeUndefined()
  })
})

describe('the sizes of the phases', () => {
  async function open({ reduced = false } = {}) {
    motion(reduced)
    const openPhase = ref(0)
    const still = ref(false)
    const animated: { card: string; frames: Keyframe[]; duration: unknown; cancel: ReturnType<typeof vi.fn> }[] = []
    let sizes!: ReturnType<typeof usePhaseSizes>
    const view = mount(
      defineComponent({
        setup() {
          sizes = usePhaseSizes(useTemplateRef<HTMLElement>('list'), openPhase, still)
          return { openPhase }
        },
        template: '<div ref="list"><section v-for="n in 2" :key="n" :data-phase-card="n" :data-open="openPhase === n - 1 || undefined" /></div>',
      }),
      { attachTo: document.body },
    )
    // The open one is 200px high; the other, 60.
    for (const element of [view.element, ...view.element.querySelectorAll('section')] as HTMLElement[]) {
      element.getBoundingClientRect = () => ({ height: element === view.element ? 260 : element.dataset.open ? 200 : 60 }) as DOMRect
      element.animate = (frames, options) => {
        const cancel = vi.fn()
        animated.push({ card: element.dataset.phaseCard ?? 'list', frames: frames as Keyframe[], duration: (options as KeyframeAnimationOptions).duration, cancel })
        return { cancel } as unknown as Animation
      }
    }
    const change = async (to: () => void) => {
      to()
      await nextTick()
      await nextTick()
    }
    return { openPhase, still, animated, change, sizes, view }
  }

  it('go from what they measured to what they measure, with the list held at its length', async () => {
    const page = await open()
    expect(page.animated).toEqual([])

    await page.change(() => (page.openPhase.value = 1))

    expect(page.animated.map((a) => [a.card, a.frames[0]!.flex ?? a.frames[0]!.minHeight, a.frames[1]!.flex ?? a.frames[1]!.minHeight])).toEqual([
      ['1', '0 0 200px', '0 0 60px'],
      ['2', '0 0 60px', '0 0 200px'],
      ['list', '260px', '260px'],
    ])
    expect(page.animated[0]!.duration).toBe(520)
    page.sizes.finish()
    expect(page.animated.every((a) => a.cancel.mock.calls.length === 1)).toBe(true)
  })

  it('leaves who opened the phase to measure before they start', async () => {
    const page = await open()

    page.openPhase.value = 1
    await nextTick()
    const seen = page.animated.length
    await nextTick()

    expect(seen).toBe(0)
    expect(page.animated).toHaveLength(3)
  })

  it('land at once while a song is moved, and when the move is cancelled', async () => {
    const page = await open()
    await page.change(() => (page.still.value = true))
    await page.change(() => (page.openPhase.value = 1))
    await page.change(() => {
      page.openPhase.value = 0
      page.still.value = false
    })

    expect(page.animated).toEqual([])
  })

  it('land at once with reduced motion', async () => {
    const page = await open({ reduced: true })
    await page.change(() => (page.openPhase.value = 1))

    expect(page.animated).toEqual([])
  })

  it('end on a change of width, not of height alone', async () => {
    const page = await open()
    await page.change(() => (page.openPhase.value = 1))
    window.dispatchEvent(new Event('resize'))
    expect(page.animated[0]!.cancel).not.toHaveBeenCalled()

    vi.stubGlobal('innerWidth', window.innerWidth + 1)
    window.dispatchEvent(new Event('resize'))
    expect(page.animated[0]!.cancel).toHaveBeenCalled()
  })
})

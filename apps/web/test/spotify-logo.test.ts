// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import SpotifyLogo from '../src/components/SpotifyLogo.vue'

describe('the Spotify logo', () => {
  it('shows the black one on light and the white one on dark, named «Spotify»', () => {
    const [light, dark, ...rest] = mount(SpotifyLogo).findAll('img')

    expect(rest).toEqual([])
    expect(light!.attributes('src')).toContain('Full_Logo_Black_RGB')
    expect(light!.classes()).toContain('dark:hidden')
    expect(dark!.attributes('src')).toContain('Full_Logo_White_RGB')
    expect(dark!.classes()).toEqual(expect.arrayContaining(['hidden', 'dark:block']))
    for (const image of [light!, dark!]) {
      expect(image.attributes('alt')).toBe('Spotify')
      // Its own proportion.
      expect(image.classes()).toContain('h-auto')
    }
  })
})

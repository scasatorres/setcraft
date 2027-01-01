// The official Spotify logo beside Spotify content and links: once per block, in the colour of the
// theme, at least 70px wide, undistorted and clear of everything around it.
import type { Locator, Page } from '@playwright/test'
import { WEB } from './env'
import { expect, openControl, openSetMenu, setAction, setDots, signIn, sql, test } from './helpers'
import { change, createSet, flatten, openDetail, read, titlesOf, toPage } from './set-edit'
import { askExport } from './set-export'

const SIZES = [
  { width: 375, height: 667 },
  { width: 1280, height: 720 },
]
const TEXT = {
  es: {
    mustHaves: 'Imprescindibles',
    artists: 'Artistas de referencia',
    searchTrack: 'Buscar una canción en Spotify',
    searchArtist: /Buscar en Spotify/,
    addTrack: 'Añadir faro 1',
    addArtist: 'Añadir a faro 1',
    addMustHave: 'Añadir imprescindible',
    alternatives: 'Alternativas',
    use: /^Usar /,
    export: 'Exportar a Spotify',
    update: 'Actualizar en Spotify',
    confirmExport: 'Crear lista',
    confirmUpdate: 'Actualizar la lista',
    openList: 'Abrir lista en Spotify',
    attribution: 'Títulos y artistas de Spotify, a través de ReccoBeats.',
  },
  en: {
    mustHaves: 'Must-haves',
    artists: 'Reference artists',
    searchTrack: 'Find a track on Spotify',
    searchArtist: /Search Spotify/,
    addTrack: 'Add faro 1',
    addArtist: 'Add faro 1',
    addMustHave: 'Add must-have',
    alternatives: 'Alternatives',
    use: /^Use /,
    export: 'Export to Spotify',
    update: 'Update in Spotify',
    confirmExport: 'Create playlist',
    confirmUpdate: 'Update the playlist',
    openList: 'Open playlist in Spotify',
    attribution: 'Titles and artists from Spotify, through ReccoBeats.',
  },
}
type Locale = keyof typeof TEXT
type Theme = 'light' | 'dark'

const logos = (scope: Page | Locator) => scope.getByRole('img', { name: 'Spotify' })
const footerLogo = (page: Page) => page.locator('img[alt="Spotify"]:not(article *, dialog *)').filter({ visible: true })
const dialog = (page: Page) => page.locator('dialog[open]')

/** The one logo of a block: its colour, size, proportions, and that nothing touches or covers it. */
async function checkLogo(page: Page, logo: Locator, theme: Theme, what: string) {
  await expect(logo, what).toHaveCount(1)
  await logo.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  // Polled: sheets and dialogs are still arriving.
  await expect
    .poll(
      () =>
        logo.evaluate(async (node) => {
          const img = node as HTMLImageElement
          await img.decode()
          const box = img.getBoundingClientRect()
          const canvas = document.createElement('canvas')
          canvas.width = img.naturalWidth
          canvas.height = img.naturalHeight
          const context = canvas.getContext('2d')!
          context.drawImage(img, 0, 0)
          const data = context.getImageData(0, 0, canvas.width, canvas.height).data
          const colours = new Set<string>()
          for (let i = 0; i < data.length; i += 4) {
            if (data[i + 3]! < 250) continue
            const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!]
            colours.add(Math.max(r, g, b) < 40 ? 'black' : Math.min(r, g, b) > 215 ? 'white' : `rgb(${r},${g},${b})`)
          }
          // Text, controls and drawings that share room with the logo.
          const root = img.closest('dialog') ?? document.querySelector('main')!
          // What a scrolling ancestor cuts off is not there to be overlapped.
          const seen = (el: Element, r: DOMRect) => {
            let { left, right, top, bottom } = r
            for (let up: Element | null = el; up && up !== root; up = up.parentElement) {
              if (getComputedStyle(up).overflowY === 'visible') continue
              const clip = up.getBoundingClientRect()
              left = Math.max(left, clip.left)
              right = Math.min(right, clip.right)
              top = Math.max(top, clip.top)
              bottom = Math.min(bottom, clip.bottom)
            }
            return new DOMRect(left, top, Math.max(0, right - left), Math.max(0, bottom - top))
          }
          const meets = (r: DOMRect) =>
            r.width > 1 && r.height > 1 && r.left < box.right - 0.5 && r.right > box.left + 0.5 && r.top < box.bottom - 0.5 && r.bottom > box.top + 0.5
          const over: string[] = []
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
          for (let text = walker.nextNode(); text; text = walker.nextNode()) {
            const parent = text.parentElement!
            if (!text.textContent!.trim() || !parent.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue
            if (parent.closest('.sr-only, [inert]')) continue
            const range = document.createRange()
            range.selectNodeContents(text)
            if ([...range.getClientRects()].some((r) => meets(seen(parent, r)))) over.push(`text «${text.textContent!.trim().slice(0, 30)}»`)
          }
          for (const el of root.querySelectorAll('button, a, input, img, svg')) {
            // Transparent ones are the deck's keyboard buttons, drawn only when focused: tested apart.
            if (el === img || el.contains(img) || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue
            if (el.closest('.sr-only, [inert]')) continue
            if (meets(seen(el.parentElement!, el.getBoundingClientRect()))) over.push(`${el.tagName} ${el.getAttribute('aria-label') ?? ''}`)
          }
          // What is painted on top of it, at its corners and centre.
          const covered = [
            [box.left + 1, box.top + 1],
            [box.right - 1, box.top + 1],
            [box.left + 1, box.bottom - 1],
            [box.right - 1, box.bottom - 1],
            [box.left + box.width / 2, box.top + box.height / 2],
          ].filter(([x, y]) => document.elementFromPoint(x!, y!) !== img).length
          const open = img.closest('dialog')
          return {
            colours: [...colours].sort(),
            wide: box.width >= 70 ? 'yes' : `${box.width}px`,
            distortion: Math.abs(box.width / box.height / (img.naturalWidth / img.naturalHeight) - 1) < 0.02 ? 'none' : `${box.width}x${box.height}`,
            inside: box.left >= 0 && box.right <= document.documentElement.clientWidth,
            over,
            covered,
            sideways: [
              document.documentElement.scrollWidth - document.documentElement.clientWidth,
              open ? open.scrollWidth - open.clientWidth : 0,
            ],
          }
        }),
      { message: what },
    )
    .toEqual({
      colours: [theme === 'light' ? 'black' : 'white'],
      wide: 'yes',
      distortion: 'none',
      inside: true,
      over: [],
      covered: 0,
      sideways: [0, 0],
    })
}

/** Every control of a block can be brought on screen and pressed: nothing sits on top of it. */
async function reachable(scope: Locator, what: string) {
  const controls = scope.locator('button:visible, a[href]:visible, input:visible')
  await expect(controls.first(), what).toBeVisible()
  await expect
    .poll(
      () =>
        controls.evaluateAll((all) =>
          all
            .filter((el) => !el.closest('.sr-only, [inert]'))
            .filter((el) => {
              el.scrollIntoView({ block: 'nearest' })
              const b = el.getBoundingClientRect()
              const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
              // A visually hidden input is pressed through its label.
              return !(hit && (el.contains(hit) || hit.closest('label')?.contains(el)))
            })
            .map((el) => el.getAttribute('aria-label') ?? el.textContent?.trim()),
        ),
      { message: what },
    )
    .toEqual([])
}

async function prepare(page: Page, locale: Locale, theme: Theme, size: (typeof SIZES)[number]) {
  await sql('delete from sets')
  await page.setViewportSize(size)
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
  await page.addInitScript((l) => localStorage.setItem('setcraft.locale', l), locale)
  await signIn(page.request)
}

const shot = (page: Page, name: string) => page.screenshot({ path: `e2e/.screens/spotify-${name}.png`, animations: 'disabled' })

test.beforeEach(() => {
  test.skip(test.info().project.name !== 'desktop', 'sizes, themes and languages are set by hand: once is enough')
})

for (const locale of ['es', 'en'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    for (const size of SIZES) {
      const tag = `${locale}-${theme}-${size.width}`
      const t = TEXT[locale]

      test(`create: artist and must-have search, ${tag}`, async ({ page }) => {
        await prepare(page, locale, theme, size)
        await page.goto('/crear')

        await openControl(page, 'artists')
        const artists = page.getByRole('group', { name: t.artists })
        await page.getByLabel(t.searchArtist).fill('faro')
        await expect(artists.getByRole('button', { name: t.addArtist, exact: true })).toBeVisible()
        await expect(logos(page)).toHaveCount(1)
        await checkLogo(page, logos(artists), theme, 'artist search')
        await shot(page, `artists-${tag}`)
        await page.getByLabel(t.searchArtist).fill('')
        await reachable(artists, 'artist search')

        await openControl(page, 'mustHaves')
        const mustHaves = page.getByRole('group', { name: t.mustHaves })
        await checkLogo(page, logos(mustHaves), theme, 'must-haves before searching')
        await mustHaves.getByRole('searchbox', { name: t.searchTrack }).fill('faro')
        await expect(mustHaves.getByRole('button', { name: t.addTrack, exact: true })).toBeVisible()
        await expect(logos(page)).toHaveCount(1)
        await checkLogo(page, logos(mustHaves), theme, 'must-haves with results')
        await shot(page, `must-haves-${tag}`)
        await mustHaves.getByRole('searchbox', { name: t.searchTrack }).fill('')
        await reachable(mustHaves, 'must-haves')
      })

      test(`set screen: footer, detail, dialogs and menu, ${tag}`, async ({ page }) => {
        test.setTimeout(60_000)
        await prepare(page, locale, theme, size)
        const id = await createSet(page.request)
        await flatten(id)
        const title = titlesOf(await read(page.request, id))[1]!
        await page.goto(`/sesiones/${id}`)
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
        const narrow = size.width < 1024
        const closeDialog = async () => {
          await page.keyboard.press('Escape')
          await expect(dialog(page)).toHaveCount(0)
        }

        await toPage(page, 'fases')
        await expect(page.getByText(t.attribution)).toBeVisible()
        await checkLogo(page, footerLogo(page), theme, 'footer')
        await shot(page, `footer-${tag}`)

        const detail = await openDetail(page, title, locale)
        await checkLogo(page, logos(detail), theme, 'detail')
        await checkLogo(page, footerLogo(page), theme, 'footer with the detail open')
        await expect(logos(page), 'detail and footer').toHaveCount(2)
        await logos(detail).evaluate((el) => el.scrollIntoView({ block: 'center' }))
        await shot(page, `detail-${tag}`)
        await reachable(detail, 'detail')

        await detail.getByRole('button', { name: t.alternatives, exact: true }).click()
        await expect(dialog(page).getByRole('button', { name: t.use }).first()).toBeVisible()
        await checkLogo(page, logos(dialog(page)), theme, 'alternatives')
        await shot(page, `alternatives-${tag}`)
        await reachable(dialog(page), 'alternatives')
        await closeDialog()

        await setAction(page, t.addMustHave)
        await checkLogo(page, logos(dialog(page)), theme, 'add must-have, before searching')
        await dialog(page).getByRole('searchbox', { name: t.searchTrack }).fill('faro')
        await expect(dialog(page).getByRole('button', { name: t.addTrack, exact: true })).toBeVisible()
        await checkLogo(page, logos(dialog(page)), theme, 'add must-have')
        await shot(page, `add-must-have-${tag}`)
        await reachable(dialog(page), 'add must-have')
        await dialog(page).getByRole('searchbox', { name: t.searchTrack }).fill('')
        await closeDialog()

        // Never exported: only narrow screens keep «Export» in the menu.
        if (narrow) {
          await openSetMenu(page)
          await expect(dialog(page).getByRole('button', { name: t.export })).toBeVisible()
          await checkLogo(page, logos(dialog(page)), theme, 'menu with export')
          await shot(page, `menu-new-${tag}`)
          await reachable(dialog(page), 'menu with export')
          await closeDialog()
        }

        await setAction(page, t.export)
        await expect(dialog(page).getByRole('button', { name: t.confirmExport, exact: true })).toBeVisible()
        await checkLogo(page, logos(dialog(page)), theme, 'export dialog')
        await shot(page, `export-${tag}`)
        await reachable(dialog(page), 'export dialog')
        await dialog(page).getByRole('button', { name: t.confirmExport, exact: true }).click()
        await expect(dialog(page)).toHaveCount(0)

        // Exported, with the screen still open. From 64rem the link stays in the name row and the
        // menu offers the update.
        await openSetMenu(page)
        const inMenu = narrow
          ? dialog(page).getByRole('link', { name: t.openList })
          : dialog(page).getByRole('button', { name: t.update })
        await expect(inMenu).toBeVisible()
        await checkLogo(page, logos(dialog(page)), theme, 'menu with the playlist')
        await shot(page, `menu-exported-${tag}`)
        await reachable(dialog(page), 'menu with the playlist')
        await closeDialog()
        await expect(setDots(page)).toBeFocused()

        await setAction(page, t.update)
        await expect(dialog(page).getByRole('button', { name: t.confirmUpdate, exact: true })).toBeVisible()
        await checkLogo(page, logos(dialog(page)), theme, 'update dialog')
        await shot(page, `update-${tag}`)
        await reachable(dialog(page), 'update dialog')
        await closeDialog()

        await toPage(page, 'fases')
        await checkLogo(page, footerLogo(page), theme, 'footer once exported')
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
        await shot(page, `bottom-exported-${tag}`)
      })

      if (size.width === 1280) {
        test(`at 1280x720 the fullest set page does not scroll, ${tag}`, async ({ page }) => {
          await prepare(page, locale, theme, size)
          const id = await createSet(page.request, { duration: 240 })
          await flatten(id)
          // The tallest detail: a long title, warnings on the way in, a must-have and pinned.
          await change(id, 1, 'bpm = 145, camelot = \'2B\', must_have = true, pinned = true')
          await sql(`update tracks set title = 'Una canción con un título muy largo que ocupa varias líneas en la ficha (Extended Club Remix)'
            where spotify_id = (select track_id from set_tracks where set_id = '${id}' order by position offset 1 limit 1)`)
          expect((await askExport(page.request, id)).status()).toBe(200)
          const title = titlesOf(await read(page.request, id))[1]!
          await page.goto(`/sesiones/${id}`)
          await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

          const noScroll = () =>
            expect
              .poll(() => page.evaluate(() => document.documentElement.scrollHeight - document.documentElement.clientHeight))
              .toBe(0)
          await noScroll()
          await checkLogo(page, footerLogo(page), theme, 'footer')

          const detail = await openDetail(page, title, locale)
          await noScroll()
          await checkLogo(page, footerLogo(page), theme, 'footer with the detail open')
          await checkLogo(page, logos(detail), theme, 'detail')
          await shot(page, `detail-full-${tag}`)
          await reachable(detail, 'detail')
          await noScroll()
        })
      }
    }
  }
}

test('the logo follows the theme chosen in the app, over that of the system', async ({ page }) => {
  await prepare(page, 'es', 'light', SIZES[1]!)
  const id = await createSet(page.request)
  await page.goto(`${WEB}/cuenta`)
  await page.getByRole('radio', { name: 'Oscuro' }).check()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.goto(`/sesiones/${id}`)
  await checkLogo(page, footerLogo(page), 'dark', 'system light, app dark')

  // Changed with the set on screen, by the system, once the app follows it again.
  await page.goto('/cuenta')
  await page.getByRole('radio', { name: 'Sistema' }).check()
  await page.goto(`/sesiones/${id}`)
  await checkLogo(page, footerLogo(page), 'light', 'app follows a light system')
  await page.emulateMedia({ colorScheme: 'dark' })
  await checkLogo(page, footerLogo(page), 'dark', 'system turns dark with the screen open')
})

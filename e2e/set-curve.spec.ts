// Acceptance criteria of slice 3c: the curve, renaming and deleting a set.
import type { Page } from '@playwright/test'
import { WEB } from './env'
import { count, expect, origin, signIn, spotifyMode, sql, test } from './helpers'
import { enter, invite } from './invitations'

const SHOTS = process.env.SHOTS_DIR ?? 'e2e/.screens'

/** Each test collects CSP violations and page errors, and ends with none. */
let problems: string[] = []
test.beforeEach(async ({ page }) => {
  await sql('delete from sets')
  problems = []
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (m) => /Content Security Policy/i.test(m.text()) && problems.push(m.text()))
  await page.exposeFunction('reportViolation', (what: string) => problems.push(what))
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      ;(window as unknown as { reportViolation(s: string): void }).reportViolation(`CSP ${e.violatedDirective} ${e.blockedURI}`)
    })
  })
})
test.afterEach(() => expect(problems).toEqual([]))

async function createSet(page: Page, over: object = {}) {
  const response = await page.request.post(`${WEB}/api/sets`, {
    headers: origin,
    data: { profile: 'house', duration: 60, bpm: 126, name: 'Viernes en casa', ...over },
  })
  expect(response.status(), await response.text()).toBe(201)
  return ((await response.json()) as { id: string }).id
}

interface Entry { type: 'track' | 'gap'; bpm: number | null; energy: number | null; transition: { warnings: string[] } | null }
const entries = async (page: Page, id: string) => {
  const set = (await (await page.request.get(`${WEB}/api/sets/${id}`)).json()) as { phases: { entries: Entry[] }[] }
  return set.phases.flatMap((p) => p.entries)
}

/** Every track at 126 BPM and 8A, energy 0.5: the base on which each case is crafted. */
async function flatten(id: string) {
  await sql('update tracks set energy = 0.5')
  await sql(`update set_tracks set bpm = 126, camelot = '8A' where set_id = '${id}' and track_id is not null`)
}
/** Positions counted from 0, whatever the stored ones are. */
const at = (id: string, index: number) =>
  `set_id = '${id}' and position = (select position from set_tracks where set_id = '${id}' order by position offset ${index} limit 1)`
const change = (id: string, index: number, set: string) => sql(`update set_tracks set ${set} where ${at(id, index)}`)
const gap = (id: string, index: number) =>
  change(id, index, "track_id = null, bpm = null, camelot = null, gap_reason = 'bpm', gap_bpm_from = 124, gap_bpm_to = 128")
/** Its own track, so that no other position loses its energy. */
const noEnergy = (id: string, index: number) =>
  sql(`update tracks set energy = null where spotify_id = (select track_id from set_tracks where ${at(id, index)})`)

const curve = (page: Page) => page.getByRole('img', { name: /^(Curva de la sesión|Curve of the set)/ })

/** What is drawn, placed by horizontal position: independent of how the SVG is built. */
async function drawn(page: Page, positions: number) {
  await expect(curve(page)).toBeVisible()
  return curve(page).evaluate((svg, n) => {
    const box = svg.getBoundingClientRect()
    const slot = (x: number) => Math.floor(((x - box.left) / box.width) * n)
    const rects = [...svg.querySelectorAll('rect')].map((r) => {
      const b = r.getBoundingClientRect()
      const style = getComputedStyle(r)
      return { slot: slot(b.left + b.width / 2), height: b.height / box.height, width: b.width, dashed: style.strokeDasharray !== 'none', empty: style.fill === 'none' || /rgba\(.*, 0\)/.test(style.fill) }
    })
    // Each solid line, as the list of positions it goes through.
    const lines = [...svg.querySelectorAll('polyline, path, line, circle')].map((l) => {
      const points = (l as SVGPolylineElement).points
      const m = (l as SVGGraphicsElement).getScreenCTM()!
      const b = l.getBoundingClientRect()
      const xs = points
        ? [...points].map((p) => new DOMPoint(p.x, p.y).matrixTransform(m).x)
        : [b.left + b.width / 2]
      const style = getComputedStyle(l)
      return { tag: l.tagName, slots: xs.map(slot), dashed: style.strokeDasharray !== 'none', stroke: style.stroke, linecap: style.strokeLinecap, width: b.width }
    })
    return { rects, lines, label: svg.getAttribute('aria-label')! }
  }, positions)
}

const marks = (page: Page) =>
  page.locator('figure [data-curve="mark"]').allTextContents().then((all) => all.map((t) => t.trim()))

async function noOverflow(page: Page) {
  const over = await page.evaluate(() => {
    const width = document.documentElement.clientWidth
    return {
      page: document.documentElement.scrollWidth - width,
      outside: [...document.querySelectorAll('main *, dialog[open] *')]
        .filter((el) => !el.closest('.sr-only') && el.getBoundingClientRect().right > width + 1)
        .map((el) => el.tagName)
        .slice(0, 5),
    }
  })
  expect(over).toEqual({ page: 0, outside: [] })
}

async function shot(page: Page, name: string, widths: number[]) {
  const size = page.viewportSize()!
  for (const width of widths) {
    await page.setViewportSize({ width, height: 800 })
    // A dialog is fixed to the viewport: a full page capture would not show it as seen.
    const dialog = await page.getByRole('dialog').count()
    await page.screenshot({ path: `${SHOTS}/${name}-${width}.png`, fullPage: !dialog, animations: 'disabled' })
  }
  await page.setViewportSize(size)
}
const widths = () => (test.info().project.name === 'mobile' ? [360, 375] : [1280])

/** The accessible element with the focus is a real place, not the document. */
const focusedSomewhere = (page: Page) =>
  expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toMatch(/^(BODY|HTML)$/)

const renameButton = (page: Page) => page.getByRole('button', { name: 'Cambiar nombre', exact: true })
const deleteButton = (page: Page) => page.getByRole('button', { name: 'Borrar sesión', exact: true })
const dialog = (page: Page) => page.getByRole('dialog')
const title = (page: Page) => page.getByRole('heading', { level: 1 })
const name = (page: Page) => dialog(page).getByLabel('Nombre')
const save = (page: Page) => dialog(page).getByRole('button', { name: 'Guardar' })
const confirm = (page: Page) => dialog(page).getByRole('button', { name: 'Borrar sesión' })

/** Counts the requests of one method to the set, answering with `answer` while it says so. */
async function intercept(page: Page, method: string, answer: (n: number) => 'go' | 'fail' | 'lost') {
  const seen = { count: 0 }
  await page.route('**/api/sets/*', async (route) => {
    if (route.request().method() !== method) return route.fallback()
    const what = answer(++seen.count)
    if (what === 'go') return route.fallback()
    // Lost: the server does it and the answer never arrives.
    if (what === 'lost') await route.fetch()
    await route.abort('connectionfailed')
  })
  return seen
}

async function open(page: Page, over: object = {}) {
  await signIn(page.request)
  const id = await createSet(page, over)
  await page.goto(`/sesiones/${id}`)
  await expect(title(page)).toBeVisible()
  return id
}

test.describe('criterion 1: the curve', () => {
  test('bars, BPM line, placeholders and marks follow the songs, gaps and warnings', async ({ page }) => {
    await signIn(page.request)
    const id = await createSet(page)
    await flatten(id)
    // 0 1 | 2 no BPM | 3 alone | 4 no BPM | 5 6 7 | 8 gap | 9..14, with a jump at 11.
    await change(id, 2, 'bpm = null')
    await change(id, 4, 'bpm = null')
    await gap(id, 8)
    await change(id, 11, 'bpm = 132')
    await noEnergy(id, 6)
    const all = await entries(page, id)
    expect(all).toHaveLength(15)
    const warned = all.flatMap((e, i) => (e.type === 'track' && e.transition?.warnings.length ? [i] : []))
    expect(warned).toEqual([11, 12])

    await page.goto(`/sesiones/${id}`)
    const { rects, lines, label } = await drawn(page, 15)

    const bars = rects.filter((r) => !r.empty)
    const holes = rects.filter((r) => r.empty)
    expect(bars.map((r) => r.slot)).toEqual([0, 1, 2, 3, 4, 5, 7, 9, 10, 11, 12, 13, 14])
    expect(holes.map((r) => r.slot), 'the gap and the song without energy are outlined').toEqual([6, 8])
    for (const hole of holes) expect(hole.dashed, 'discontinuous outline').toBe(true)

    // The line: never through a position without BPM.
    const solid = lines.filter((l) => !l.dashed)
    const through = solid.flatMap((l) => l.slots)
    for (const missing of [2, 4, 8]) expect(through).not.toContain(missing)
    const joined = solid.filter((l) => new Set(l.slots).size > 1).map((l) => l.slots)
    expect(joined).toEqual([[0, 1], [5, 6, 7], [9, 10, 11, 12, 13, 14]])
    // Position 3 has a BPM and no neighbour with one: it must still be seen.
    const alone = solid.filter((l) => l.slots.includes(3))
    expect(alone, 'the single point is drawn').toHaveLength(1)
    expect(alone[0]!.stroke).not.toBe('none')
    expect(alone[0]!.width > 0 || alone[0]!.linecap === 'round', 'a single point with no length needs a round cap').toBe(true)

    expect(await marks(page)).toEqual(['', '', '', '', '', '', '', '', '?', '', '', '!', '!', '', ''])
    expect(label).toContain('La energía va de 5 a 5 sobre 10')
    expect(label).toContain('El BPM va de 126 a 132')
    expect(label).toMatch(/1 hueco/)
    expect(label).toMatch(/2 canciones sin BPM/)
    expect(label).toMatch(/1 canción sin energía/)
    await noOverflow(page)
    await shot(page, 'sesion-curva-huecos', widths())
  })

  test('the text alternative tells the warnings', async ({ page }) => {
    await signIn(page.request)
    const id = await createSet(page)
    await flatten(id)
    await change(id, 11, 'bpm = 132')
    await page.goto(`/sesiones/${id}`)
    await expect(curve(page)).toHaveAccessibleName(/aviso/)
  })

  test('bar height follows the energy, and no energy or BPM at all says so', async ({ page }) => {
    await signIn(page.request)
    const id = await createSet(page)
    await flatten(id)
    for (const [index, energy] of [[0, 0.2], [1, 0.9]] as const) {
      await sql(`update tracks set energy = ${energy} where spotify_id = (select track_id from set_tracks where ${at(id, index)})`)
    }
    await page.goto(`/sesiones/${id}`)
    let seen = await drawn(page, 15)
    expect(seen.rects[1]!.height).toBeGreaterThan(seen.rects[2]!.height)
    expect(seen.rects[2]!.height).toBeGreaterThan(seen.rects[0]!.height)
    expect(seen.label).toContain('de 2 a 9 sobre 10')

    await sql('update tracks set energy = null')
    await sql(`update set_tracks set bpm = null where set_id = '${id}'`)
    await page.reload()
    seen = await drawn(page, 15)
    expect(seen.lines.filter((l) => !l.dashed)).toEqual([])
    expect(seen.rects.filter((r) => !r.empty)).toEqual([])
    expect(seen.label).toContain('Sin datos de energía')
    expect(seen.label).toContain('Sin datos de BPM')
  })

  test('is in English when the app is, and follows the set when moving between two', async ({ page }) => {
    await signIn(page.request)
    const short = await createSet(page, { duration: 20, name: 'Corta' })
    const long = await createSet(page, { name: 'Normal' })
    await page.goto('/')
    await page.getByRole('link', { name: /Corta/ }).click()
    await expect(title(page)).toHaveText('Corta')
    expect((await drawn(page, 5)).rects).toHaveLength(5)
    await page.goBack()
    await page.getByRole('link', { name: /Normal/ }).click()
    await expect(title(page)).toHaveText('Normal')
    expect((await drawn(page, 15)).rects).toHaveLength(15)
    expect([short, long]).toHaveLength(2)

    await page.evaluate(() => localStorage.setItem('setcraft.locale', 'en'))
    await page.reload()
    await expect(curve(page)).toHaveAccessibleName(/energy/i)
    await expect(curve(page)).not.toHaveAccessibleName(/energía|sin /i)
    await expect(page.locator('figure')).not.toContainText(/Barras|Línea|aviso|hueco/)
    await page.getByRole('button', { name: 'Rename', exact: true }).click()
    await expect(dialog(page)).toContainText('Name')
    await expect(dialog(page)).not.toContainText(/Nombre|Guardar|Cancelar/)
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Delete set', exact: true }).click()
    await expect(dialog(page)).toContainText('Normal')
    await expect(dialog(page)).not.toContainText(/Borrar|Cancelar|canciones/)
  })

  test('240 minutes on the narrowest screen: 60 positions, and no two marks overlap', async ({ page }) => {
    await signIn(page.request)
    const id = await createSet(page, { duration: 240 })
    await flatten(id)
    // Gaps side by side and jumps side by side: the tightest the marks can be.
    for (const index of [20, 21, 22]) await gap(id, index)
    for (const index of [31, 33, 35]) await change(id, index, 'bpm = 132')
    const all = await entries(page, id)
    expect(all).toHaveLength(60)
    const expected = all.map((e) => (e.type === 'gap' ? '?' : e.transition?.warnings.length ? '!' : ''))
    expect(expected.slice(31, 37)).toEqual(['!', '!', '!', '!', '!', '!'])

    if (test.info().project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 })
    await page.goto(`/sesiones/${id}`)
    expect((await drawn(page, 60)).rects).toHaveLength(60)
    expect(await marks(page)).toEqual(expected)
    await noOverflow(page)
    await shot(page, 'sesion-larga', test.info().project.name === 'mobile' ? [360] : [1280])
    await page.locator('figure').screenshot({ path: `${SHOTS}/sesion-larga-curva-${test.info().project.name}.png` })
    const overlaps = await page.locator('figure [data-curve="mark"]').evaluateAll((spans) => {
      const boxes = spans.flatMap((s, i) => {
        if (!s.textContent!.trim()) return []
        const range = document.createRange()
        range.selectNodeContents(s)
        const b = range.getBoundingClientRect()
        return [{ i, left: b.left, right: b.right }]
      })
      return boxes.slice(1).flatMap((b, k) => (b.left < boxes[k]!.right - 0.5 ? [`${boxes[k]!.i}-${b.i}: ${(boxes[k]!.right - b.left).toFixed(1)}px`] : []))
    })
    expect(overlaps).toEqual([])
  })
})

test.describe('criterion 2: renaming', () => {
  test('1 to 60 characters; the new name shows in the set and in the list; focus comes back', async ({ page }) => {
    await open(page)
    const patches: string[] = []
    page.on('request', (r) => r.method() === 'PATCH' && patches.push(r.url()))

    // Keyboard: open, leave without changing with Escape, Cancel and the close button.
    for (const leave of ['Escape', 'Cancelar', 'Cerrar']) {
      await renameButton(page).press('Enter')
      await expect(name(page)).toHaveValue('Viernes en casa')
      await name(page).fill('Descartado')
      if (leave === 'Escape') await page.keyboard.press('Escape')
      else await dialog(page).getByRole('button', { name: leave }).press('Enter')
      await expect(dialog(page)).toBeHidden()
      await expect(renameButton(page), `focus after ${leave}`).toBeFocused()
      await expect(title(page)).toHaveText('Viernes en casa')
    }

    await renameButton(page).click()
    await expect(name(page)).toHaveValue('Viernes en casa')
    await shot(page, 'dialogo-cambiar-nombre', widths())
    for (const bad of ['', '    ']) {
      await name(page).fill(bad)
      await name(page).press('Enter')
      await expect(dialog(page).getByText('Escribe entre 1 y 60 caracteres.')).toBeVisible()
      await expect(name(page)).toHaveAttribute('aria-invalid', 'true')
    }
    // Typed, not filled: 61 characters do not get in, or are refused.
    await name(page).fill('')
    await name(page).pressSequentially('x'.repeat(61))
    if ((await name(page).inputValue()).length > 60) await save(page).click()
    expect((await name(page).inputValue()).length > 60 ? patches.length : 0).toBe(0)
    expect(patches).toEqual([])

    for (const value of ['W', 'W'.repeat(60)]) {
      if (!(await dialog(page).isVisible())) await renameButton(page).click()
      await name(page).fill(`  ${value} `.trim())
      await name(page).press('Enter')
      await expect(dialog(page)).toBeHidden()
      await expect(title(page)).toHaveText(value)
      await expect(renameButton(page)).toBeFocused()
    }
    expect(patches).toHaveLength(2)
    await noOverflow(page)
    await page.reload()
    await expect(title(page)).toHaveText('W'.repeat(60))
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'W'.repeat(60), exact: true })).toBeVisible()
    await noOverflow(page)
  })

  test('the list already loaded shows the new name without reloading', async ({ page }) => {
    await signIn(page.request)
    await createSet(page)
    await page.goto('/')
    await page.getByRole('link', { name: /Viernes en casa/ }).click()
    await renameButton(page).click()
    await name(page).fill('Sábado fuera')
    await save(page).click()
    await expect(title(page)).toHaveText('Sábado fuera')
    await page.goBack()
    await expect(page.getByRole('heading', { name: 'Sábado fuera' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Viernes en casa' })).toHaveCount(0)
  })

  test('a failure keeps the dialog and the name typed; retrying works; a double submit sends one', async ({ page }) => {
    await open(page)
    const patches = await intercept(page, 'PATCH', (n) => (n === 1 ? 'fail' : 'go'))
    await renameButton(page).click()
    await name(page).fill('Otro nombre')
    await save(page).click()
    await expect(dialog(page).getByText('No se ha confirmado el cambio')).toBeVisible()
    await expect(name(page)).toHaveValue('Otro nombre')
    await expect(title(page)).toHaveText('Viernes en casa')

    // Closing and opening again starts clean.
    await page.keyboard.press('Escape')
    await expect(renameButton(page)).toBeFocused()
    await renameButton(page).click()
    await expect(dialog(page).getByText('No se ha confirmado el cambio')).toHaveCount(0)
    await name(page).fill('Otro nombre')
    await save(page).dblclick()
    await expect(dialog(page)).toBeHidden()
    await expect(title(page)).toHaveText('Otro nombre')
    expect(patches.count).toBe(2)
  })
})

test.describe('criterion 3: deleting', () => {
  test('asks first; every way of cancelling changes nothing and gives the focus back', async ({ page }) => {
    const id = await open(page)
    const deletes = await intercept(page, 'DELETE', () => 'go')
    for (const leave of ['Escape', 'Cancelar', 'Cerrar']) {
      await deleteButton(page).press('Enter')
      await expect(dialog(page)).toContainText('¿Borrar «Viernes en casa»?')
      await focusedSomewhere(page)
      if (leave === 'Cancelar') await shot(page, 'dialogo-borrar', widths())
      if (leave === 'Escape') await page.keyboard.press('Escape')
      else await dialog(page).getByRole('button', { name: leave }).press('Enter')
      await expect(dialog(page)).toBeHidden()
      await expect(deleteButton(page), `focus after ${leave}`).toBeFocused()
    }
    expect(deletes.count).toBe(0)
    expect(await count('sets')).toBe(1)
    await expect(page).toHaveURL(new RegExp(id))
  })

  test('removes the set, leaves the list right and the focus somewhere useful; the others stay', async ({ page }) => {
    await signIn(page.request)
    await createSet(page, { name: 'Se queda' })
    await createSet(page, { name: 'Se va' })
    await page.goto('/')
    await page.getByRole('link', { name: /Se va/ }).click()
    await expect(title(page)).toHaveText('Se va')
    const url = page.url()
    await deleteButton(page).press('Enter')
    await confirm(page).press('Enter')

    await expect(page).toHaveURL(`${WEB}/`)
    await expect(page.getByRole('heading', { name: 'Se queda' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Se va' })).toHaveCount(0)
    await expect(dialog(page)).toHaveCount(0)
    await focusedSomewhere(page)
    expect(await count('sets')).toBe(1)
    await page.goto(url)
    await expect(page.getByRole('alert')).toContainText('No encontramos esta sesión')
    await expect(deleteButton(page)).toHaveCount(0)
  })

  test('the last one leaves the empty list, and does not give back the quota', async ({ page }) => {
    await open(page)
    await deleteButton(page).click()
    await confirm(page).click()
    await expect(page.getByRole('heading', { name: 'Todavía no tienes sesiones' })).toBeVisible()
    await focusedSomewhere(page)
    expect(await count('set_tracks')).toBe(0)
    expect((await sql("select coalesce(sum(count), 0) as n from usage_counters where key like 'generation:%'")).map((r) => Number(r.n))).toEqual([1])
  })

  for (const what of ['fail', 'lost'] as const) {
    test(`a ${what === 'fail' ? 'failed' : 'unanswered'} deletion says so, and retrying ends with the set gone`, async ({ page }) => {
      await open(page)
      const deletes = await intercept(page, 'DELETE', (n) => (n === 1 ? what : 'go'))
      await deleteButton(page).click()
      await confirm(page).click()
      await expect(dialog(page).getByText('No se ha confirmado el borrado')).toBeVisible()
      expect(await count('sets')).toBe(what === 'fail' ? 1 : 0)
      await confirm(page).click()
      await expect(page).toHaveURL(`${WEB}/`)
      await expect(page.getByRole('heading', { name: 'Todavía no tienes sesiones' })).toBeVisible()
      expect(await count('sets')).toBe(0)
      expect(deletes.count).toBe(2)
    })
  }

  test('a double confirm sends one deletion', async ({ page }) => {
    await open(page)
    const deletes = await intercept(page, 'DELETE', () => 'go')
    await deleteButton(page).click()
    await confirm(page).dblclick()
    await expect(page).toHaveURL(`${WEB}/`)
    expect(deletes.count).toBe(1)
  })

  test('going back with the dialog open leaves no dialog and deletes nothing', async ({ page }) => {
    await signIn(page.request)
    await createSet(page)
    await page.goto('/')
    await page.getByRole('link', { name: /Viernes en casa/ }).click()
    await deleteButton(page).click()
    await expect(dialog(page)).toBeVisible()
    await page.goBack()
    await expect(page).toHaveURL(`${WEB}/`)
    await expect(page.getByRole('heading', { name: 'Viernes en casa', exact: true })).toBeVisible()
    await expect(dialog(page)).toHaveCount(0)
    expect(await count('sets')).toBe(1)
  })

  test("another person's set is 404 to read, rename and delete, and stays", async ({ page }) => {
    await signIn(page.request)
    const id = await createSet(page)
    const { code } = await invite(page.request)
    await page.context().clearCookies()
    await spotifyMode({ user: 'friend-id' })
    expect(await enter(page.request, code)).not.toContain('estado=')

    expect((await page.request.patch(`${WEB}/api/sets/${id}`, { headers: origin, data: { name: 'Mía' } })).status()).toBe(404)
    expect((await page.request.delete(`${WEB}/api/sets/${id}`, { headers: origin })).status()).toBe(404)
    await page.goto(`/sesiones/${id}`)
    await expect(page.getByRole('alert')).toContainText('No encontramos esta sesión')
    await expect(renameButton(page)).toHaveCount(0)
    await expect(deleteButton(page)).toHaveCount(0)
    expect((await sql('select name from sets')).map((r) => r.name)).toEqual(['Viernes en casa'])
  })
})

test('mockup screen: the set page', async ({ page }) => {
  await open(page)
  await expect(curve(page)).toBeVisible()
  await noOverflow(page)
  await shot(page, 'sesion-normal', widths())
})

test('the production build violates no Content Security Policy, on the list and on the set', async ({ page }) => {
  await signIn(page.request)
  const id = await createSet(page)
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Viernes en casa' })).toBeVisible()
  expect.soft(problems, 'on the list').toEqual([])
  await page.goto(`/sesiones/${id}`)
  await expect(curve(page)).toBeVisible()
  expect(problems, 'on the set page').toEqual([])
})

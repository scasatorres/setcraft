// Acceptance criteria of slice 3d (tuning a set), in the browser on mobile and desktop.
import type { Locator, Page } from '@playwright/test'
import { RECCOBEATS, WEB } from './env'
import { closeControl, count, expect, openControl, origin, signIn, sql, test } from './helpers'

const SHOTS = process.env.SHOTS_DIR ?? 'e2e/.screens'

async function catalog(down: boolean) {
  expect((await fetch(`${RECCOBEATS}/_mode`, { method: 'POST', body: JSON.stringify({ down }) })).ok).toBe(true)
}

/** Each test collects CSP violations and page errors, and ends with none. */
let problems: string[] = []
test.beforeEach(async ({ page }) => {
  await sql('delete from sets')
  await catalog(false)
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
test.afterAll(() => catalog(false))

const PHASES = ['Calentamiento', 'Subida', 'Reconocibles', 'Pico', 'Cierre']
const submit = (page: Page) => page.getByRole('button', { name: 'Crear sesión', exact: true })
const duration = (page: Page) => page.getByLabel('Duración (min)')
const perTrack = (page: Page) => page.getByLabel('Minutos por canción')
// The input: on a phone its sheet is named the same.
const bpm = (page: Page) => page.getByLabel('BPM central', { exact: true }).and(page.locator('input'))
const popularity = (page: Page) => page.getByRole('slider', { name: 'Popularidad', exact: true, includeHidden: true })
const repeated = (page: Page) => page.getByRole('switch', { name: /Permitir canciones repetidas/, includeHidden: true })
// By its data attribute: a desktop hides all but the open one, and the column of phases has its own items.
const phase = (page: Page, name: string) =>
  page.locator('li[data-phase]').filter({ has: page.getByRole('heading', { name, exact: true, includeHidden: true }) })
const share = (item: Locator) => item.getByLabel('Parte de la sesión (%)')
const range = (item: Locator) => item.getByLabel('BPM de la fase')
const phasePopularity = (item: Locator) => item.getByRole('slider', { name: 'Popularidad de la fase', includeHidden: true })
/** The phase among the others: its name says its share, BPM and popularity. */
const part = async (item: Locator) => item.page().locator(`[data-tape="${await item.getAttribute('data-phase')}"]`)
/** Creating is under the sheet of a narrow screen. */
async function submitSet(page: Page, options?: { force: boolean }) {
  await closeControl(page)
  await submit(page).click(options)
}
/** Puts the fields of a phase on screen. */
async function open(item: Locator) {
  await openControl(item.page(), (await item.getAttribute('data-phase'))!)
  await expect(range(item)).toBeVisible()
}
const remove = (page: Page, name: string) =>
  page.getByRole('button', { name: `Quitar la fase ${name}`, includeHidden: true })
/** A desktop shows the button of a phase with the phase open. */
async function removePhase(page: Page, name: string) {
  await openControl(page, (await phase(page, name).getAttribute('data-phase'))!)
  await remove(page, name).click()
}
/** Opens the control and writes in it. */
async function set(page: Page, control: string, field: Locator, value: string) {
  await openControl(page, control)
  await field.fill(value)
}

async function openCreate(page: Page, query = '') {
  await signIn(page.request)
  await page.goto(`/crear${query}`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Crear sesión')
  // The artists, on screen: open their control on a desktop, and leave the first one open again.
  await openControl(page, 'artists')
  await expect(page.getByRole('button', { name: /^Quitar a / }).first()).toBeVisible()
  await openControl(page, 'duration')
}

function posts(page: Page) {
  const bodies: Record<string, unknown>[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/sets') bodies.push(r.postDataJSON())
  })
  return bodies
}

async function noOverflow(page: Page) {
  const over = await page.evaluate(() => {
    const width = document.documentElement.clientWidth
    const all = [...document.querySelectorAll<HTMLElement>('main *')]
    const outside = all
      .filter((el) => !el.closest('.sr-only') && el.getBoundingClientRect().right > width + 1)
      .map((el) => `${el.tagName} ${el.textContent?.slice(0, 30)}`)
    const clipped = all
      .filter((el) => getComputedStyle(el).textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth)
      .map((el) => el.textContent?.slice(0, 30))
    return { page: document.documentElement.scrollWidth - width, outside: outside.slice(0, 5), clipped }
  })
  expect(over).toEqual({ page: 0, outside: [], clipped: [] })
}

async function shot(page: Page, name: string) {
  if (test.info().project.name !== 'desktop') return
  const size = page.viewportSize()!
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await noOverflow(page)
    await page.screenshot({ path: `${SHOTS}/${name}-${width}.png`, fullPage: true, animations: 'disabled' })
  }
  await page.setViewportSize(size)
}

/** Every setting of the screen, changed from its default. */
async function tune(page: Page) {
  await set(page, 'duration', duration(page), '90')
  await set(page, 'duration', perTrack(page), '5')
  await set(page, 'bpm', bpm(page), '124')
  await set(page, 'popularity', popularity(page), '70')
  await repeated(page).check()
  await removePhase(page, 'Reconocibles')
  const shares = { Calentamiento: '40', Subida: '20', Pico: '30', Cierre: '10' }
  for (const [name, value] of Object.entries(shares)) {
    await open(phase(page, name))
    await share(phase(page, name)).fill(value)
  }
  await open(phase(page, 'Subida'))
  await range(phase(page, 'Subida')).fill('122 a 125')
  await open(phase(page, 'Pico'))
  await phasePopularity(phase(page, 'Pico')).fill('15')
}
const tuned = {
  profile: 'house', duration: 90, bpm: 124, popularity: 70, trackMinutes: 5, allowRepeated: true,
  phases: [
    { key: 'warm', share: 40 },
    { key: 'rise', share: 20, bpm: { from: 122, to: 125 } },
    { key: 'peak', share: 30, popularity: 15 },
    { key: 'close', share: 10 },
  ],
}

async function expectTuned(page: Page) {
  await expect(duration(page)).toHaveValue('90')
  await expect(bpm(page)).toHaveValue('124')
  await expect(perTrack(page)).toHaveValue('5')
  await expect(popularity(page)).toHaveValue('70')
  await expect(repeated(page)).toBeChecked()
  await expect(remove(page, 'Reconocibles')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Recuperar Reconocibles' })).toBeVisible()
  await expect(share(phase(page, 'Calentamiento'))).toHaveValue('40')
  await expect(share(phase(page, 'Subida'))).toHaveValue('20')
  await expect(share(phase(page, 'Pico'))).toHaveValue('30')
  await expect(share(phase(page, 'Cierre'))).toHaveValue('10')
  await expect(range(phase(page, 'Subida'))).toHaveValue(/^122( a |-)125$/)
  await open(phase(page, 'Pico'))
  await expect(phasePopularity(phase(page, 'Pico'))).toHaveValue('15')
}

async function detail(page: Page) {
  await expect(page).toHaveURL(/\/sesiones\/[0-9a-f-]{36}$/)
  const id = page.url().split('/').at(-1)!
  return (await (await page.request.get(`${WEB}/api/sets/${id}`)).json()) as {
    duration: number; bpm: number; trackMinutes: number
    phases: { key: string; bpmFrom: number; bpmTo: number; entries: unknown[] }[]
  }
}

async function expectTunedSet(page: Page) {
  const set = await detail(page)
  expect([set.duration, set.bpm, set.trackMinutes]).toEqual([90, 124, 5])
  expect(set.phases.map((p) => p.key)).toEqual(['warm', 'rise', 'peak', 'close'])
  // 18 songs at 40 / 20 / 30 / 10 %.
  expect(set.phases.map((p) => p.entries.length)).toEqual([7, 4, 5, 2])
  expect([set.phases[1]!.bpmFrom, set.phases[1]!.bpmTo]).toEqual([122, 125])
}

test('default screen', async ({ page }) => {
  await openCreate(page)
  for (const name of PHASES) {
    await openControl(page, (await phase(page, name).getAttribute('data-phase'))!)
    await expect(phase(page, name)).toBeVisible()
  }
  await expect(perTrack(page)).toHaveValue('4')
  await expect(popularity(page)).toHaveValue('50')
  await expect(repeated(page)).not.toBeChecked()
  await noOverflow(page)
  await shot(page, 'crear-defecto')
})

test('1: removing phases by keyboard spreads their time, can be undone, and the last one stays', async ({ page }) => {
  await openCreate(page)
  await openControl(page, 'known')
  await remove(page, 'Reconocibles').focus()
  await page.keyboard.press('Enter')
  await expect(phase(page, 'Reconocibles')).toHaveCount(0)
  // Before any sheet is opened or closed, which would move the focus by itself.
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName), 'focus is not lost').not.toBe('BODY')
  for (const [name, minutes, percent] of [['Calentamiento', 15, 25], ['Subida', 15, 25], ['Pico', 23, 38], ['Cierre', 7, 12]] as const) {
    await openControl(page, (await phase(page, name).getAttribute('data-phase'))!)
    await expect(phase(page, name).getByText(`${minutes} min`, { exact: true })).toBeVisible()
    await expect(await part(phase(page, name))).toHaveAccessibleName(new RegExp(`${percent} % de la sesión`))
  }
  await expect(page.getByText('Has quitado Reconocibles. Su tiempo se reparte entre las demás.')).toBeVisible()
  expect(await page.evaluate(() => document.activeElement?.tagName), 'focus is not lost').not.toBe('BODY')
  await open(phase(page, 'Subida'))
  await noOverflow(page)
  await shot(page, 'crear-ajuste')

  await closeControl(page)
  await page.getByRole('button', { name: 'Recuperar Reconocibles' }).focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName), 'focus is not lost').not.toBe('BODY')
  await openControl(page, 'known')
  await expect(phase(page, 'Reconocibles').getByText('12 min', { exact: true })).toBeVisible()
  await expect(await part(phase(page, 'Pico'))).toHaveAccessibleName(/30 % de la sesión/)
  await closeControl(page)
  expect(await page.evaluate(() => document.activeElement?.tagName), 'focus is not lost').not.toBe('BODY')

  for (const name of PHASES.slice(0, 4)) await removePhase(page, name)
  await openControl(page, 'close')
  await expect(phase(page, 'Cierre').getByText('60 min', { exact: true })).toBeVisible()
  // The last one: pressing its button, if it has one, leaves it there.
  if (await remove(page, 'Cierre').count()) await remove(page, 'Cierre').click({ force: true })
  await expect(phase(page, 'Cierre')).toBeVisible()
  await expect(page.getByText('La última fase no se puede quitar.')).toBeVisible()
  await noOverflow(page)
  await submitSet(page)
  const set = await detail(page)
  expect(set.phases.map((p) => [p.key, p.entries.length])).toEqual([['close', 15]])
})

test('2 and failed creation: the settings survive two kinds of failure and reach the set', async ({ page }) => {
  await openCreate(page)
  const bodies = posts(page)
  await tune(page)
  let cut = true
  await page.route('**/api/sets', (route) =>
    route.request().method() === 'POST' && cut ? route.fulfill({ status: 500, body: '' }) : route.fallback())
  await submitSet(page)
  await expect(page.getByText('Algo ha fallado. Tus ajustes siguen aquí.')).toBeVisible()
  await expectTuned(page)
  cut = false
  await catalog(true)
  await submitSet(page)
  await expect(page.getByText('El catálogo de canciones no responde. Tus ajustes siguen aquí.')).toBeVisible()
  await expectTuned(page)
  expect(await count('sets')).toBe(0)
  await catalog(false)
  await submitSet(page)
  await expectTunedSet(page)
  expect(bodies).toHaveLength(3)
  for (const body of bodies) expect(body).toMatchObject(tuned)
})

test('2: invalid values are explained next to their field and nothing is sent', async ({ page }) => {
  await openCreate(page)
  const bodies = posts(page)
  const explained = async (field: Locator, value: string, message: RegExp) => {
    const control = await field.evaluate((el) => el.closest('[data-editor]')!.getAttribute('data-editor')!)
    await openControl(page, control)
    const before = await field.inputValue()
    await field.fill(value)
    await expect(field, value).toHaveAttribute('aria-invalid', 'true')
    await expect(field, value).toHaveAccessibleDescription(message)
    await submitSet(page, { force: true })
    await expect(field, value).toBeVisible()
    await field.fill(before)
    await expect(field, value).not.toHaveAttribute('aria-invalid', 'true')
  }
  for (const value of ['1', '11', '', 'abc']) await explained(perTrack(page), value, /Entre 2 y 10 minutos\./)
  for (const value of ['19', '241']) await explained(duration(page), value, /Entre 20 y 240 minutos\./)
  await explained(bpm(page), '181', /Entre 80 y 180 BPM\./)

  const warm = phase(page, 'Calentamiento')
  await open(warm)
  for (const value of ['0', '101', '20.5', '', 'abc']) {
    await explained(share(warm), value, /Un número entero entre 1 y 100\./)
  }
  for (const value of ['abc', '60 a 120', '120 a 191', '', '-1 a 120']) {
    await explained(range(warm), value, /Escríbelo como «121 a 123», entre 70 y 190\./)
  }
  expect(bodies).toEqual([])

  // Shares that do not add up, with the phase closed again.
  await share(warm).fill('30')
  // Closed by opening another control.
  await openControl(page, 'duration')
  await expect(share(warm)).toBeHidden()
  await submitSet(page, { force: true })
  await expect(page.getByText('Las partes suman 110 %. Deben sumar 100 %.').filter({ visible: true }).first()).toBeVisible()
  await open(warm)
  await range(warm).fill('abc')
  await noOverflow(page)
  await shot(page, 'crear-invalido')
  expect(bodies).toEqual([])
  await expect(page).toHaveURL(/\/crear$/)
})

test('2: songs that do not reach one per phase are explained at minutes per song', async ({ page }) => {
  await openCreate(page)
  const bodies = posts(page)
  await duration(page).fill('20')
  await perTrack(page).fill('10')
  await expect(perTrack(page)).toHaveAccessibleDescription(/No da para una canción en cada una de las 5 fases/)
  await submitSet(page, { force: true })
  expect(bodies).toEqual([])
  // Removing phases until there is room for each one lets it be created.
  for (const name of PHASES.slice(0, 3)) await removePhase(page, name)
  await openControl(page, 'duration')
  await expect(perTrack(page)).not.toHaveAttribute('aria-invalid', 'true')
  await submitSet(page)
  expect((await detail(page)).phases.map((p) => p.entries.length)).toEqual([1, 1])
})

test('techno, and the English screen', async ({ page }) => {
  await openCreate(page)
  await openControl(page, 'profile')
  await page.getByLabel('Techno', { exact: true }).check()
  await expect(phase(page, 'Reconocibles')).toHaveCount(0)
  await openControl(page, 'peak')
  await expect(phase(page, 'Pico').getByText('30 min', { exact: true })).toBeVisible()
  await expect(page.getByText('El pico incluye un respiro a mitad.')).toBeVisible()
  await noOverflow(page)
  await shot(page, 'crear-techno')

  await page.evaluate(() => localStorage.setItem('setcraft.locale', 'en'))
  await page.reload()
  await openControl(page, 'duration')
  await expect(page.getByLabel('Minutes per song')).toBeVisible()
  await openControl(page, 'popularity')
  await expect(page.getByRole('slider', { name: 'Popularity', exact: true })).toBeVisible()
  await openControl(page, 'known')
  await page.getByRole('button', { name: 'Remove the Familiar phase' }).click()
  await expect(page.getByText('You removed Familiar. Its time is shared among the others.')).toBeVisible()
  const warm = page.locator('li[data-phase="warm"]')
  await openControl(page, 'warm')
  await expect(warm.getByLabel('Phase BPM')).toHaveValue('121 to 123')
  await warm.getByLabel('Share of the set (%)').fill('0')
  await expect(warm.getByLabel('Share of the set (%)')).toHaveAccessibleDescription(/A whole number between 1 and 100\./)
  // Each control and phase open in turn: a desktop only shows the open one.
  for (const control of ['duration', 'profile', 'bpm', 'artists', 'popularity', 'warm', 'rise', 'peak', 'close']) {
    await openControl(page, control)
    const form = page.locator('form')
    const names = await form.locator('[aria-label]').evaluateAll((all) =>
      all.filter((el) => el.checkVisibility()).map((el) => el.getAttribute('aria-label')))
    expect(`${await form.innerText()} ${names.join(' ')}`, control)
      .not.toMatch(/Quitar|Ajustar|Popularidad|Minutos|conocidas|Permitir|Fases|sesión/)
  }
  await noOverflow(page)
  if (test.info().project.name === 'mobile') {
    await page.setViewportSize({ width: 375, height: 800 })
    await noOverflow(page)
    await page.screenshot({ path: `${SHOTS}/crear-en-movil-375.png`, fullPage: true })
  }
})

test('2: "Cambiar ajustes" from a gap carries every setting to a new set', async ({ page }) => {
  await signIn(page.request)
  const settings = {
    popularity: 70, trackMinutes: 5, allowRepeated: true,
    phases: [
      { key: 'warm', share: 40 },
      { key: 'rise', share: 20, bpm: { from: 122, to: 125 } },
      { key: 'peak', share: 30, popularity: 15 },
      // No track of the catalog is this slow: a gap is certain.
      { key: 'close', share: 10, bpm: { from: 70, to: 70 } },
    ],
  }
  // A first set loads the catalog; its tracks without BPM would fill the gap.
  const create = (data: object) =>
    page.request.post(`${WEB}/api/sets`, { headers: origin, data: { profile: 'house', duration: 90, bpm: 124, ...data } })
  expect((await create({ name: 'Carga' })).status()).toBe(201)
  await sql('delete from sets; update tracks set bpm = 124 where bpm is null')
  const response = await page.request.post(`${WEB}/api/sets`, {
    headers: origin, data: { profile: 'house', duration: 90, bpm: 124, name: 'Con hueco', ...settings },
  })
  expect(response.status(), await response.text()).toBe(201)
  await page.goto(`/sesiones/${((await response.json()) as { id: string }).id}`)
  // The gap is in the last phase, which starts closed.
  await page.locator('[data-phase-head]').last().click()
  await page.getByRole('link', { name: 'Cambiar ajustes' }).first().click()
  await expect(page).toHaveURL(/\/crear\?/)
  await expectTuned(page)
  await open(phase(page, 'Cierre'))
  await expect(range(phase(page, 'Cierre'))).toHaveValue(/^70( a |-)70$/)
  const bodies = posts(page)
  await submitSet(page)
  await expectTunedSet(page)
  expect(bodies[0]).toMatchObject({ profile: 'house', duration: 90, bpm: 124, ...settings })
})

test('a carried BPM range is written as the screen writes it, in es and en', async ({ page }) => {
  const settings = encodeURIComponent(JSON.stringify({ phases: [{ key: 'warm', bpm: { from: 119, to: 122 } }] }))
  await openCreate(page, `?settings=${settings}`)
  await open(phase(page, 'Calentamiento'))
  await expect(await part(phase(page, 'Calentamiento'))).toHaveAccessibleName(/119 a 122 BPM/)
  await expect(range(phase(page, 'Calentamiento'))).toHaveValue('119 a 122')
  await page.evaluate(() => localStorage.setItem('setcraft.locale', 'en'))
  await page.reload()
  const warm = page.locator('li[data-phase="warm"]')
  await openControl(page, 'warm')
  await expect(warm.getByLabel('Phase BPM')).toHaveValue('119 to 122')
})

const hostile: [string, string][] = [
  ['not JSON', 'nope{'],
  ['null', 'null'],
  ['a number', '42'],
  ['an array', '[1,2]'],
  ['a string', '"x"'],
  ['phases not a list', '{"phases":"warm"}'],
  ['no phases', '{"phases":[]}'],
  ['null phases', '{"phases":[null,null]}'],
  ['unknown phase', '{"phases":[{"key":"drop"}]}'],
  ['phase twice', '{"phases":[{"key":"warm"},{"key":"warm"}]}'],
  ['out of range', '{"popularity":1e9,"trackMinutes":-3,"allowRepeated":"yes"}'],
  ['markup', '{"phases":[{"key":"warm","share":"<img src=x onerror=alert(1)>","bpm":{"from":"<script>","to":1}}]}'],
  ['prototype', '{"__proto__":{"popularity":1},"constructor":{"prototype":{"x":1}}}'],
  ['wrong shapes', '{"phases":[{"key":"warm","bpm":null,"popularity":{},"share":[]}]}'],
  ['deep', `${'['.repeat(500)}${']'.repeat(500)}`],
]

test('?settings= malformed or hostile leaves a screen that works', async ({ page }) => {
  // Eighteen loads, each opening every phase; a phone opens and closes a sheet for each.
  test.slow()
  await openCreate(page)
  let dialogs = 0
  page.on('dialog', (d) => { dialogs++; void d.dismiss() })
  const queries = [
    ...hostile.map(([name, value]) => [name, `?settings=${encodeURIComponent(value)}`]),
    ['twice', '?settings=%7B%7D&settings=%7B%7D'],
    ['empty', '?settings='],
    ['bad escape', '?settings=%E0%A4%A'],
  ]
  for (const [name, query] of queries) {
    await page.goto(`/crear${query}`)
    await expect(page.getByRole('heading', { level: 1 }), name).toHaveText('Crear sesión')
    await expect(popularity(page), name).toHaveValue('50')
    await expect(perTrack(page), name).toHaveValue('4')
    await expect(repeated(page), name).not.toBeChecked()
    for (const p of PHASES) {
      await openControl(page, (await phase(page, p).getAttribute('data-phase'))!)
      await expect(phase(page, p), `${name}: ${p}`).toBeVisible()
    }
    await expect(page.locator('[aria-invalid="true"]'), name).toHaveCount(0)
    expect(problems, name).toEqual([])
  }
  expect(dialogs).toBe(0)
  await submitSet(page)
  expect((await detail(page)).phases).toHaveLength(5)
})

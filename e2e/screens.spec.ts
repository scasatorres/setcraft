// Screenshots to compare with the approved mockup (docs/design/mvp/). Not published.
import type { Page } from '@playwright/test'
import { WEB_WITHOUT_SPOTIFY } from './env'
import { expect, signIn, spotifyMode, sql, test } from './helpers'
import { enter, invite, ownerApi } from './invitations'

test.beforeEach(() => {
  test.skip(test.info().project.name !== 'desktop', 'both widths are set by hand: once is enough')
})

async function shot(page: Page, name: string) {
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await page.screenshot({ path: `e2e/.screens/${name}-${width}.png`, fullPage: true, animations: 'disabled' })
  }
}
const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()

test('access screen and its states', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Entrar con Spotify' })).toBeVisible()
  await shot(page, 'acceso-normal')

  const states = {
    'sin-invitacion': 'Necesitas una invitación',
    'sin-alta': 'Spotify todavía no admite tu cuenta',
    denegado: 'No diste permiso en Spotify',
    intentos: 'Demasiados intentos',
    'no-disponible': 'No se puede entrar ahora',
    expirado: 'Tu acceso ha caducado',
    borrado: 'Datos borrados',
  }
  for (const [state, text] of Object.entries(states)) {
    // Reached the way a user reaches each one.
    await sql('delete from invitations; delete from users; delete from usage_counters')
    await spotifyMode(
      state === 'sin-invitacion' ? { user: 'stranger-id' }
      : state === 'sin-alta' ? { profileStatus: 403 }
      : state === 'denegado' ? { deny: true }
      : {},
    )
    await page.context().clearCookies()
    if (state === 'no-disponible') {
      await page.goto(`${WEB_WITHOUT_SPOTIFY}/`)
    } else if (state === 'expirado' || state === 'borrado') {
      await signIn(page.request)
      await page.goto('/cuenta')
      if (state === 'expirado') {
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cuenta')
        await sql("update web_sessions set expires_at = now() - interval '1 second'")
        await page.reload()
      } else {
        await click(page, 'Desconectar y borrar mis datos')
        await page.getByRole('checkbox').check()
        await click(page, 'Borrar mis datos')
      }
    } else {
      await page.goto('/entrar')
      if (state === 'intentos') {
        for (let i = 0; i < 10; i++) {
          await page.request.post('/api/auth/login', { headers: { origin: 'http://127.0.0.1:4173' } })
        }
      }
      await click(page, 'Entrar con Spotify')
    }
    await expect(page.getByText(text)).toBeVisible()
    await shot(page, `acceso-${state}`)
  }
})

test('empty sets, account and delete dialog', async ({ page }) => {
  await signIn(page.request)
  await page.goto('/')
  await expect(page.getByText('Todavía no tienes sesiones')).toBeVisible()
  await shot(page, 'sesiones-vacia')
  await page.goto('/cuenta')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cuenta')
  await shot(page, 'cuenta-normal')
  await click(page, 'Desconectar y borrar mis datos')
  await expect(page.getByRole('dialog')).toBeVisible()
  await shot(page, 'cuenta-borrar')
})

test('withdrawing an access, with full seats', async ({ page, browser }) => {
  // Three people and two pending, as the "completo" state of the mockup.
  const owner = await ownerApi()
  for (const [user, label] of [['one', 'Marta del curro'], ['two', 'Sergio B2B'], ['three', 'Iván, piso de arriba']]) {
    const context = await browser.newContext()
    await spotifyMode({ user })
    await enter(context.request, (await invite(owner, label)).code)
    await context.close()
  }
  for (const label of ['Lucía del barrio', 'Rafa vinilos']) await invite(owner, label)
  await spotifyMode()
  await signIn(page.request)
  await page.goto('/invitaciones')
  await expect(page.getByText('5 de 5 plazas ocupadas')).toBeVisible()
  await shot(page, 'invitaciones-completo')
  const open = () => page.getByRole('button', { name: 'Retirar acceso a «Marta del curro»' }).click()
  await open()
  await expect(page.getByRole('dialog')).toBeVisible()
  await shot(page, 'invitaciones-retirar')
  await click(page, 'Retirar y borrar datos')
  await expect(page.getByRole('status').filter({ hasText: 'retirado' })).toBeVisible()
  await shot(page, 'invitaciones-retirada')
  await page.reload()
  await expect(page.getByText('4 de 5 plazas ocupadas')).toBeVisible()
  await shot(page, 'invitaciones-lista')
})

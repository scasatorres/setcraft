import { defineConfig, devices } from '@playwright/test'

// Runs against the production build: the bundled API function and the built web.
// Own ports, so a running `pnpm dev` does not get in the way.
const env = { PORT: '3100' }

export default defineConfig({
  testDir: 'e2e',
  forbidOnly: !!process.env.CI,
  retries: 0,
  use: { baseURL: 'http://127.0.0.1:4173', locale: 'es-ES', trace: 'retain-on-failure' },
  projects: [
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
  ],
  webServer: [
    { command: 'node scripts/serve-function.mjs', url: 'http://127.0.0.1:3100/api/health', env },
    { command: 'pnpm --filter @setcraft/web preview', url: 'http://127.0.0.1:4173', env },
  ],
})

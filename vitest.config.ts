import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  // The router of the web imports its screens.
  plugins: [vue()],
  test: {
    include: ['{apps,packages}/*/test/**/*.test.ts', 'eslint-rules/*.test.ts', 'scripts/*.test.ts'],
  },
})

import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'
import { securityHeaders } from '../../security-headers.mjs'

// 127.0.0.1 and not localhost: Spotify will require it for the login redirect.
const server = {
  host: '127.0.0.1',
  strictPort: true,
  proxy: { '/api': `http://127.0.0.1:${process.env.PORT || 3000}` },
}

export default defineConfig({
  plugins: [vue(), tailwindcss()],
  server,
  preview: { ...server, headers: securityHeaders },
})

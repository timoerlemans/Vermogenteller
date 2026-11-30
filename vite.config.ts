import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  // Hash routes stay in the browser. Missing assets should return a 404.
  appType: 'mpa',
  // In ontwikkeling draait de API via `npm run dev:api` op poort 8787.
  server: { proxy: { '/api': 'http://localhost:8787' } },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/')) {
            return /\/node_modules\/(react|react-dom|scheduler)\//.test(id) ? 'react' : 'charts'
          }
        },
      },
    },
  },
})

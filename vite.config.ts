import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  // Hash routes stay in the browser. Missing assets should return a 404.
  appType: 'mpa',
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

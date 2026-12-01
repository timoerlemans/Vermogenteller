import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  // Hash routes stay in the browser. Missing assets should return a 404.
  appType: 'mpa',
  // In development the API runs on port 8787 via `npm run dev:api`.
  server: { proxy: { '/api': 'http://localhost:8787' } },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/')) {
            return /\/node_modules\/(react|react-dom|scheduler)\//.test(id) ? 'react' : 'charts';
          }
        },
      },
    },
  },
});

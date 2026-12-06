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
        // React gets its own chunk; the chart library follows the lazily loaded overview into its chunk.
        manualChunks(id) {
          if (/\/node_modules\/(react|react-dom|scheduler)\//.test(id)) {
            return 'react';
          }
        },
      },
    },
  },
});

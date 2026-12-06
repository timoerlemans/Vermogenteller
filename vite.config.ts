import { defineConfig } from 'vite';
import { shellPlugin } from './scripts/shellPlugin.ts';

export default defineConfig({
  base: './',
  // The production build adds the service worker of the app shell (src/sw.ts).
  plugins: [shellPlugin()],
  // Hash routes stay in the browser. Missing assets should return a 404.
  appType: 'mpa',
  // In development the API runs on port 8787 via `npm run dev:api`.
  server: { proxy: { '/api': 'http://localhost:8787' } },
  build: {
    // The browser coverage of the e2e tests maps the built files back to src/ (e2e/coverageReport.ts).
    sourcemap: process.env.COVERAGE === '1',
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

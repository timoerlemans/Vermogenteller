// A Vite plugin for the production build: it bundles the service worker (src/sw.ts) into sw.js, with the list of files
// of the app shell and a version that changes with any of them, and writes that version into index.html.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { build, type Plugin } from 'vite';
import { publicShellFiles, shellFiles } from '../src/shell/policy.ts';

const marker = '__APP_VERSION__';

export function shellPlugin(): Plugin {
  let publicDir = '';
  return {
    name: 'vermogenteller-shell',
    apply: 'build',
    configResolved(config) {
      publicDir = config.publicDir;
    },
    // After Vite's own plugins, which emit index.html in this same hook.
    generateBundle: { order: 'post', async handler(_options, bundle) {
      const built = Object.keys(bundle);
      // The version is a hash of everything the shell holds, so a change to any file gives a new cache.
      const hash = createHash('sha256');
      for (const file of [...built].sort()) {
        const item = bundle[file];
        hash.update(file).update(item.type === 'chunk' ? item.code : item.source);
      }
      for (const file of [...publicShellFiles, '_headers']) {
        hash.update(file).update(readFileSync(`${publicDir}/${file}`));
      }
      // The sources of the service worker itself; the page still holds the marker at this point.
      for (const source of ['../src/sw.ts', '../src/shell/policy.ts']) {
        hash.update(readFileSync(new URL(source, import.meta.url)));
      }
      const version = hash.digest('hex').slice(0, 12);

      const page = bundle['index.html'];
      if (page?.type !== 'asset' || typeof page.source !== 'string' || !page.source.includes(marker)) {
        throw new Error(`index.html mist de markering ${marker}.`);
      }
      page.source = page.source.replace(marker, version);

      // The service worker is a classic script of its own, without imports, so every browser can run it.
      const output = await build({
        configFile: false, publicDir: false, logLevel: 'warn',
        define: { __VERMOGENTELLER_SHELL__: JSON.stringify({ version, files: shellFiles(built) }) },
        build: {
          write: false, emptyOutDir: false, minify: true,
          lib: { entry: new URL('../src/sw.ts', import.meta.url).pathname, formats: ['iife'], name: 'shell', fileName: () => 'sw.js' },
        },
      });
      // Without watch, build returns the output of the one bundle.
      const result = Array.isArray(output) ? output[0] : output;
      if (!('output' in result)) {
        throw new Error('De service worker is niet gebouwd.');
      }
      const chunk = result.output[0];
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: chunk.code });
    } },
  };
}

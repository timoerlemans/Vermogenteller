import { test, expect } from '@playwright/test';
import { savings, seed } from './ledger.ts';

test.describe('als geïnstalleerde app', () => {
  test.use({ serviceWorkers: 'allow' });

  test('bewaart de service worker alleen de app, en opent die zonder verbinding', async ({ page, context, request }) => {
    await seed(request, savings());
    await page.goto('/#overzicht');
    await expect(page.getByRole('region', { name: 'Vermogen in cijfers' })).toBeVisible();
    // The first install takes over the open page.
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    const { version, keys, urls } = await page.evaluate(async () => {
      const keys = await caches.keys();
      const urls = (await Promise.all(keys.map(async key => (await (await caches.open(key)).keys()).map(item => new URL(item.url).pathname)))).flat();
      return { version: document.querySelector<HTMLMetaElement>('meta[name="app-version"]')!.content, keys, urls };
    });
    expect(version).toMatch(/^[0-9a-f]{12}$/);
    expect(keys).toEqual([`vermogenteller-shell-${version}`]);
    expect(urls).toContain('/');
    expect(urls).toContain('/manifest.webmanifest');
    expect(urls.some(url => url.startsWith('/assets/') && url.endsWith('.js'))).toBe(true);
    expect(urls.filter(url => url.startsWith('/api/'))).toEqual([]);
    // The open page compares this answer with its own version to offer a reload after an update.
    expect(await page.evaluate(() => new Promise(resolve => {
      const channel = new MessageChannel();
      channel.port1.onmessage = event => resolve(event.data);
      navigator.serviceWorker.controller!.postMessage('version', [channel.port2]);
    }))).toBe(version);
    await expect(page.getByText('Nieuwe versie beschikbaar')).toHaveCount(0);

    // Without a connection the app still opens, and says that the ledger cannot be loaded.
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole('alert')).toHaveText('Geen verbinding. Controleer je internet en probeer het opnieuw.');
    await expect(page.getByRole('button', { name: 'Opnieuw proberen' })).toBeVisible();
    await context.setOffline(false);
    await page.getByRole('button', { name: 'Opnieuw proberen' }).click();
    await expect(page.getByRole('region', { name: 'Vermogen in cijfers' })).toBeVisible();
  });
});

test('na een update zegt de app één keer dat hij is bijgewerkt, bij de eerste keer niet', async ({ page, request }) => {
  await seed(request, savings());
  await page.goto('/#overzicht');
  await expect(page.getByRole('region', { name: 'Vermogen in cijfers' })).toBeVisible();
  await expect(page.getByText('Vermogenteller is bijgewerkt.')).toHaveCount(0);
  await page.evaluate(() => localStorage.setItem('vermogenteller:version', 'oudeversie12'));
  await page.reload();
  await expect(page.getByText('Vermogenteller is bijgewerkt.')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('region', { name: 'Vermogen in cijfers' })).toBeVisible();
  await expect(page.getByText('Vermogenteller is bijgewerkt.')).toHaveCount(0);
});

test('het manifest maakt de app installeerbaar, en de pagina en de service worker worden steeds gecontroleerd', async ({ request }) => {
  const manifest = await (await request.get('/manifest.webmanifest')).json() as { icons: { purpose: string; sizes: string }[]; shortcuts: { url: string }[] };
  expect(manifest.icons.filter(icon => icon.purpose === 'maskable').map(icon => icon.sizes)).toEqual(['192x192', '512x512']);
  expect(manifest.shortcuts.map(shortcut => shortcut.url)).toEqual(['./#overzicht', './#bezittingen']);
  for (const path of ['/', '/sw.js']) {
    expect((await request.get(path)).headers()['cache-control']).toBe('no-cache');
  }
  expect((await request.get('/apple-touch-icon.png')).headers()['content-type']).toBe('image/png');
});

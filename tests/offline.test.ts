import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { runInNewContext } from 'node:vm'

test('een open pagina blijft na een update haar eigen versie van de app laden', async () => {
  const root = mkdtempSync(join(tmpdir(), 'vermogenteller-offline-'))
  try {
    mkdirSync(join(root, 'scripts'))
    copyFileSync(new URL('../scripts/offline.mjs', import.meta.url), join(root, 'scripts/offline.mjs'))
    mkdirSync(join(root, 'dist'))
    const scope = 'http://localhost:4173/'
    const stored = new Map<string, Map<string, string>>()
    const network = new Map<string, string>()
    function download(url: string) {
      const content = network.get(url)
      if (content === undefined) throw new TypeError('Failed to fetch')
      return content
    }
    const caches = {
      async open(name: string) {
        const entries = stored.get(name) ?? new Map<string, string>()
        stored.set(name, entries)
        return {
          async addAll(requests: Request[]) {
            for (const request of requests) entries.set(request.url, download(request.url))
          },
          async match(request: Request | string) {
            return entries.get(typeof request === 'string' ? request : request.url)
          },
        }
      },
      async keys() { return [...stored.keys()] },
      async delete(name: string) { return stored.delete(name) },
    }
    async function publish(version: string) {
      const script = version + '.js'
      const html = '<script src="' + script + '"></script>'
      const dist = join(root, 'dist')
      rmSync(dist, { recursive: true })
      mkdirSync(dist)
      writeFileSync(join(dist, 'index.html'), html)
      writeFileSync(join(dist, script), version)
      const generator = pathToFileURL(join(root, 'scripts/offline.mjs'))
      generator.search = version
      await import(generator.href)
      network.clear()
      network.set(scope + 'index.html', html)
      network.set(scope + script, version)
      const handlers = new Map<string, (event: object) => void>()
      const worker = {
        skipWaiting: false,
        clientsClaimed: false,
        async dispatch(type: string) {
          let completion: Promise<unknown> | undefined
          handlers.get(type)?.({ waitUntil: (promise: Promise<unknown>) => { completion = promise } })
          await completion
        },
        async fetch(path: string, mode = 'cors') {
          const request = { url: scope + path, mode, method: 'GET' }
          let response: Promise<string> | undefined
          handlers.get('fetch')?.({ request, respondWith: (promise: Promise<string>) => { response = promise } })
          return response ?? download(request.url)
        },
      }
      runInNewContext(readFileSync(join(dist, 'sw.js'), 'utf8'), {
        URL, Request, caches, fetch: async (request: Request) => download(request.url),
        self: {
          registration: { scope },
          addEventListener: (type: string, handler: (event: object) => void) => handlers.set(type, handler),
          async skipWaiting() { worker.skipWaiting = true },
          clients: { async claim() { worker.clientsClaimed = true } },
        },
      })
      return worker
    }

    const first = await publish('first')
    await first.dispatch('install')
    await first.dispatch('activate')
    const html = await first.fetch('', 'navigate')

    const second = await publish('second')
    await second.dispatch('install')
    if (second.skipWaiting) await second.dispatch('activate')
    const controller = second.skipWaiting ? second : first
    assert.equal(await controller.fetch(html.split('"')[1]), 'first')

    await second.dispatch('activate')
    assert.equal(second.clientsClaimed, false)
    network.clear()
    assert.match(await second.fetch('', 'navigate'), /second\.js/)
    assert.equal(await second.fetch('second.js'), 'second')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

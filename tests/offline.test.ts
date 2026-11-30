import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { pathToFileURL } from 'node:url'
import { runInNewContext } from 'node:vm'

function preview(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'vermogenteller-offline-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'scripts'))
  copyFileSync(new URL('../scripts/offline.mjs', import.meta.url), join(root, 'scripts/offline.mjs'))
  mkdirSync(join(root, 'dist'))
  const scope = 'http://localhost:4173/'
  const stored = new Map<string, Map<string, Response>>()
  const network = new Map<string, Response>()
  function download(url: string) {
    const response = network.get(url) ?? network.get(scope)
    if (!response) throw new TypeError('Failed to fetch')
    return response.clone()
  }
  const caches = {
    async open(name: string) {
      const entries = stored.get(name) ?? new Map<string, Response>()
      stored.set(name, entries)
      return {
        async addAll(requests: Request[]) {
          for (const request of requests) entries.set(request.url, download(request.url))
        },
        async match(request: Request | string) {
          return entries.get(typeof request === 'string' ? request : request.url)?.clone()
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
    const document = new Response(html, { headers: { 'Content-Type': 'text/html' } })
    network.set(scope, document)
    network.set(scope + 'index.html', document)
    network.set(scope + script, new Response(version, { headers: { 'Content-Type': 'text/javascript' } }))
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
        let response: Promise<Response> | undefined
        handlers.get('fetch')?.({ request, respondWith: (promise: Promise<Response>) => { response = promise } })
        return response ?? download(request.url)
      },
    }
    runInNewContext(readFileSync(join(dist, 'sw.js'), 'utf8'), {
      URL, Request, Response, caches, fetch: async (request: Request) => download(request.url),
      self: {
        registration: { scope },
        addEventListener: (type: string, handler: (event: object) => void) => handlers.set(type, handler),
        async skipWaiting() { worker.skipWaiting = true },
        clients: { async claim() { worker.clientsClaimed = true } },
      },
    })
    return worker
  }

  return {
    publish,
    evict(path: string) {
      for (const entries of stored.values()) entries.delete(scope + path)
    },
    goOffline() { network.clear() },
  }
}

test('een open pagina blijft na een update haar eigen versie van de app laden', async t => {
  const { publish, goOffline } = preview(t)
  const first = await publish('first')
  await first.dispatch('install')
  await first.dispatch('activate')
  const html = await (await first.fetch('', 'navigate')).text()

  const second = await publish('second')
  await second.dispatch('install')
  if (second.skipWaiting) await second.dispatch('activate')
  const controller = second.skipWaiting ? second : first
  assert.equal(await (await controller.fetch(html.split('"')[1])).text(), 'first')

  await second.dispatch('activate')
  assert.equal(second.clientsClaimed, false)
  goOffline()
  assert.match(await (await second.fetch('', 'navigate')).text(), /second\.js/)
  assert.equal(await (await second.fetch('second.js')).text(), 'second')
})

test('online herladen herstelt wanneer een oud script ook in de cache ontbreekt', async t => {
  const { publish, evict } = preview(t)
  const first = await publish('first')
  await first.dispatch('install')
  await first.dispatch('activate')
  evict('first.js')
  await publish('second')

  const html = await (await first.fetch('', 'navigate')).text()
  const script = await first.fetch(html.split('"')[1])
  assert.equal(script.headers.get('content-type'), 'text/javascript')
  assert.equal(await script.text(), 'second')
})

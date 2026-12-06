import { assert, hostError, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'
import { tuning } from './worker'

const body = JSON.stringify({ key: 'sk-test-REDACTED-TOP', info: { spend: 25, max_budget: 50, metadata: { n: 'sk-test-REDACTED-NESTED' } } })
const realFetch = globalThis.fetch
const stub = (fn: (url: string, init: RequestInit) => Response | Promise<Response>) => {
  globalThis.fetch = (async (url: string, init: RequestInit) => fn(url, init)) as unknown as typeof fetch
}
const restore = () => { globalThis.fetch = realFetch }

const seeded = () => mockHost({
  storage: { connections: [{ id: 'c1', label: 'Team', baseUrl: 'https://h.example.com', pinned: false }] },
  secrets: { 'key:c1': 'sk-test-REDACTED-KEY' }
})

test('first poll fills the snapshot and status bar', async () => {
  stub(() => new Response(body, { status: 200 }))
  const worker = await mountWorker(main, { host: seeded() })
  const snap = await worker.request('usage.refresh')
  assert.equal(snap.connections[0].state, 'ok')
  assert.equal(snap.connections[0].percentUsed, 50)
  const last = worker.host.callsOf('statusBar.update').at(-1)
  assert.equal((last as { text: string }).text, 'LLM 50%')
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
  restore()
})

test('no secret appears in snapshot, storage, status bar or logs', async () => {
  stub(() => new Response(body, { status: 200 }))
  const host = seeded()
  const worker = await mountWorker(main, { host })
  const snap = await worker.request('usage.refresh')
  const everything = JSON.stringify([snap, host.data().storage, worker.host.callsOf('statusBar.update'), worker.logs, worker.posts])
  assert.ok(!everything.includes('REDACTED'))
  await worker.deactivate()
  restore()
})

test('401 keeps cached numbers and flags unauthorized; recovers', async () => {
  tuning.minManualGapMs = 0
  let status = 200
  stub(() => new Response(status === 200 ? body : 'denied', { status }))
  const worker = await mountWorker(main, { host: seeded() })
  await worker.request('usage.refresh')
  status = 401
  const bad = await worker.request('usage.refresh')
  assert.equal(bad.connections[0].state, 'unauthorized')
  assert.equal(bad.connections[0].usage?.spend, 25)
  status = 200
  assert.equal((await worker.request('usage.refresh')).connections[0].state, 'ok')
  tuning.minManualGapMs = 10_000
  await worker.deactivate()
  restore()
})

test('add, key replace, pin and remove', async () => {
  stub(() => new Response(body, { status: 200 }))
  const host = mockHost({})
  const worker = await mountWorker(main, { host })
  assert.deepEqual(await worker.request('connection.add', { label: 'A', baseUrl: 'https://a.example.com/v1', key: 'k-test-1' }), { ok: true })
  let snap = await worker.request('usage.get')
  assert.equal(snap.connections.length, 1)
  assert.equal(snap.connections[0].baseUrl, 'https://a.example.com')
  const id = snap.connections[0].id
  assert.deepEqual(await worker.request('connection.pin', { id, pinned: true }), { ok: true })
  assert.deepEqual(await worker.request('connection.setKey', { id, key: 'k-test-2' }), { ok: true })
  assert.equal(await host.data().secrets[`key:${id}`], 'k-test-2')
  assert.deepEqual(await worker.request('connection.remove', { id }), { ok: true })
  snap = await worker.request('usage.get')
  assert.equal(snap.connections.length, 0)
  assert.equal(host.data().secrets[`key:${id}`], undefined)
  assert.equal((worker.host.callsOf('statusBar.update').at(-1) as { visible: boolean }).visible, false)
  await worker.deactivate()
  restore()
})

test('blank label adopts the key alias after the first fetch', async () => {
  stub(() => new Response(JSON.stringify({ info: { spend: 1, max_budget: 10, key_alias: 'team-key' } }), { status: 200 }))
  const worker = await mountWorker(main, { host: mockHost({}) })
  await worker.request('connection.add', { label: '', baseUrl: 'https://h.example.com', key: 'k-test' })
  assert.equal((await worker.request('usage.get')).connections[0].label, 'h.example.com')
  tuning.minManualGapMs = 0
  const snap = await worker.request('usage.refresh')
  tuning.minManualGapMs = 10_000
  assert.equal(snap.connections[0].label, 'team-key')
  await worker.deactivate()
  restore()
})

test('alias that another connection already uses keeps the hostname label', async () => {
  stub(() => new Response(JSON.stringify({ info: { spend: 1, max_budget: 10, key_alias: 'same-alias' } }), { status: 200 }))
  const worker = await mountWorker(main, { host: mockHost({}) })
  await worker.request('connection.add', { label: '', baseUrl: 'https://one.example.com', key: 'k1' })
  await worker.request('connection.add', { label: '', baseUrl: 'https://two.example.com', key: 'k2' })
  tuning.minManualGapMs = 0
  await worker.request('usage.refresh')
  const labels = (await worker.request('usage.refresh')).connections.map((c) => c.label).sort()
  tuning.minManualGapMs = 10_000
  assert.deepEqual(labels, ['same-alias', 'two.example.com'])
  await worker.deactivate()
  restore()
})

test('env import reads values in the worker and only for allowed names', async () => {
  stub(() => new Response(body, { status: 200 }))
  process.env.LITELLM_TEST_URL = 'https://env.example.com/v1'
  process.env.LITELLM_TEST_KEY = 'sk-test-REDACTED-ENV'
  process.env.LITELLM_TEST_MASTER_KEY = 'sk-test-REDACTED-ENVMASTER'
  const host = mockHost({})
  const worker = await mountWorker(main, { host })
  const c = await worker.request('env.candidates')
  assert.ok(c.keys.some((k) => k.name === 'LITELLM_TEST_KEY'))
  assert.ok(!c.keys.some((k) => k.name === 'LITELLM_TEST_MASTER_KEY'))
  assert.deepEqual(await worker.request('env.import', { urlVar: 'LITELLM_TEST_URL', keyVar: 'LITELLM_TEST_KEY', label: '' }), { ok: true })
  const snap = await worker.request('usage.get')
  assert.equal(snap.connections[0].baseUrl, 'https://env.example.com')
  assert.equal(Object.values(host.data().secrets)[0], 'sk-test-REDACTED-ENV')
  assert.ok(!JSON.stringify([snap, c, host.data().storage, worker.posts]).includes('REDACTED'))
  const bad = await worker.request('env.import', { urlVar: 'LITELLM_TEST_URL', keyVar: 'LITELLM_TEST_MASTER_KEY', label: '' })
  assert.equal(bad.ok, false)
  delete process.env.LITELLM_TEST_URL
  delete process.env.LITELLM_TEST_KEY
  delete process.env.LITELLM_TEST_MASTER_KEY
  await worker.deactivate()
  restore()
})

test('add rejects bad input without storing anything', async () => {
  const host = mockHost({})
  const worker = await mountWorker(main, { host })
  const r = await worker.request('connection.add', { label: 'A', baseUrl: 'http://evil.example.com', key: 'k' })
  assert.equal(r.ok, false)
  assert.equal((await worker.request('usage.get')).connections.length, 0)
  assert.deepEqual(host.data().secrets, {})
  await worker.deactivate()
})

test('manual refresh is throttled to one per 10 s', async () => {
  let calls = 0
  stub(() => { calls++; return new Response(body, { status: 200 }) })
  const worker = await mountWorker(main, { host: seeded() })
  await worker.request('usage.refresh')
  const afterFirst = calls
  await worker.request('usage.refresh')
  assert.equal(calls, afterFirst)
  await worker.deactivate()
  restore()
})
test('reports unavailable key storage', async () => {
  const worker = await mountWorker(main, { host: mockHost({ results: { 'secrets.protection': { status: 'unavailable' } } }) })
  assert.equal((await worker.request('usage.get')).keyStorage, 'unavailable')
  await worker.deactivate()
})

const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms))
const rejections: unknown[] = []
process.on('unhandledRejection', (e) => rejections.push(e))
/** A host whose storage and secrets answer after a few ms, so handlers really interleave. */
function slowHost(init: { connections?: unknown[]; secrets?: Record<string, string>; lagMs?: number } = {}) {
  const store = new Map<string, unknown>()
  const secrets = new Map(Object.entries(init.secrets ?? {}))
  if (init.connections) store.set('connections', init.connections)
  let n = 0
  const lag = () => settle(init.lagMs ?? 1 + (n++ % 4))
  const host = mockHost({
    results: {
      'storage.get': async ({ key }: { key: string }) => (await lag(), { value: (store.get(key) ?? null) as never }),
      'storage.set': async ({ key, value }: { key: string; value: unknown }) => (await lag(), store.set(key, value), { ok: true }),
      'secrets.get': async ({ key }: { key: string }) => (await lag(), { value: secrets.get(key) ?? null }),
      'secrets.set': async ({ key, value }: { key: string; value: string }) => (await lag(), secrets.set(key, value), { ok: true }),
      'secrets.delete': async ({ key }: { key: string }) => (await lag(), secrets.delete(key), { ok: true })
    }
  })
  return { host, store, secrets }
}
const conn = (id: string) => ({ id, label: id, baseUrl: `https://${id}.example.com`, pinned: false })

test('connections that answer together all land in the cache', async () => {
  stub(() => new Response(body, { status: 200 }))
  const host = mockHost({ storage: { connections: ['c0', 'c1', 'c2'].map(conn) }, secrets: { 'key:c0': 'k', 'key:c1': 'k', 'key:c2': 'k' } })
  const worker = await mountWorker(main, { host })
  tuning.minManualGapMs = 0
  const snap = await worker.request('usage.refresh')
  tuning.minManualGapMs = 10_000
  assert.deepEqual(snap.connections.map((c) => c.state), ['ok', 'ok', 'ok'])
  assert.deepEqual(Object.keys(host.data().storage.cache as object).sort(), ['c0', 'c1', 'c2'])
  await worker.deactivate()
  restore()
})

test('a failing host call neither rejects usage.get nor leaves an unhandled rejection', async () => {
  stub(() => new Response(body, { status: 200 }))
  rejections.length = 0
  const host = mockHost({
    storage: { connections: [conn('c1')] },
    secrets: { 'key:c1': 'k' },
    results: { 'statusBar.update': () => { throw hostError('rate_limited') } }
  })
  const worker = await mountWorker(main, { host })
  await settle()
  assert.equal((await worker.request('usage.get')).connections.length, 1)
  assert.deepEqual(rejections, [])
  await worker.deactivate()
  restore()
})

test('a refresh that supersedes a poll never shows the aborted poll as offline', async () => {
  stub((_url, init) => new Promise<Response>((resolve, reject) => {
    const t = setTimeout(() => resolve(new Response(body, { status: 200 })), 40)
    init.signal?.addEventListener('abort', () => { clearTimeout(t); reject(new Error('aborted')) })
  }))
  const host = mockHost({ storage: { connections: [conn('c1')] }, secrets: { 'key:c1': 'k' } })
  const worker = await mountWorker(main, { host })
  tuning.minManualGapMs = 0
  const first = worker.request('usage.refresh')
  await settle(5)
  const snap = await worker.request('usage.refresh')
  await first
  tuning.minManualGapMs = 10_000
  assert.equal(snap.connections[0].state, 'ok')
  assert.ok(!JSON.stringify(worker.posts).includes('"offline"'))
  await worker.deactivate()
  restore()
})

test('a new connection is on screen before the gateway answers', async () => {
  stub(() => new Promise<Response>((resolve) => setTimeout(() => resolve(new Response(body, { status: 200 })), 150)))
  const worker = await mountWorker(main, { host: mockHost({}) })
  await worker.request('connection.add', { label: 'Mine', baseUrl: 'https://h.example.com', key: 'k' })
  assert.ok(JSON.stringify(worker.posts).includes('Mine'))
  await worker.deactivate()
  restore()
})

test('back-to-back adds with alias adoption keep every connection and key', async () => {
  stub(() => new Response(JSON.stringify({ info: { spend: 1, max_budget: 10, key_alias: 'alias-a' } }), { status: 200 }))
  const host = mockHost({})
  const worker = await mountWorker(main, { host })
  await worker.request('connection.add', { label: '', baseUrl: 'https://a.example.com', key: 'k1' })
  await worker.request('connection.add', { label: '', baseUrl: 'https://b.example.com', key: 'k2' })
  await settle(60)
  assert.equal((await worker.request('usage.get')).connections.length, 2)
  assert.equal(Object.keys(host.data().secrets).length, 2)
  await worker.deactivate()
  restore()
})

test('setKey for an unknown id fails and stores nothing', async () => {
  const host = mockHost({})
  const worker = await mountWorker(main, { host })
  const r = await worker.request('connection.setKey', { id: 'nope', key: 'k' })
  assert.equal(r.ok, false)
  assert.deepEqual(host.data().secrets, {})
  await worker.deactivate()
})

test('removing a connection mid-poll leaves no cache entry or secret behind', async () => {
  stub(() => new Promise<Response>((resolve) => setTimeout(() => resolve(new Response(body, { status: 200 })), 40)))
  const host = mockHost({ storage: { connections: [conn('c1')] }, secrets: { 'key:c1': 'k' } })
  const worker = await mountWorker(main, { host })
  await worker.request('connection.remove', { id: 'c1' })
  await settle(80)
  assert.deepEqual(host.data().storage.cache ?? {}, {})
  assert.equal(host.data().secrets['key:c1'], undefined)
  await worker.deactivate()
  restore()
})

test('concurrent adds and key changes keep every connection and key (delayed host)', async () => {
  stub(() => new Response(JSON.stringify({ info: { spend: 1, max_budget: 10, key_alias: 'alias-x' } }), { status: 200 }))
  const { host, store, secrets } = slowHost()
  const worker = await mountWorker(main, { host })
  const results = await Promise.all([
    worker.request('connection.add', { label: '', baseUrl: 'https://a.example.com', key: 'k1' }),
    worker.request('connection.add', { label: '', baseUrl: 'https://b.example.com', key: 'k2' }),
    worker.request('connection.add', { label: 'C', baseUrl: 'https://c.example.com', key: 'k3' })
  ])
  assert.deepEqual(results.map((r) => r.ok), [true, true, true])
  await settle(150)
  assert.equal((store.get('connections') as unknown[]).length, 3)
  assert.equal(secrets.size, 3)
  await worker.deactivate()
  restore()
})

test('remove during a running poll leaves no cache, secret or runtime state (delayed host)', async () => {
  let fetches = 0
  let release: () => void = () => {}
  const gate = new Promise<void>((r) => (release = r))
  stub(async () => (fetches++, await gate, new Response(body, { status: 200 })))
  const { host, store, secrets } = slowHost({ connections: [conn('c1')], secrets: { 'key:c1': 'k' }, lagMs: 2 })
  const worker = await mountWorker(main, { host })
  while (fetches === 0) await settle(2)
  await worker.request('connection.remove', { id: 'c1' })
  release()
  await settle(60)
  assert.ok(fetches >= 1)
  assert.deepEqual(store.get('cache') ?? {}, {})
  assert.equal(secrets.has('key:c1'), false)
  assert.deepEqual((await worker.request('usage.get')).connections, [])
  await worker.deactivate()
  restore()
})

test('remove clears a cached entry', async () => {
  stub(() => new Response('down', { status: 503 }))
  const cached = { c1: { usage: { spend: 1, maxBudget: 10, budgetDuration: null, resetAt: null, alias: null, expiresAt: null, modelCount: 0, tpmLimit: null, rpmLimit: null }, lastOkAt: Date.now() } }
  const host = mockHost({ storage: { connections: [conn('c1')], cache: cached }, secrets: { 'key:c1': 'k' } })
  const worker = await mountWorker(main, { host })
  await worker.request('connection.remove', { id: 'c1' })
  assert.deepEqual(host.data().storage.cache, {})
  await worker.deactivate()
  restore()
})

test('a poll superseded while it is writing never reaches the cache (delayed host)', async () => {
  let status = 200
  stub(() => new Response(status === 200 ? body : 'denied', { status }))
  const { host, store } = slowHost({ connections: [conn('c1')], secrets: { 'key:c1': 'k' }, lagMs: 8 })
  const worker = await mountWorker(main, { host })
  await settle(14)
  tuning.minManualGapMs = 0
  const first = worker.request('usage.refresh')
  await settle(22)
  status = 401
  const second = await worker.request('usage.refresh')
  await first
  tuning.minManualGapMs = 10_000
  assert.equal(second.connections[0].state, 'unauthorized')
  await settle(60)
  assert.equal(store.get('cache') === undefined || (store.get('cache') as Record<string, unknown>).c1 === undefined, true, 'a superseded 200 must not be cached after a newer 401')
  await worker.deactivate()
  restore()
})

test('a stored URL that breaks the add-time rules is never fetched', async () => {
  let fetches = 0
  stub(() => (fetches++, new Response(body, { status: 200 })))
  const host = mockHost({ storage: { connections: [{ id: 'c1', label: 'Bad', baseUrl: 'http://evil.example.com', pinned: false }] }, secrets: { 'key:c1': 'k' } })
  const worker = await mountWorker(main, { host })
  const snap = await worker.request('usage.get')
  await settle(30)
  assert.equal(fetches, 0)
  assert.equal(snap.connections.length, 1)
  await worker.deactivate()
  restore()
})

import { assert, test } from 'orca/testing'
import { clampRetryMs, fetchUsage, type FetchDeps } from './fetch'

const body = JSON.stringify({ key: 'sk-test-REDACTED', info: { spend: 1, max_budget: 10 } })
const deps = (fn: (url: string, init: RequestInit) => Promise<Response>, over: Partial<FetchDeps> = {}): FetchDeps => ({
  fetch: fn as unknown as typeof fetch,
  timeoutMs: 200,
  authHeader: 'authorization-bearer',
  now: () => 1_000_000,
  ...over
})
const respond = (status: number, text: string | null, headers: Record<string, string> = {}) => async () => new Response(text, { status, headers })

test('ok: sends bearer to /key/info with manual redirect', async () => {
  let seen: { url: string; init: RequestInit } | undefined
  const r = await fetchUsage('https://h.example.com', 'k1', deps(async (url, init) => { seen = { url, init }; return new Response(body, { status: 200 }) }))
  assert.equal(r.kind, 'ok')
  assert.equal(seen?.url, 'https://h.example.com/key/info')
  assert.equal((seen?.init.headers as Record<string, string>).Authorization, 'Bearer k1')
  assert.equal(seen?.init.redirect, 'manual')
})

test('alternate auth header', async () => {
  let h: Record<string, string> = {}
  await fetchUsage('https://h.example.com', 'k1', deps(async (_u, init) => { h = init.headers as Record<string, string>; return new Response(body) }, { authHeader: 'x-litellm-api-key' }))
  assert.equal(h['x-litellm-api-key'], 'k1')
  assert.equal(h.Authorization, undefined)
})

test('status mapping', async () => {
  const state = async (status: number, headers = {}) => {
    const r = await fetchUsage('https://h.example.com', 'k', deps(respond(status, 'nope', headers)))
    return r.kind === 'error' ? r.state : r.kind
  }
  assert.equal(await state(401), 'unauthorized')
  assert.equal(await state(403), 'unauthorized')
  assert.equal(await state(429), 'rate-limited')
  assert.equal(await state(500), 'malformed')
  assert.equal(await state(302, { location: 'https://evil.example.com' }), 'malformed')
})

test('429 Retry-After seconds and date, clamped', async () => {
  const r1 = await fetchUsage('https://h.example.com', 'k', deps(respond(429, '', { 'retry-after': '120' })))
  assert.deepEqual(r1, { kind: 'error', state: 'rate-limited', retryAfterMs: 120_000 })
  const date = new Date(1_000_000 + 300_000).toUTCString()
  const r2 = await fetchUsage('https://h.example.com', 'k', deps(respond(429, '', { 'retry-after': date })))
  assert.equal(r2.kind === 'error' && r2.retryAfterMs, 300_000)
  assert.equal(clampRetryMs(1_000), 60_000)
  assert.equal(clampRetryMs(99_999_999), 900_000)
  assert.equal(clampRetryMs(undefined), 60_000)
})

test('bad body, oversize body, network error and timeout', async () => {
  const bad = await fetchUsage('https://h.example.com', 'k', deps(respond(200, 'not json')))
  assert.deepEqual(bad, { kind: 'error', state: 'malformed' })
  const big = await fetchUsage('https://h.example.com', 'k', deps(respond(200, 'x'.repeat(300 * 1024))))
  assert.deepEqual(big, { kind: 'error', state: 'malformed' })
  const net = await fetchUsage('https://h.example.com', 'k', deps(async () => { throw new TypeError('fetch failed') }))
  assert.deepEqual(net, { kind: 'error', state: 'offline' })
  const slow = await fetchUsage('https://h.example.com', 'k', deps((_u, init) => new Promise((_res, rej) => init.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')))), { timeoutMs: 20 }))
  assert.deepEqual(slow, { kind: 'error', state: 'offline' })
})

test('errors never carry the key or body', async () => {
  const r = await fetchUsage('https://h.example.com', 'sk-test-SECRET', deps(respond(500, 'sk-test-SECRET leaked')))
  assert.ok(!JSON.stringify(r).includes('SECRET'))
})

test('oversize but valid JSON is malformed, and an already-aborted signal sends nothing', async () => {
  const big = JSON.stringify({ info: { spend: 1, max_budget: 10, pad: 'x'.repeat(300 * 1024) } })
  const r = await fetchUsage('https://h.example.com', 'k1', deps(respond(200, big)))
  assert.deepEqual(r, { kind: 'error', state: 'malformed' })
  let sent = 0
  const ctl = new AbortController()
  ctl.abort()
  await fetchUsage('https://h.example.com', 'k1', deps(async () => (sent++, new Response(body))), ctl.signal)
  assert.equal(sent, 0)
})

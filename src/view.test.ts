import { assert, test } from 'orca/testing'
import type { Connection } from './connections'
import type { KeyUsage } from './parse'
import { buildView, summarize, type Entry, type Thresholds } from './view'

const T: Thresholds = { warnPercent: 70, dangerPercent: 90, staleMs: 15 * 60_000 }
const NOW = 10_000_000
const conn = (id: string, pinned = false): Connection => ({ id, label: id, baseUrl: 'https://a.example.com', pinned })
const usage = (spend: number, maxBudget: number | null): KeyUsage => ({ spend, maxBudget, budgetDuration: null, resetAt: null, alias: null, expiresAt: null, modelCount: 0, tpmLimit: null, rpmLimit: null })
const entry = (over: Partial<Entry> = {}): Entry => ({ hasKey: true, usage: null, lastOkAt: null, failure: null, retryAt: null, ...over })

test('state precedence', () => {
  assert.equal(buildView(conn('a'), entry({ hasKey: false }), NOW, T).state, 'no-key')
  assert.equal(buildView(conn('a'), entry(), NOW, T).state, 'loading')
  assert.equal(buildView(conn('a'), entry({ usage: usage(1, 10), lastOkAt: NOW }), NOW, T).state, 'ok')
  assert.equal(buildView(conn('a'), entry({ usage: usage(1, null), lastOkAt: NOW }), NOW, T).state, 'uncapped')
  assert.equal(buildView(conn('a'), entry({ usage: usage(1, 10), lastOkAt: NOW - 16 * 60_000 }), NOW, T).state, 'stale')
  const failed = buildView(conn('a'), entry({ usage: usage(5, 10), lastOkAt: NOW - 1000, failure: 'offline' }), NOW, T)
  assert.equal(failed.state, 'offline')
  assert.equal(failed.usage?.spend, 5)
})

test('derived numbers', () => {
  const v = buildView(conn('a'), entry({ usage: usage(12.5, 50), lastOkAt: NOW }), NOW, T)
  assert.equal(v.percentUsed, 25)
  assert.equal(v.remaining, 37.5)
  const over = buildView(conn('a'), entry({ usage: usage(70, 50), lastOkAt: NOW }), NOW, T)
  assert.equal(over.percentUsed, 140)
  assert.equal(over.remaining, 0)
  assert.equal(buildView(conn('a'), entry({ usage: usage(1, null), lastOkAt: NOW }), NOW, T).percentUsed, null)
})

const view = (c: Connection, e: Partial<Entry>) => buildView(c, entry({ lastOkAt: NOW, ...e }), NOW, T)

test('summary: highest percent, tone thresholds', () => {
  const s = summarize([view(conn('a'), { usage: usage(10, 100) }), view(conn('b'), { usage: usage(75, 100) })], T)
  assert.equal(s.visible, true)
  assert.equal(s.text, 'LLM 75%')
  assert.equal(s.tone, 'warning')
  assert.equal(summarize([view(conn('a'), { usage: usage(95, 100) })], T).tone, 'danger')
  assert.equal(summarize([view(conn('a'), { usage: usage(10, 100) })], T).tone, 'neutral')
})

test('summary: pinned wins when any pinned', () => {
  const s = summarize([view(conn('a', true), { usage: usage(10, 100) }), view(conn('b'), { usage: usage(95, 100) })], T)
  assert.equal(s.text, 'LLM 10%')
})

test('summary: uncapped only, no keys, unauthorized', () => {
  const unc = summarize([view(conn('a'), { usage: usage(3, null) })], T)
  assert.equal(unc.text, 'LLM')
  assert.equal(unc.visible, true)
  assert.equal(summarize([view(conn('a'), { hasKey: false })], T).visible, false)
  assert.equal(summarize([], T).visible, false)
  assert.equal(summarize([view(conn('a'), { usage: usage(1, 100), failure: 'unauthorized' })], T).tone, 'danger')
})

test('summary: a cached percentage after a failure or stale data is flagged', () => {
  const offline = summarize([view(conn('a'), { usage: usage(32, 100), failure: 'offline' })], T)
  assert.equal(offline.tone, 'warning')
  assert.ok(offline.tooltip.includes('32% (offline)'))
  const stale = summarize([buildView(conn('a'), entry({ usage: usage(32, 100), lastOkAt: NOW - 3_600_000 }), NOW, T)], T)
  assert.equal(stale.tone, 'warning')
  assert.ok(stale.tooltip.includes('(stale)'))
  assert.equal(summarize([view(conn('a'), { usage: usage(32, 100) })], T).tooltip, 'a: 32%')
})

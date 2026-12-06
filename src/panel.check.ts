import { defineCheck } from 'orca/testing'
import type { Snapshot } from './protocol'
import type { ConnectionView } from './view'

// Every scenario answers `usage.get` with a canned snapshot and leaves the worker's own storage
// empty, so `orca plugin check` never has a connection to poll and makes no network request.
const NOW = Date.now()
const usage = (spend: number, maxBudget: number | null) => ({ spend, maxBudget, budgetDuration: '30d', resetAt: NOW + 86_400_000, alias: null, expiresAt: null, modelCount: 3, tpmLimit: null, rpmLimit: null })
const view = (id: string, label: string, over: Partial<ConnectionView> = {}): ConnectionView => ({
  id, label, baseUrl: `https://${id}.example.com`, pinned: false, state: 'ok', usage: null, percentUsed: null, remaining: null, lastOkAt: NOW, retryAt: null, ...over
})
const capped = (id: string, label: string, spend: number, over: Partial<ConnectionView> = {}) =>
  view(id, label, { usage: usage(spend, 50), percentUsed: (spend / 50) * 100, remaining: Math.max(50 - spend, 0), ...over })
const snap = (connections: ConnectionView[], over: Partial<Snapshot> = {}): Snapshot => ({ connections, currencySymbol: '$', warnPercent: 70, dangerPercent: 90, keyStorage: 'ok', ...over })
const scenario = (s: Snapshot, theme?: 'light' | 'dark') => ({ requests: { 'usage.get': () => s }, ...(theme ? { theme } : {}) })

export default defineCheck({
  empty: scenario(snap([])),
  healthy: scenario(snap([capped('a', 'Personal', 12), capped('b', 'Team', 46, { pinned: true }), view('c', 'Uncapped', { state: 'uncapped', usage: usage(3, null) })])),
  healthyLight: scenario(snap([capped('a', 'Personal', 12), capped('b', 'Team', 46, { pinned: true })]), 'light'),
  stale: scenario(snap([capped('a', 'Personal', 12, { state: 'stale', lastOkAt: NOW - 3_600_000 })])),
  noKey: scenario(snap([view('a', 'Personal', { state: 'no-key', lastOkAt: null })])),
  loading: scenario(snap([view('a', 'Personal', { state: 'loading', lastOkAt: null })])),
  unauthorized: scenario(snap([capped('a', 'Personal', 12, { state: 'unauthorized' })])),
  rateLimited: scenario(snap([capped('a', 'Personal', 12, { state: 'rate-limited', retryAt: NOW + 300_000 })])),
  offline: scenario(snap([capped('a', 'Personal', 12, { state: 'offline' })])),
  malformed: scenario(snap([view('a', 'Personal', { state: 'malformed', lastOkAt: null })])),
  overBudget: scenario(snap([capped('a', 'Personal', 49), capped('b', 'Team', 60)])),
  noSecureStorage: scenario(snap([], { keyStorage: 'unavailable' }))
})

// Stands in for src/worker.ts with canned answers; the worker itself is covered in worker.test.ts.
import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import type { Snapshot } from './protocol'

const usage = { spend: 12.5, maxBudget: 50, budgetDuration: '30d', resetAt: null, alias: null, expiresAt: null, modelCount: 2, tpmLimit: null, rpmLimit: null }
const card = {
  id: 'c1',
  label: 'Team',
  baseUrl: 'https://h.example.com',
  pinned: false,
  state: 'ok' as const,
  usage,
  percentUsed: 25,
  remaining: 37.5,
  lastOkAt: Date.now(),
  retryAt: null
}
const snap = (connections: Snapshot['connections']): Snapshot => ({ connections, currencySymbol: '$', warnPercent: 70, dangerPercent: 90, keyStorage: 'ok' })

test('shows spend, budget, remaining and percent', async () => {
  const host = mockHost({ requests: { 'usage.get': () => snap([card]) } })
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: /Team/ }))
  assert.ok(view.find({ text: /\$12\.50/ }))
  assert.ok(view.find({ text: /\$37\.50 left/ }))
  assert.ok(view.find({ text: /25%/ }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('empty state shows the add form', async () => {
  const host = mockHost({ requests: { 'usage.get': () => snap([]) } })
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: /No connections yet/ }))
  assert.ok(view.find({ label: 'Base URL' }))
  await view.unmount()
})

test('a failed card still shows cached numbers and a state badge', async () => {
  const host = mockHost({ requests: { 'usage.get': () => snap([{ ...card, state: 'unauthorized' }]) } })
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: /Key rejected/ }))
  assert.ok(view.find({ text: /\$12\.50/ }))
  await view.unmount()
})

test('worker posts update the panel', async () => {
  const host = mockHost({ requests: { 'usage.get': () => snap([]) } })
  const view = await mount(panel, { host })
  await view.post('usage.changed', snap([card]))
  assert.ok(view.find({ text: /Team/ }))
  await view.unmount()
})

test('add sends the form to the worker and surfaces its error', async () => {
  let sent: unknown
  const host = mockHost({
    requests: {
      'usage.get': () => snap([]),
      'connection.add': (input) => {
        sent = input
        return { ok: false, error: 'Use https (http is allowed only for localhost)' }
      }
    }
  })
  const view = await mount(panel, { host })
  await view.type({ label: 'Label (optional)' }, 'Team')
  await view.type({ label: 'Base URL' }, 'http://x.example.com')
  await view.type({ label: 'Virtual key' }, 'k-test')
  await view.press({ text: 'Add' })
  assert.deepEqual(sent, { label: 'Team', baseUrl: 'http://x.example.com', key: 'k-test' })
  assert.ok(view.find({ text: /Use https/ }))
  await view.unmount()
})

test('import from environment sends the chosen variable names, never values', async () => {
  let sent: unknown
  const host = mockHost({
    requests: {
      'usage.get': () => snap([]),
      'env.candidates': () => ({ urls: [{ name: 'LITELLM_BASE_URL', url: 'https://llm.example.com' }], keys: [{ name: 'LITELLM_KEY' }, { name: 'LITELLM_DEMO_KEY' }] }),
      'env.import': (input) => {
        sent = input
        return { ok: true }
      }
    }
  })
  const view = await mount(panel, { host })
  await view.press({ text: 'Import from environment' })
  assert.ok(view.find({ label: 'Key variable' }))
  await view.press({ text: 'Import' })
  assert.equal(sent, undefined, 'nothing is preselected, so Import without a choice sends nothing')
  await view.select({ label: 'URL variable' }, 'LITELLM_BASE_URL')
  await view.select({ label: 'Key variable' }, 'LITELLM_KEY')
  await view.press({ text: 'Import' })
  assert.deepEqual(sent, { urlVar: 'LITELLM_BASE_URL', keyVar: 'LITELLM_KEY', label: '' })
  await view.unmount()
})

test('import hint when no variables are found', async () => {
  const host = mockHost({ requests: { 'usage.get': () => snap([]), 'env.candidates': () => ({ urls: [], keys: [] }) } })
  const view = await mount(panel, { host })
  await view.press({ text: 'Import from environment' })
  assert.ok(view.find({ text: /No LITELLM key variables/ }))
  await view.unmount()
})

test('a failed first load shows a retry that recovers', async () => {
  let calls = 0
  const host = mockHost({
    requests: {
      'usage.get': () => {
        if (++calls === 1) throw new Error('worker down')
        return snap([card])
      }
    }
  })
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: /not responding/ }))
  await view.press({ text: 'Retry' })
  assert.ok(view.find({ text: /Team/ }))
  await view.unmount()
})

test('remove asks for confirmation before deleting', async () => {
  let removed = 0
  const host = mockHost({ requests: { 'usage.get': () => snap([card]), 'connection.remove': () => (removed++, { ok: true }) } })
  const view = await mount(panel, { host })
  await view.press({ text: 'Remove' })
  assert.equal(removed, 0)
  await view.press({ text: /Confirm/ })
  assert.equal(removed, 1)
  await view.unmount()
})

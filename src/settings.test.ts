import { assert, test } from 'orca/testing'
import { DEFAULTS, resolveSettings } from './settings'

test('defaults when nothing set', () => assert.deepEqual(resolveSettings({}), DEFAULTS))

test('valid overrides apply, invalid fall back', () => {
  const s = resolveSettings({ pollMinutes: 10, warnPercent: 'x', authHeader: 'x-litellm-api-key', currencySymbol: 'EUR', timeoutSeconds: 9999 })
  assert.equal(s.pollMinutes, 10)
  assert.equal(s.warnPercent, DEFAULTS.warnPercent)
  assert.equal(s.authHeader, 'x-litellm-api-key')
  assert.equal(s.currencySymbol, 'EUR')
  assert.equal(s.timeoutSeconds, DEFAULTS.timeoutSeconds)
})

test('danger is never below warn', () => assert.equal(resolveSettings({ warnPercent: 95, dangerPercent: 80 }).dangerPercent, 95))

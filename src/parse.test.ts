import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'
import { ParseError, parseKeyInfo } from './parse'

const fixture = readFileSync(new URL('../fixtures/key-info.json', import.meta.url), 'utf8')
const withInfo = (info: unknown) => JSON.stringify({ info })

test('maps the fixture to whitelisted fields', () => {
  assert.deepEqual(parseKeyInfo(fixture), {
    spend: 12.5,
    maxBudget: 50,
    budgetDuration: '30d',
    resetAt: Date.parse('2026-12-31T00:00:00Z'),
    alias: 'team-key',
    expiresAt: null,
    modelCount: 2,
    tpmLimit: null,
    rpmLimit: 60
  })
})

test('no sensitive value survives parsing', () => {
  assert.ok(!JSON.stringify(parseKeyInfo(fixture)).includes('REDACTED'))
  assert.ok(!JSON.stringify(parseKeyInfo(fixture)).includes('someone@'))
})

test('null, zero and negative budgets mean uncapped', () => {
  for (const max_budget of [null, 0, -5, 'x']) {
    assert.equal(parseKeyInfo(withInfo({ spend: 1, max_budget })).maxBudget, null)
  }
})

test('bad optional fields become null, long alias truncates, models capped', () => {
  const u = parseKeyInfo(withInfo({ spend: 0, budget_reset_at: 'nope', key_alias: 'a'.repeat(100), models: Array(80).fill('m'), rpm_limit: -1, tpm_limit: 1.5 }))
  assert.equal(u.resetAt, null)
  assert.equal(u.alias?.length, 64)
  assert.equal(u.modelCount, 50)
  assert.equal(u.rpmLimit, null)
  assert.equal(u.tpmLimit, null)
})

test('malformed shapes throw ParseError', () => {
  for (const bad of ['', '{', '[]', '{}', '{"info":null}', withInfo({}), withInfo({ spend: 'x' }), withInfo({ spend: -1 }), withInfo({ spend: NaN })]) {
    assert.throws(() => parseKeyInfo(bad), (e: unknown) => e instanceof ParseError)
  }
})

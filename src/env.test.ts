import { assert, test } from 'orca/testing'
import { candidates, resolveImport } from './env'

const env = {
  LITELLM_BASE_URL: 'https://llm.example.com/v1',
  LITELLM_KEY: 'sk-test-REDACTED-1',
  LITELLM_DEMO_KEY: 'sk-test-REDACTED-2',
  LITELLM_MASTER_KEY: 'sk-test-REDACTED-MASTER',
  LITELLM_DEMO_MASTER_KEY: 'sk-test-REDACTED-MASTER2',
  LITELLM_EMPTY_KEY: '',
  LITELLM_BAD_URL: 'not a url',
  OPENAI_API_KEY: 'sk-test-REDACTED-OTHER',
  HOME: '/Users/x'
}

test('lists URL values and key names only, never master keys or values', () => {
  const c = candidates(env)
  assert.deepEqual(c.urls, [{ name: 'LITELLM_BASE_URL', url: 'https://llm.example.com' }])
  assert.deepEqual(c.keys, [{ name: 'LITELLM_DEMO_KEY' }, { name: 'LITELLM_KEY' }])
  assert.ok(!JSON.stringify(c).includes('REDACTED'))
})

test('import resolves values from allowed names only', () => {
  assert.deepEqual(resolveImport(env, 'LITELLM_BASE_URL', 'LITELLM_KEY'), { baseUrl: 'https://llm.example.com', key: 'sk-test-REDACTED-1' })
  for (const [u, k] of [['LITELLM_BASE_URL', 'LITELLM_MASTER_KEY'], ['LITELLM_BASE_URL', 'OPENAI_API_KEY'], ['LITELLM_BASE_URL', 'HOME'], ['HOME', 'LITELLM_KEY'], ['LITELLM_BAD_URL', 'LITELLM_KEY'], ['LITELLM_BASE_URL', 'LITELLM_EMPTY_KEY']]) {
    assert.throws(() => resolveImport(env, u, k), (e: unknown) => e instanceof Error)
  }
})

test('admin-looking and non-credential names are never offered', () => {
  const env = {
    LITELLM_MASTER_KEY: 'x', LITELLM_SALT_KEY: 'x', LITELLM_ADMIN_KEY: 'x', LITELLM_ROOT_KEY: 'x',
    LITELLM_MAX_TOKENS: '4096', LITELLM_TOKEN_BUDGET: '1', LITELLM_DEMO_KEY: 'x', LITELLM_API_TOKEN: 'x'
  }
  assert.deepEqual(candidates(env).keys.map((k) => k.name), ['LITELLM_API_TOKEN', 'LITELLM_DEMO_KEY'])
  assert.throws(() => resolveImport({ ...env, LITELLM_URL: 'https://h.example.com' }, 'LITELLM_URL', 'LITELLM_SALT_KEY'))
})

test('URL candidates apply the same name rules and never return values of key-like names', () => {
  const urls = candidates({
    LITELLM_URL: 'https://a.example.com', LITELLM_ADMIN_URL: 'https://b.example.com', LITELLM_MASTER_URL: 'https://c.example.com',
    LITELLM_ENDPOINT_TOKEN: 'https://d.example.com/secret', LITELLM_HOST_KEY: 'https://e.example.com/secret', LITELLM_API_BASE: 'https://f.example.com'
  }).urls.map((u) => u.name)
  assert.deepEqual(urls, ['LITELLM_API_BASE', 'LITELLM_URL'])
})

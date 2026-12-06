import { assert, test } from 'orca/testing'
import { MAX_CONNECTIONS, newId, normalizeBaseUrl, validateInput, type Connection } from './connections'

test('normalizes URLs', () => {
  assert.equal(normalizeBaseUrl(' https://llm.example.com/ '), 'https://llm.example.com')
  assert.equal(normalizeBaseUrl('https://llm.example.com/v1'), 'https://llm.example.com')
  assert.equal(normalizeBaseUrl('https://llm.example.com/v1/'), 'https://llm.example.com')
  assert.equal(normalizeBaseUrl('https://llm.example.com/proxy/v1'), 'https://llm.example.com/proxy')
  assert.equal(normalizeBaseUrl('http://localhost:4000'), 'http://localhost:4000')
  assert.equal(normalizeBaseUrl('http://[::1]:4000/v1'), 'http://[::1]:4000')
})

test('rejects unsafe URLs', () => {
  for (const bad of ['', 'not a url', 'http://llm.example.com', 'ftp://x.com', 'https://u:p@x.com', 'https://x.com/?a=1', 'https://x.com/#f']) {
    assert.throws(() => normalizeBaseUrl(bad), (e: unknown) => e instanceof Error)
  }
})

const conn = (id: string, label: string): Connection => ({ id, label, baseUrl: 'https://a.example.com', pinned: false })

test('validates input, allows same URL twice, caps count and label', () => {
  const ok = validateInput({ label: ' Team ', baseUrl: 'https://a.example.com/v1' }, [conn('c1', 'Personal')])
  assert.deepEqual(ok, { label: 'Team', baseUrl: 'https://a.example.com', autoLabel: false })
  assert.deepEqual(validateInput({ label: '  ', baseUrl: 'https://a.example.com:4000/v1' }, []), { label: 'a.example.com', baseUrl: 'https://a.example.com:4000', autoLabel: true })
  assert.throws(() => validateInput({ label: 'x'.repeat(41), baseUrl: 'https://a.example.com' }, []))
  const full = Array.from({ length: MAX_CONNECTIONS }, (_, i) => conn(`c${i}`, `L${i}`))
  assert.throws(() => validateInput({ label: 'one more', baseUrl: 'https://a.example.com' }, full))
})

test('ids are unique', () => {
  const seen = new Set<string>()
  const existing: Connection[] = []
  for (let i = 0; i < 50; i++) {
    const id = newId(existing)
    assert.ok(!seen.has(id))
    seen.add(id)
    existing.push(conn(id, 'x'))
  }
})

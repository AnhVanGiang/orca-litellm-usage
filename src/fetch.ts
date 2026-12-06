import { MAX_BODY_BYTES, ParseError, parseKeyInfo, type KeyUsage } from './parse'

export type AuthHeader = 'authorization-bearer' | 'x-litellm-api-key'
export type Failure = 'unauthorized' | 'rate-limited' | 'offline' | 'malformed'
export type FetchResult = { kind: 'ok'; usage: KeyUsage } | { kind: 'error'; state: Failure; retryAfterMs?: number }
export type FetchDeps = { fetch: typeof fetch; timeoutMs: number; authHeader: AuthHeader; now: () => number }

const MIN_RETRY_MS = 60_000
const MAX_RETRY_MS = 15 * 60_000

export function clampRetryMs(ms: number | undefined): number {
  if (ms === undefined || !Number.isFinite(ms)) return MIN_RETRY_MS
  return Math.min(Math.max(ms, MIN_RETRY_MS), MAX_RETRY_MS)
}

function retryAfterMs(header: string | null, now: number): number {
  if (header === null) return clampRetryMs(undefined)
  const secs = Number(header)
  if (Number.isFinite(secs)) return clampRetryMs(secs * 1000)
  const date = Date.parse(header)
  return clampRetryMs(Number.isNaN(date) ? undefined : date - now)
}

class TooLarge extends Error {}

async function readCapped(res: Response): Promise<string> {
  const reader = res.body?.getReader()
  if (!reader) {
    const text = await res.text()
    if (text.length > MAX_BODY_BYTES) throw new TooLarge()
    return text
  }
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > MAX_BODY_BYTES) {
      await reader.cancel()
      throw new TooLarge()
    }
    chunks.push(value)
  }
  return new TextDecoder().decode(Buffer.concat(chunks))
}

/** One poll of `<baseUrl>/key/info`. Never throws; never includes the key, URL, headers or body in its result. */
export async function fetchUsage(baseUrl: string, key: string, deps: FetchDeps, signal?: AbortSignal): Promise<FetchResult> {
  if (signal?.aborted) return { kind: 'error', state: 'offline' }
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), deps.timeoutMs)
  const onAbort = () => ctl.abort()
  signal?.addEventListener('abort', onAbort)
  try {
    const headers: Record<string, string> =
      deps.authHeader === 'x-litellm-api-key' ? { 'x-litellm-api-key': key } : { Authorization: `Bearer ${key}` }
    const res = await deps.fetch(`${baseUrl}/key/info`, { headers, redirect: 'manual', signal: ctl.signal })
    if (res.status === 401 || res.status === 403) return { kind: 'error', state: 'unauthorized' }
    if (res.status === 429) return { kind: 'error', state: 'rate-limited', retryAfterMs: retryAfterMs(res.headers.get('retry-after'), deps.now()) }
    if (res.status < 200 || res.status > 299) return { kind: 'error', state: 'malformed' }
    return { kind: 'ok', usage: parseKeyInfo(await readCapped(res)) }
  } catch (e) {
    if (e instanceof TooLarge || e instanceof ParseError) return { kind: 'error', state: 'malformed' }
    return { kind: 'error', state: 'offline' }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

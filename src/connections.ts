/** `autoLabel`: the label was derived (hostname) and is replaced by the key's alias after the first fetch. */
export type Connection = { id: string; label: string; baseUrl: string; pinned: boolean; autoLabel?: boolean }
export type ConnectionInput = { label: string; baseUrl: string }

export const MAX_CONNECTIONS = 8
export const MAX_LABEL = 40
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])

/** `https://host[/prefix]` with no trailing slash or `/v1`; throws a user-readable Error. */
export function normalizeBaseUrl(input: string): string {
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    throw new Error('Enter a full URL such as https://llm.example.com')
  }
  if (url.username || url.password) throw new Error('Remove credentials from the URL')
  if (url.search || url.hash) throw new Error('Remove the query or fragment from the URL')
  const loopbackHttp = url.protocol === 'http:' && LOOPBACK.has(url.hostname)
  if (url.protocol !== 'https:' && !loopbackHttp) throw new Error('Use https (http is allowed only for localhost)')
  let path = url.pathname.replace(/\/+$/, '')
  if (path.endsWith('/v1')) path = path.slice(0, -3)
  return url.origin + path
}

export function validateInput(input: ConnectionInput, existing: readonly Connection[]): ConnectionInput & { autoLabel: boolean } {
  if (existing.length >= MAX_CONNECTIONS) throw new Error(`At most ${MAX_CONNECTIONS} connections`)
  const typed = input.label.trim()
  if (typed.length > MAX_LABEL) throw new Error(`Label is at most ${MAX_LABEL} characters`)
  const baseUrl = normalizeBaseUrl(input.baseUrl)
  return { label: typed || new URL(baseUrl).hostname, baseUrl, autoLabel: typed === '' }
}

export function newId(existing: readonly Connection[]): string {
  const taken = new Set(existing.map((c) => c.id))
  for (;;) {
    const id = `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
    if (!taken.has(id)) return id
  }
}

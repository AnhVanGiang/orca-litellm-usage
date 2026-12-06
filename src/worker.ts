import type { OrcaWorkerApi } from 'orca/worker'
import { newId, normalizeBaseUrl, validateInput, type Connection } from './connections'
import { candidates, resolveImport } from './env'
import { fetchUsage, type Failure } from './fetch'
import type { KeyUsage } from './parse'
import type { Result, Snapshot } from './protocol'
import { resolveSettings, type Settings } from './settings'
import { buildView, summarize, type Entry } from './view'

const CONNECTIONS = 'connections'
const CACHE = 'cache'
/** Mutable so tests can drop the manual-refresh gap. */
export const tuning = { minManualGapMs: 10_000 }
type Cached = { usage: KeyUsage; lastOkAt: number }
type Runtime = { failure: Failure | null; retryAt: number | null; hasKey: boolean }

const FALLBACK_POLL_MS = 5 * 60_000
const isConnection = (v: unknown): v is Connection => {
  const c = v as Partial<Connection> | null
  return typeof c === 'object' && c !== null && typeof c.id === 'string' && typeof c.label === 'string' && typeof c.baseUrl === 'string'
}

let dispose: () => void = () => {}

export default function activate(orca: OrcaWorkerApi): void {
  const runtime = new Map<string, Runtime>()
  /** Aliases seen during the current poll, applied together so two keys with one alias cannot both take it. */
  const aliases = new Map<string, string>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let lastManual = 0
  let inflight: AbortController | undefined
  let disposed = false

  const settings = async (): Promise<Settings> => resolveSettings(((await orca.settings.get()) ?? {}) as Record<string, unknown>)
  const loadConnections = async (): Promise<Connection[]> => {
    const v = await orca.storage.get(CONNECTIONS)
    return Array.isArray(v) ? v.filter(isConnection) : []
  }
  const loadCache = async (): Promise<Record<string, Cached>> => {
    const v = await orca.storage.get(CACHE)
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, Cached>) : {}
  }
  const keyName = (id: string) => `key:${id}`

  /** Every read-modify-write of storage runs through this chain, so two handlers never interleave. Do not nest calls. */
  let chain: Promise<unknown> = Promise.resolve()
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.then(fn)
    chain = run.catch(() => {})
    return run
  }
  /** Background work must never reject: Orca exits a worker on an unhandled rejection. Logs a fixed string only. */
  const guard = async (what: string, fn: () => Promise<unknown>): Promise<void> => {
    try {
      await fn()
    } catch {
      try {
        orca.log(`${what} failed`)
      } catch {
        // Nothing left to report to; never let the guard itself reject.
      }
    }
  }

  async function snapshot(): Promise<Snapshot> {
    const [s, conns, cache, protection] = await Promise.all([settings(), loadConnections(), loadCache(), orca.host.call('secrets.protection')])
    const now = Date.now()
    const t = { warnPercent: s.warnPercent, dangerPercent: s.dangerPercent, staleMs: s.staleMinutes * 60_000 }
    const views = await Promise.all(
      conns.map(async (c) => {
        const rt = runtime.get(c.id)
        const hasKey = rt?.hasKey ?? (await orca.secrets.get(keyName(c.id))) !== null
        const cached = cache[c.id]
        const entry: Entry = { hasKey, usage: cached?.usage ?? null, lastOkAt: cached?.lastOkAt ?? null, failure: rt?.failure ?? null, retryAt: rt?.retryAt ?? null }
        return buildView(c, entry, now, t)
      })
    )
    // Drop runtime state of connections that no longer exist (removed while a poll was running).
    const known = new Set(conns.map((c) => c.id))
    for (const id of [...runtime.keys()]) if (!known.has(id)) runtime.delete(id)
    const sum = summarize(views, t)
    await guard('status bar update', () => orca.host.call('statusBar.update', { id: 'summary', text: sum.text, tone: sum.tone, tooltip: sum.tooltip, visible: sum.visible }))
    return { connections: views, currencySymbol: s.currencySymbol, warnPercent: s.warnPercent, dangerPercent: s.dangerPercent, keyStorage: protection.status === 'os-keyring' ? 'ok' : 'unavailable' }
  }

  async function publish(): Promise<Snapshot> {
    const snap = await snapshot()
    orca.panels.post('usage.changed', snap)
    return snap
  }

  async function pollOne(c: Connection, s: Settings, signal: AbortSignal): Promise<void> {
    const key = await orca.secrets.get(keyName(c.id))
    if (signal.aborted) return
    if (key === null) {
      runtime.set(c.id, { failure: null, retryAt: null, hasKey: false })
      return
    }
    const prev = runtime.get(c.id)
    if (prev?.retryAt && prev.retryAt > Date.now()) return
    // Re-check the stored URL: storage is only trusted after the same rules as at add time.
    let baseUrl: string
    try {
      baseUrl = normalizeBaseUrl(c.baseUrl)
    } catch {
      runtime.set(c.id, { failure: 'malformed', retryAt: null, hasKey: true })
      return
    }
    const r = await fetchUsage(baseUrl, key, { fetch: globalThis.fetch, timeoutMs: s.timeoutSeconds * 1000, authHeader: s.authHeader, now: Date.now }, signal)
    if (signal.aborted) return
    if (r.kind === 'ok') {
      // Skip the write when the connection was removed while the request ran.
      const kept = await serial(async () => {
        if (signal.aborted || !(await loadConnections()).some((x) => x.id === c.id)) return false
        if (signal.aborted) return false
        const cache = await loadCache()
        cache[c.id] = { usage: r.usage, lastOkAt: Date.now() }
        await orca.storage.set(CACHE, cache as never)
        return true
      })
      if (!kept) return
      if (c.autoLabel && r.usage.alias) aliases.set(c.id, r.usage.alias.slice(0, 40))
      runtime.set(c.id, { failure: null, retryAt: null, hasKey: true })
    } else {
      runtime.set(c.id, { failure: r.state, retryAt: r.retryAfterMs ? Date.now() + r.retryAfterMs : null, hasKey: true })
    }
  }

  async function pollAll(): Promise<void> {
    inflight?.abort()
    const ctl = new AbortController()
    inflight = ctl
    const [s, conns] = await Promise.all([settings(), loadConnections()])
    await Promise.all(
      conns.map((c) =>
        pollOne(c, s, ctl.signal).catch(() => {
          if (!ctl.signal.aborted) runtime.set(c.id, { failure: 'malformed', retryAt: null, hasKey: true })
        })
      )
    )
    // A newer poll or deactivation took over; it publishes the result.
    if (ctl.signal.aborted) return
    await adoptAliases()
    await publish()
  }
  const poll = () => guard('poll', pollAll)

  async function adoptAliases(): Promise<void> {
    if (aliases.size === 0) return
    await serial(async () => {
      const conns = await loadConnections()
      let changed = false
      for (const c of conns) {
        const alias = aliases.get(c.id)
        if (!c.autoLabel || !alias || conns.some((x) => x.id !== c.id && x.label === alias)) continue
        c.label = alias
        c.autoLabel = false
        changed = true
      }
      aliases.clear()
      if (changed) await orca.storage.set(CONNECTIONS, conns as never)
    })
  }

  async function schedule(): Promise<void> {
    if (disposed) return
    let ms = FALLBACK_POLL_MS
    await guard('settings read', async () => {
      ms = (await settings()).pollMinutes * 60_000
    })
    if (disposed) return
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => void poll().finally(() => void schedule()), ms)
    ;(timer as { unref?: () => void }).unref?.()
  }

  const ok: Result = { ok: true }
  const fail = (e: unknown): Result => ({ ok: false, error: e instanceof Error ? e.message : 'Something went wrong' })

  async function refreshNow(): Promise<boolean> {
    const now = Date.now()
    if (now - lastManual < tuning.minManualGapMs) return false
    lastManual = now
    await poll()
    return true
  }

  orca.panels.handle('usage.get', () => snapshot())
  orca.panels.handle('usage.refresh', async () => {
    await refreshNow()
    return snapshot()
  })
  orca.commands.register('refresh', async () => ((await refreshNow()) ? 'Refreshed' : 'Refreshed a moment ago'))

  async function addConnection(label: string, baseUrl: string, key: string): Promise<Result> {
    try {
      if (!key.trim()) return fail(new Error('Enter a key'))
      await serial(async () => {
        const conns = await loadConnections()
        const valid = validateInput({ label, baseUrl }, conns)
        const id = newId(conns)
        await orca.secrets.set(keyName(id), key.trim())
        try {
          await orca.storage.set(CONNECTIONS, [...conns, { id, ...valid, pinned: false }] as never)
        } catch (e) {
          await orca.secrets.delete(keyName(id)).catch(() => {})
          throw e
        }
      })
      await guard('publish', publish)
      void poll()
      return ok
    } catch (e) {
      return fail(e)
    }
  }
  orca.panels.handle('connection.add', ({ label, baseUrl, key }) => addConnection(label, baseUrl, key))
  // Values are read here, in the worker; the panel only ever sees variable names and URLs.
  orca.panels.handle('env.candidates', () => candidates(process.env))
  orca.panels.handle('env.import', async ({ urlVar, keyVar, label }) => {
    try {
      const { baseUrl, key } = resolveImport(process.env, urlVar, keyVar)
      return await addConnection(label, baseUrl, key)
    } catch (e) {
      return fail(e)
    }
  })
  orca.panels.handle('connection.setKey', async ({ id, key }) => {
    try {
      if (!key.trim()) return fail(new Error('Enter a key'))
      await serial(async () => {
        if (!(await loadConnections()).some((c) => c.id === id)) throw new Error('Unknown connection')
        await orca.secrets.set(keyName(id), key.trim())
      })
      runtime.delete(id)
      await guard('publish', publish)
      void poll()
      return ok
    } catch (e) {
      return fail(e)
    }
  })
  orca.panels.handle('connection.pin', async ({ id, pinned }) => {
    try {
      await serial(async () => {
        const conns = await loadConnections()
        await orca.storage.set(CONNECTIONS, conns.map((c) => (c.id === id ? { ...c, pinned } : c)) as never)
      })
      await publish()
      return ok
    } catch (e) {
      return fail(e)
    }
  })
  orca.panels.handle('connection.remove', async ({ id }) => {
    try {
      await serial(async () => {
        await orca.secrets.delete(keyName(id))
        const conns = await loadConnections()
        await orca.storage.set(CONNECTIONS, conns.filter((c) => c.id !== id) as never)
        const cache = await loadCache()
        delete cache[id]
        await orca.storage.set(CACHE, cache as never)
      })
      runtime.delete(id)
      aliases.delete(id)
      await publish()
      return ok
    } catch (e) {
      return fail(e)
    }
  })

  const sub = orca.settings.onDidChange(() => {
    void guard('publish', publish)
    void schedule()
  })

  void poll().finally(() => void schedule())

  dispose = () => {
    disposed = true
    if (timer) clearTimeout(timer)
    inflight?.abort()
    sub.dispose()
  }
}

/** `WorkerModule.deactivate` is a module export; `mountWorker(...).deactivate()` calls it. */
export function deactivate(): void {
  dispose()
}

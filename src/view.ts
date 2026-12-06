import type { Connection } from './connections'
import type { Failure } from './fetch'
import type { KeyUsage } from './parse'

export type State = 'loading' | 'ok' | 'stale' | 'uncapped' | 'no-key' | Failure
export type Entry = { hasKey: boolean; usage: KeyUsage | null; lastOkAt: number | null; failure: Failure | null; retryAt: number | null }
export type Thresholds = { warnPercent: number; dangerPercent: number; staleMs: number }
export type Tone = 'neutral' | 'warning' | 'danger'

export type ConnectionView = {
  id: string
  label: string
  baseUrl: string
  pinned: boolean
  state: State
  usage: KeyUsage | null
  percentUsed: number | null
  remaining: number | null
  lastOkAt: number | null
  retryAt: number | null
}

export function buildView(c: Connection, e: Entry, now: number, t: Thresholds): ConnectionView {
  const usage = e.hasKey ? e.usage : null
  let state: State
  if (!e.hasKey) state = 'no-key'
  else if (e.failure) state = e.failure
  else if (!usage) state = 'loading'
  else if (e.lastOkAt === null || now - e.lastOkAt > t.staleMs) state = 'stale'
  else state = usage.maxBudget === null ? 'uncapped' : 'ok'
  const max = usage?.maxBudget ?? null
  return {
    id: c.id,
    label: c.label,
    baseUrl: c.baseUrl,
    pinned: c.pinned,
    state,
    usage,
    percentUsed: usage && max !== null ? Math.min((usage.spend / max) * 100, 999) : null,
    remaining: usage && max !== null ? Math.max(max - usage.spend, 0) : null,
    lastOkAt: e.hasKey ? e.lastOkAt : null,
    retryAt: e.retryAt
  }
}

export type Summary = { visible: boolean; text: string; tone: Tone; tooltip: string }

export function summarize(views: readonly ConnectionView[], t: Thresholds): Summary {
  if (!views.some((v) => v.state !== 'no-key')) return { visible: false, text: 'LLM', tone: 'neutral', tooltip: 'No keys added' }
  const pool = views.some((v) => v.pinned) ? views.filter((v) => v.pinned) : views
  const capped = pool.filter((v) => v.percentUsed !== null)
  const top = capped.reduce<number | null>((m, v) => (m === null || (v.percentUsed as number) > m ? (v.percentUsed as number) : m), null)
  let tone: Tone = 'neutral'
  if (top !== null && top >= t.dangerPercent) tone = 'danger'
  else if (top !== null && top >= t.warnPercent) tone = 'warning'
  if (views.some((v) => v.state === 'unauthorized')) tone = 'danger'
  // A cached percentage after a failure or stale data must not read as a calm, current number.
  const degraded = (v: ConnectionView) => !['ok', 'uncapped', 'loading', 'no-key'].includes(v.state)
  if (tone === 'neutral' && views.some(degraded)) tone = 'warning'
  const lines = views.map((v) => {
    if (v.percentUsed === null) return `${v.label}: ${v.state}`
    return `${v.label}: ${Math.round(v.percentUsed)}%${degraded(v) ? ` (${v.state})` : ''}`
  })
  return {
    visible: true,
    text: top === null ? 'LLM' : `LLM ${Math.round(top)}%`,
    tone,
    tooltip: top === null ? `No capped budget to show\n${lines.join('\n')}` : lines.join('\n')
  }
}

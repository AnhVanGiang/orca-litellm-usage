import type { AuthHeader } from './fetch'

export type Settings = {
  pollMinutes: number
  staleMinutes: number
  timeoutSeconds: number
  warnPercent: number
  dangerPercent: number
  currencySymbol: string
  authHeader: AuthHeader
}

export const DEFAULTS: Settings = {
  pollMinutes: 5,
  staleMinutes: 15,
  timeoutSeconds: 10,
  warnPercent: 70,
  dangerPercent: 90,
  currencySymbol: '$',
  authHeader: 'authorization-bearer'
}

const int = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : fallback

/** Defensive read: the manifest enforces ranges, but a stale or hand-edited store must not break polling. */
export function resolveSettings(raw: Record<string, unknown>): Settings {
  const warnPercent = int(raw.warnPercent, 1, 100, DEFAULTS.warnPercent)
  return {
    pollMinutes: int(raw.pollMinutes, 1, 60, DEFAULTS.pollMinutes),
    staleMinutes: int(raw.staleMinutes, 1, 1440, DEFAULTS.staleMinutes),
    timeoutSeconds: int(raw.timeoutSeconds, 2, 60, DEFAULTS.timeoutSeconds),
    warnPercent,
    dangerPercent: Math.max(int(raw.dangerPercent, 1, 100, DEFAULTS.dangerPercent), warnPercent),
    currencySymbol: typeof raw.currencySymbol === 'string' && raw.currencySymbol.length <= 4 ? raw.currencySymbol : DEFAULTS.currencySymbol,
    authHeader: raw.authHeader === 'x-litellm-api-key' ? 'x-litellm-api-key' : 'authorization-bearer'
  }
}

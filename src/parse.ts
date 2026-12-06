export type KeyUsage = {
  spend: number
  maxBudget: number | null
  budgetDuration: string | null
  resetAt: number | null
  alias: string | null
  expiresAt: number | null
  modelCount: number
  tpmLimit: number | null
  rpmLimit: number | null
}

export class ParseError extends Error {}

export const MAX_BODY_BYTES = 256 * 1024

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const nat = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null)
const str = (v: unknown, max: number): string | null => (typeof v === 'string' ? v.slice(0, max) : null)
const time = (v: unknown): number | null => {
  if (typeof v !== 'string') return null
  const t = Date.parse(v)
  return Number.isNaN(t) ? null : t
}

/** Allow-list copy: only the fields below leave this function; everything else is dropped. */
export function parseKeyInfo(text: string): KeyUsage {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new ParseError('invalid JSON')
  }
  if (!isObj(raw) || !isObj(raw.info)) throw new ParseError('missing info')
  const i = raw.info
  const spend = num(i.spend)
  if (spend === null || spend < 0) throw new ParseError('bad spend')
  const max = num(i.max_budget)
  return {
    spend,
    maxBudget: max !== null && max > 0 ? max : null,
    budgetDuration: str(i.budget_duration, 16),
    resetAt: time(i.budget_reset_at),
    alias: str(i.key_alias, 64),
    expiresAt: time(i.expires),
    modelCount: Array.isArray(i.models) ? Math.min(i.models.length, 50) : 0,
    tpmLimit: nat(i.tpm_limit),
    rpmLimit: nat(i.rpm_limit)
  }
}

import { normalizeBaseUrl } from './connections'

export type EnvCandidates = { urls: { name: string; url: string }[]; keys: { name: string }[] }
type Env = Record<string, string | undefined>

// Conventions, not a standard: only LITELLM-named variables are considered. Names are matched by
// pattern, never by value, so this is a best-effort filter: it must end in KEY or TOKEN and may not
// look admin-level (MASTER, SALT, ADMIN, ROOT). A virtual key is the only credential this plugin needs.
const lite = /litellm/i
const adminLike = /MASTER|SALT|ADMIN|ROOT/i
export const isUrlVar = (name: string): boolean => lite.test(name) && /URL|BASE|HOST|ENDPOINT/i.test(name) && !/(KEY|TOKEN)$/i.test(name) && !adminLike.test(name)
export const isKeyVar = (name: string): boolean => lite.test(name) && /(KEY|TOKEN)$/i.test(name) && !adminLike.test(name)

function safeUrl(value: string | undefined): string | null {
  if (!value) return null
  try {
    return normalizeBaseUrl(value)
  } catch {
    return null
  }
}

/** URL values are shown (not secret); keys are listed by name only. */
export function candidates(env: Env): EnvCandidates {
  const names = Object.keys(env).sort()
  return {
    urls: names.flatMap((name) => {
      const url = isUrlVar(name) ? safeUrl(env[name]) : null
      return url ? [{ name, url }] : []
    }),
    keys: names.filter((name) => isKeyVar(name) && (env[name] ?? '').trim() !== '').map((name) => ({ name }))
  }
}

/** Resolves the chosen variable names to values, re-checking the names so the panel cannot read arbitrary variables. */
export function resolveImport(env: Env, urlVar: string, keyVar: string): { baseUrl: string; key: string } {
  if (!isUrlVar(urlVar) || !isKeyVar(keyVar)) throw new Error('That variable cannot be imported')
  const baseUrl = safeUrl(env[urlVar])
  if (!baseUrl) throw new Error(`${urlVar} does not hold a valid URL`)
  const key = (env[keyVar] ?? '').trim()
  if (!key) throw new Error(`${keyVar} is empty`)
  return { baseUrl, key }
}

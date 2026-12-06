// The panel <-> worker contract. The panel receives view models only: never a key or raw response.
import type { EnvCandidates } from './env'
import type { ConnectionView } from './view'

export type Snapshot = { connections: ConnectionView[]; currencySymbol: string; warnPercent: number; dangerPercent: number; keyStorage: 'ok' | 'unavailable' }
export type Result = { ok: true } | { ok: false; error: string }

declare module 'orca' {
  interface PluginRequests {
    'usage.get': { output: Snapshot }
    'usage.refresh': { output: Snapshot }
    'connection.add': { input: { label: string; baseUrl: string; key: string }; output: Result }
    'connection.remove': { input: { id: string }; output: Result }
    'connection.setKey': { input: { id: string; key: string }; output: Result }
    'env.candidates': { output: EnvCandidates }
    'env.import': { input: { urlVar: string; keyVar: string; label: string }; output: Result }
    'connection.pin': { input: { id: string; pinned: boolean }; output: Result }
  }
  interface PluginPanelEvents {
    'usage.changed': Snapshot
  }
}

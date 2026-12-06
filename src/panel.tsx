import { atom, Badge, Button, Card, EmptyState, Heading, Input, plugin, Progress, read, Row, Select, set, Spinner, Stack, Switch, Text, type PanelContext } from 'orca'
import type { EnvCandidates } from './env'
import type { Snapshot } from './protocol'
import type { ConnectionView } from './view'

const snap = atom<Snapshot | null>(null)
// Not persisted: a typed key must never be written to plugin storage by the panel.
const form = atom({ label: '', baseUrl: '', key: '', error: '' })
const keyDraft = atom<Record<string, string>>({})
const message = atom<string>('')
const envc = atom<EnvCandidates | null>(null)
const envSel = atom({ urlVar: '', keyVar: '' })
const NONE = '__none'
const loadFailed = atom(false)
const removing = atom<string | null>(null)
const UNAVAILABLE = 'The plugin worker is not responding. Try again in a moment.'

/** Runs one worker request. A rejection becomes a message instead of an unhandled error or a stuck spinner. */
async function call<T extends { ok: boolean; error?: string }>(p: Promise<T>): Promise<T | null> {
  try {
    const r = await p
    set(message, r.ok ? '' : (r.error ?? 'Failed'))
    return r
  } catch {
    set(message, UNAVAILABLE)
    return null
  }
}

async function load(refresh: boolean): Promise<void> {
  try {
    set(snap, await plugin.request(refresh ? 'usage.refresh' : 'usage.get'))
    set(loadFailed, false)
    if (refresh) set(message, '')
  } catch {
    set(loadFailed, true)
    if (refresh) set(message, UNAVAILABLE)
  }
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('usage.changed', (s) => set(snap, s)))
  void load(false)
}

const TONE = { ok: 'success', uncapped: 'neutral', stale: 'warning', loading: 'neutral', 'no-key': 'warning', unauthorized: 'danger', 'rate-limited': 'warning', offline: 'warning', malformed: 'danger' } as const
const LABEL = { ok: 'OK', uncapped: 'No cap', stale: 'Stale', loading: 'Loading', 'no-key': 'No key', unauthorized: 'Key rejected', 'rate-limited': 'Rate limited', offline: 'Unreachable', malformed: 'Unexpected response' } as const

const money = (n: number, sym: string) => `${sym}${n.toFixed(2)}`
const ago = (t: number | null) => (t === null ? 'never' : `${Math.max(0, Math.round((Date.now() - t) / 60_000))} min ago`)

function ConnectionCard({ v, sym, warn, danger }: { v: ConnectionView; sym: string; warn: number; danger: number }) {
  const drafts = read(keyDraft)
  const confirming = read(removing) === v.id
  const u = v.usage
  const dim = v.state !== 'ok' && v.state !== 'uncapped'
  return (
    <Card title={v.label} description={v.baseUrl}>
      <Stack gap="sm">
        <Row justify="between">
          <Badge tone={TONE[v.state]}>{LABEL[v.state]}</Badge>
          <Switch label="Pin to status bar" checked={v.pinned} onChange={(pinned) => void call(plugin.request('connection.pin', { id: v.id, pinned }))} />
        </Row>
        {v.state === 'loading' ? <Spinner label="Loading usage" /> : null}
        {u ? (
          <Stack gap="xs">
            <Text muted={dim}>
              Spent {money(u.spend, sym)}
              {u.maxBudget !== null ? ` of ${money(u.maxBudget, sym)} · ${money(v.remaining ?? 0, sym)} left` : ' · no budget cap'}
            </Text>
            {v.percentUsed !== null ? <Progress label={`${Math.round(v.percentUsed)}% used`} labelHidden value={Math.min(v.percentUsed, 100)} /> : null}
            {v.percentUsed !== null ? <Text size="xs" muted>{`${Math.round(v.percentUsed)}% used${v.percentUsed >= danger ? ' · over danger threshold' : v.percentUsed >= warn ? ' · over warning threshold' : ''}`}</Text> : null}
            <Text size="xs" muted>
              {u.resetAt ? `Resets ${new Date(u.resetAt).toLocaleString()} · ` : ''}Last updated {ago(v.lastOkAt)}
            </Text>
          </Stack>
        ) : null}
        {v.state === 'rate-limited' && v.retryAt ? <Text size="xs" muted>Retry after {new Date(v.retryAt).toLocaleTimeString()}</Text> : null}
        {v.state === 'unauthorized' ? <Text size="xs">The gateway rejected this key. Replace it below.</Text> : null}
        <Input label="Replace key" type="password" value={drafts[v.id] ?? ''} onChange={(value) => set(keyDraft, { ...drafts, [v.id]: value })} onSubmit={(value) => { void call(plugin.request('connection.setKey', { id: v.id, key: value })); set(keyDraft, { ...drafts, [v.id]: '' }) }} />
        <Row gap="xs">
          <Button
            variant="ghost"
            onPress={() => {
              if (!confirming) return set(removing, v.id)
              set(removing, null)
              void call(plugin.request('connection.remove', { id: v.id }))
            }}
          >
            {confirming ? 'Confirm: delete this connection and its key' : 'Remove'}
          </Button>
          {confirming ? <Button variant="ghost" onPress={() => set(removing, null)}>Cancel</Button> : null}
        </Row>
      </Stack>
    </Card>
  )
}

export default function Panel() {
  const s = read(snap)
  const f = read(form)
  const msg = read(message)
  const env = read(envc)
  const sel = read(envSel)
  const failed = read(loadFailed)
  return (
    <Stack gap="md">
      <Row justify="between">
        <Heading>LiteLLM Usage</Heading>
        <Button onPress={() => void load(true)}>Refresh</Button>
      </Row>
      {msg ? <Text size="xs">{msg}</Text> : null}
      {s === null && !failed ? <Spinner label="Loading" /> : null}
      {s === null && failed ? (
        <Stack gap="xs">
          <Text size="xs">{UNAVAILABLE}</Text>
          <Button onPress={() => void load(false)}>Retry</Button>
        </Stack>
      ) : null}
      {s && s.connections.length === 0 ? <EmptyState title="No connections yet" description="Add a LiteLLM gateway URL and a virtual key below." /> : null}
      {s?.connections.map((v) => <ConnectionCard key={v.id} v={v} sym={s.currencySymbol} warn={s.warnPercent} danger={s.dangerPercent} />)}
      <Card title="Add connection">
        <Stack gap="sm">
          <Input label="Label (optional)" placeholder="Defaults to the key's alias" value={f.label} onChange={(label) => set(form, { ...f, label })} />
          <Input label="Base URL" placeholder="https://llm.example.com" value={f.baseUrl} onChange={(baseUrl) => set(form, { ...f, baseUrl })} />
          <Input label="Virtual key" type="password" value={f.key} onChange={(key) => set(form, { ...f, key })} />
          <Button
            onPress={async () => {
              const r = await call(plugin.request('connection.add', { label: f.label, baseUrl: f.baseUrl, key: f.key }))
              if (r?.ok) set(form, { label: '', baseUrl: '', key: '', error: '' })
            }}
          >
            Add
          </Button>
          <Button variant="ghost" onPress={() => void plugin.request('env.candidates').then((c) => set(envc, c), () => set(message, UNAVAILABLE))}>
            Import from environment
          </Button>
          {env && env.keys.length === 0 ? <Text size="xs" muted>No LITELLM key variables found in Orca's environment (variables that look like admin keys are skipped).</Text> : null}
          {env && env.keys.length > 0 && env.urls.length === 0 ? <Text size="xs" muted>Found keys but no LITELLM URL variable.</Text> : null}
          {env && env.keys.length > 0 && env.urls.length > 0 ? (
            <Stack gap="xs">
              <Select label="URL variable" value={sel.urlVar || NONE} options={[{ value: NONE, label: 'Choose a variable' }, ...env.urls.map((u) => ({ value: u.name, label: `${u.name} (${new URL(u.url).host})` }))]} onChange={(urlVar) => set(envSel, { ...sel, urlVar: urlVar === NONE ? '' : urlVar })} />
              <Select label="Key variable" value={sel.keyVar || NONE} options={[{ value: NONE, label: 'Choose a variable' }, ...env.keys.map((k) => ({ value: k.name, label: k.name }))]} onChange={(keyVar) => set(envSel, { ...sel, keyVar: keyVar === NONE ? '' : keyVar })} />
              <Button
                onPress={async () => {
                  if (!sel.urlVar || !sel.keyVar) return set(message, 'Choose a URL variable and a key variable')
                  const r = await call(plugin.request('env.import', { urlVar: sel.urlVar, keyVar: sel.keyVar, label: f.label }))
                  if (r?.ok) set(envc, null)
                }}
              >
                Import
              </Button>
            </Stack>
          ) : null}
        </Stack>
      </Card>
      {s?.keyStorage === 'unavailable' ? <Text size="xs">This machine has no secure key store, so keys cannot be saved.</Text> : null}
    </Stack>
  )
}

<img src="assets/icon.png" alt="LiteLLM Usage icon" width="96" align="right">

# LiteLLM Usage

An Orca plugin that shows budget and usage for your LiteLLM virtual keys, in a sidebar panel and a status-bar item. It reads the `/key/info` response shape of LiteLLM's proxy and tolerates missing fields, so it should work with any recent deployment; it has been tried against two real gateways only. You add a connection (label, base URL, key) and the plugin polls `GET <base URL>/key/info` for it.

## What it shows

One card per connection: spend, max budget, remaining, percent used, reset time and last refresh. Cards show clear states for loading, stale data, a missing key, a rejected key, rate limiting, an unreachable gateway, an unexpected response, and keys with no budget cap. When a refresh fails, the last good numbers stay on the card, dimmed.

The status-bar item reads `LLM <percent>%` for the highest budget use among your pinned connections (all connections if none are pinned). It turns to warning and danger tones at the thresholds in Settings, and is hidden until you add a key. Pressing it refreshes now. When a gateway is unreachable or the numbers are stale, the tone turns to warning and the tooltip names the state next to the cached percentage.

<p>
  <img src="docs/images/panel.png" alt="Panel with two connection cards: one at 32% used, one at 82% with a warning" width="320">
  <img src="docs/images/add-connection.png" alt="Add connection form with optional label, base URL and key" width="320">
</p>

The status-bar item shows the highest use among pinned connections:

<img src="docs/images/status-bar.png" alt="Status bar item reading LLM 32%" width="160">

(Screenshots use synthetic data from a local fake gateway, in the dark theme.)

## Install and use

Requires Orca 1.4.248 or later.

```
orca plugin install AnhVanGiang/orca-litellm-usage
```

Orca prints what the plugin may do and a fingerprint of its code. Repeat the command with `--approve <fingerprint>` to confirm. The plugin asks for its own storage, secrets and settings only, but it is a trusted worker: it runs as your user (see Privacy).

`orca plugin list` shows the plugin key (for example `author.litellm-usage`). Use it for `orca plugin update <key>` (or `orca plugin update --all`), `orca plugin uninstall <key>` and `orca plugin logs <key>`.

Open the **LiteLLM Usage** panel, enter a base URL and virtual key under **Add connection**, and press **Add**. The label is optional: it starts as the hostname and becomes the key's alias after the first refresh, unless another connection already uses that label.

**Manage connections** from each card: the **Pin to status bar** switch chooses which connections feed the status bar, **Replace key** swaps the stored key, **Remove** (asks to confirm) deletes the connection and its key, and **Refresh** at the top polls now. Connections use their own label, URL and key, so one gateway can appear several times with different keys.

**Import from environment** lists environment variables whose names contain `LITELLM` (any case): URL variables also contain `URL`, `BASE`, `HOST` or `ENDPOINT`. Pick a URL variable and a key variable and press **Import** (it uses whatever is in the Label field); the worker reads the values itself, so the panel only ever shows variable names and URLs. The filter works on names only: a variable must contain `LITELLM`, end in `KEY` or `TOKEN`, and not contain `MASTER`, `SALT`, `ADMIN` or `ROOT`. It cannot tell what a value really is, so pick a virtual key. A key with admin rights works but should not be used here. Nothing is preselected. Orca's worker only sees the environment Orca itself was started with: if Orca was launched from the Dock or Finder, your shell variables are not there and the list is empty. Start Orca from a shell that has them, or use the form.

- The URL can include a trailing `/v1`; the plugin strips it, because `/key/info` lives at the root.
- `https` is required. `http` is accepted only for `localhost`, `127.0.0.1` and `::1`.
- The same URL can be added more than once with different keys. Up to 8 connections.
- Keys are stored in Orca's encrypted plugin secrets and are never shown again. If the machine has no secure key store, the panel says so and keys cannot be saved.

## Set up with a coding agent

Paste this into Claude Code, Codex or any agent that can run shell commands in the terminal where your `LITELLM_*` variables are set. It finds the variables, asks you to confirm, and adds the connections without ever printing a key.

```text
Set up the Orca "LiteLLM Usage" plugin for me. Rules first:
- Never print, echo, log or paste any key value. Work with environment variable NAMES only.
- Never use variables with MASTER, SALT, ADMIN or ROOT in the name (admin keys). Never run any key-fetching command from another tool's config.
- Only add https URLs (http only for localhost).

Steps:
1. Run `orca plugin list --json` and find the plugin whose name is "LiteLLM Usage". Note its pluginKey and whether isDev is true. If isDev is false, stop and tell me: add connections in the plugin's panel instead, or load it with `orca plugin dev load <folder>`.
2. List candidate variable names: `env | cut -d= -f1 | grep -i litellm`. For URL-like variables (URL, BASE, HOST, ENDPOINT) show the host only; for key-like variables (KEY, TOKEN) show the name only.
3. Show me a table of proposed connections (URL variable, key variable, label) and wait for me to confirm or edit it. Leave the label blank if I have no preference; the plugin then uses the key's alias.
4. For each confirmed row, add it. Read the key inside the shell so it never appears in your output (the URL variable's value is not secret):
   data=$(URLVAR=<URL variable name> KEYVAR=<key variable name> python3 -c "import os,json;print(json.dumps({'label':'<label or empty>','baseUrl':os.environ[os.environ['URLVAR']],'key':os.environ[os.environ['KEYVAR']]}))")
   orca plugin dev request <pluginKey> connection.add --data "$data" --json
   The answer should be {"ok": true}; report any error text as is.
5. Wait about 10 seconds, then run `orca plugin dev request <pluginKey> usage.get --json` and report, per connection: label, state, and percent used. Do not print anything else from the response.
6. If a state is "unauthorized" or "malformed", tell me which connection and stop. Do not try other keys.
```

Notes: `orca plugin dev request` only works for plugins loaded as development plugins, and it passes the key as a command-line argument, so the key is briefly visible to other processes on your machine. For a normally installed plugin, use the panel form or **Import from environment**.

## Settings

| Setting | Default | Meaning |
|---|---|---|
| `pollMinutes` | 5 | Refresh interval (1-60) |
| `staleMinutes` | 15 | Mark data stale after this long |
| `timeoutSeconds` | 10 | Per-request timeout |
| `warnPercent` | 70 | Status-bar warning tone from this percent; cards add a text note |
| `dangerPercent` | 90 | Danger tone from this percent. A rejected key forces danger regardless |
| `currencySymbol` | `$` | Symbol shown before amounts |
| `authHeader` | `authorization-bearer` | Or `x-litellm-api-key`, for proxies that need it |

## Privacy

- `/key/info` returns sensitive fields, including key material. The worker parses the response and copies only an allow-list of display fields (spend, budget, budget duration, reset, alias, expiry, model count, rate caps). Everything else is discarded and never stored, logged or sent to the panel.
- Errors map to fixed states. Response bodies, headers and URLs are never put in messages or logs.
- Requests go only to the host of each connection, with redirects refused, so a key cannot be forwarded elsewhere.
- Read-only: the plugin never calls an endpoint that changes anything.
- Trust model: the worker is trusted code running as your user. Besides Orca's storage, secrets and settings it makes HTTPS requests to your connection hosts and reads `process.env` for the optional import. `src/fetch.ts` and `src/worker.ts` are short; read them before installing.

Not affiliated with LiteLLM or Orca. Report security problems through the repository's private vulnerability reporting or an issue that omits any key or URL.

## Adapting

Change behavior from Settings first. For anything else, each concern is one small file:

- `src/connections.ts`: URL rules, label and count limits.
- `src/parse.ts`: the field allow-list (`KeyUsage` and `parseKeyInfo`).
- `src/fetch.ts`: the request path (`/key/info`), headers, size cap and error mapping. `fetchUsage` is the seam to replace for another API.
- `src/view.ts`: state precedence and the status-bar summary.

**Add a field:** add it to `KeyUsage` and `parseKeyInfo`, add a case in `src/parse.test.ts`, then show it in `src/panel.tsx`.

## Troubleshooting

| Card shows | Meaning | Fix |
|---|---|---|
| Key rejected | The gateway answered 401 or 403 | Paste a valid virtual key into **Replace key**. The key must be allowed to call `/key/info`. |
| Unreachable | Timeout, DNS or TLS failure | Check the URL, your network and VPN. |
| Unexpected response | Not JSON, wrong shape, over 256 KiB, an HTTP error, or a redirect | The base URL probably points at something other than a LiteLLM proxy. The plugin never follows redirects, so use the final URL. A path prefix is kept; only a trailing `/v1` is removed. |
| Rate limited | The gateway answered 429 | The plugin waits for `Retry-After` (1 to 15 minutes) before asking again. |
| Stale | The last good numbers are older than the stale setting | Press Refresh. If it stays stale, see the state above. |
| No key | The secret store has no key for this connection | Use **Replace key**. |

Logs: `orca plugin logs litellm-usage`. The plugin logs fixed messages only, never a key, URL or response body.

## Limits

No spend history or charts, no live TPM/RPM (`/key/info` only reports configured caps), no custom endpoint paths or per-connection polling, no key rotation or failover.

## Development

```
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
npm install && npm run typecheck   # needs Node and the orca CLI; writes .orca/types, then runs tsc
```

`.orca/types` is generated by `orca plugin types .` and is not committed. `orca plugin check` renders canned snapshots and makes no network request.

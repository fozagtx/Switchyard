# Discovery — real config layouts on this machine

Recorded 2026-12-20 before any code was written. No live config file was modified.

## Claude Code

| Field | Value |
|---|---|
| Config path | `~/.claude/settings.json` |
| Format | JSON |
| Key holding the model | top-level `"model"` (live value at discovery: `"auto[1m]"`) |
| Nexus snapshot | `~/.nexus/claude/provider-backup.json` |
| Snapshot shape | `{ "configPath": "/Users/<user>/.claude/settings.json", "snapshot": { "existed": true, "raw": "<original file text>", "mode": 384, "gid": 20 } }` |
| Nexus-routed marker | `env.ANTHROPIC_BASE_URL` = `https://api.fireworks.ai/inference` **and** a managed signal: a Nexus snapshot exists, or `modelPicker.fireconnectManaged === true`, or `env.ANTHROPIC_CUSTOM_HEADERS` carries `X-Fireworks-Api-Key`, or `env.CLAUDE_CODE_PLUGIN_DIRS` points into `~/.nexus/` |

Note: the PRD assumed `~/.claude.json`. That file exists (mostly per-project
state and MCP servers) but has no `model` key. The model key lives in
`~/.claude/settings.json`, which is also the file Nexus's own code names
(`USER_SETTINGS_RELATIVE_PATH = ".claude/settings.json"`) and the file its
snapshot points at. Switchyard targets `~/.claude/settings.json`.

### Diff: Nexus snapshot (before) vs live file (after)

Keys Nexus added or changed when it routed Claude Code:

- `model`: `"opus"` → `"auto[1m]"`
- `env.ANTHROPIC_BASE_URL`: added `https://api.fireworks.ai/inference`
- `env.ANTHROPIC_CUSTOM_HEADERS`: added (carries `X-Fireworks-Api-Key` and `X-Title`)
- `env.CLAUDE_CODE_PLUGIN_DIRS`: added `.../.nexus/cli/packages/setup-cli/mods/ultrafast-fireworks`
- `env.ENABLE_TOOL_SEARCH`, `env.CLAUDE_CODE_DISABLE_ADAPTIVE_THINKING`,
  `env.CLAUDE_CODE_DISABLE_EXPLORE_INHERIT_CAP`: added
- `modelPicker.fireconnectManaged`, `modelPicker.options`, `modelPicker.replaceBuiltInOptions`: added

Only the top-level `model` key is what Switchyard changes.

## OpenCode

| Field | Value |
|---|---|
| Config path | `~/.config/opencode/opencode.json` |
| Format | JSON (not TOML; no TOML parser needed) |
| Key holding the model | top-level `"model"` (live value at discovery: `"nexus-fireworks/auto"`, a `provider/model` string) |
| Nexus snapshot | `~/.nexus/opencode/config-backup.<hash>.json` |
| Snapshot shape | same `{ "configPath": ..., "snapshot": { "existed", "raw", "mode", "gid" } }` shape as Claude |
| Nexus-routed marker | a `nexus-*` provider entry in `provider` and/or `providers` (e.g. `nexus-fireworks`, `nexus-azure`), or `model` prefixed `nexus-fireworks/` |

### Diff: Nexus snapshot (before) vs live file (after)

- `model`: absent → `"nexus-fireworks/auto"`
- `provider["nexus-fireworks"]`: added (v1 shape: `name`, `npm`, `options.apiKey`, `options.baseURL`, `options.headers`, `models`)
- `providers["nexus-fireworks"]`: added (v2 mirror shape: `package`, `settings`)
- `providers.venice`: pre-existing user provider, unchanged

## Consequences for the build

- Both files are JSON. `smol-toml` is not installed.
- Both live files are mode `0600`.
- Both live files contain live API key values (in `env.ANTHROPIC_CUSTOM_HEADERS`
  and `provider.nexus-fireworks.options.apiKey`). Switchyard never prints key
  values, only the location they come from, and writes preserve them byte for byte.
- OpenCode's config is ~35 KB and user-owned; `use opencode` must change only the
  top-level `model` value span, not re-serialise the document.
- Node on this machine is v26.13.1; the project targets Node 22 or newer.

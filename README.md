<h1 align="center">switchyard</h1>

<p align="center">
  <img src="https://img.shields.io/badge/node-%E2%89%A522-339933" alt="Node 22 or later">
  <img src="https://img.shields.io/badge/tests-15%20passing-brightgreen" alt="15 tests passing">
  <img src="https://img.shields.io/badge/network%20requests-none-blue" alt="No network requests">
  <img src="https://img.shields.io/badge/credentials-held-none-lightgrey" alt="Holds no credentials">
</p>

switchyard shows which model every coding agent on your machine is pointed at, and changes any of them safely. One command reads Claude Code and OpenCode side by side: provider, model, where the key comes from, whether the agent is running, and whether Nexus is routing it. One command writes a new model into either agent's config behind a lock, with a temp file and a rename, so an interrupted run leaves either the old file or the new one.

It never prints a key, never sends a request, and never rewrites bytes it was not asked to change. `use` edits only the value of the top-level `model` key; keys, ordering, indentation and every other value stay byte-identical.

<p align="center">
  <img src="assets/status.svg" alt="switchyard status showing claude on auto[1m] and opencode on nexus-fireworks/auto, both live and routed by Nexus" width="900">
  <br><sub>Real <code>switchyard status</code> output on the build machine: both agents live, both routed by Nexus.</sub>
  <br><sub>README layout modelled on <a href="https://github.com/fozagtx/charon">fozagtx/charon</a>.</sub>
</p>

## Use it

switchyard runs on macOS, Linux and Windows with Node 22 or later. There is no build step: TypeScript runs through `tsx`. It holds no credentials and needs none.

### 1. Install

```bash
git clone https://github.com/fozagtx/Switchyard && cd Switchyard
npm ci
npm link          # optional: puts `switchyard` on your PATH
switchyard status
```

Without `npm link`, use `npm run switchyard -- status`. With zsh, `alias sw=switchyard` makes it `sw status`.

### 2. Try it without touching your configs

Every path comes from `HOME`, so point it at a throwaway directory:

```bash
DEMO=$(mktemp -d)
mkdir -p "$DEMO/.claude" "$DEMO/.config/opencode"
cp test/fixtures/claude-settings.json "$DEMO/.claude/settings.json"
cp test/fixtures/opencode.json "$DEMO/.config/opencode/opencode.json"
HOME="$DEMO" switchyard status
HOME="$DEMO" switchyard use claude claude-sonnet-4-5-20250929
HOME="$DEMO" switchyard status
```

### 3. Change a model

```bash
switchyard use claude claude-sonnet-4-5-20250929
switchyard use opencode                 # lists models from opencode.json, pick by number
switchyard snapshot                     # save both configs
switchyard restore <id>                 # put both back byte for byte
switchyard restore nexus                # put back the pre-Nexus originals from ~/.nexus/
```

If the agent is running, `use` still writes the file and then tells you the running process is still holding its previous settings.

## How it works

1. **Read the command.** `commander` parses `status`, `watch`, `use`, `snapshot`, `restore` and generates `--help`. Touches no files.
2. **One module per agent.** [`src/agents/claude.ts`](src/agents/claude.ts) and [`src/agents/opencode.ts`](src/agents/opencode.ts) each know their config path, how to read a model out of it, how to write one back, and which models their config mentions. [`src/agents.ts`](src/agents.ts) discovers every module in `src/agents/`, so a third agent is one new file and nothing else.
3. **Safe write.** [`src/safe-write.ts`](src/safe-write.ts) takes an exclusive-create lock at `~/.switchyard/write.lock` (stale locks from dead PIDs are broken), refuses a read-only target before creating anything, writes a temp file in the same directory, fsyncs it, renames it over the target, fsyncs the directory, and releases the lock. Every write goes through this one function.
4. **Surgical edit.** [`src/json-edit.ts`](src/json-edit.ts) walks the raw text with a string-aware depth counter to find the byte span of the top-level `model` value and replaces only that span, then re-parses the result before anything is written. A config it does not recognise reads `unknown`, exits 0, and is left untouched.
5. **What is running.** [`src/running.ts`](src/running.ts) asks `ps-list` for the process table and matches each agent's process names, which is where the `live` marker comes from.
6. **Nexus.** [`src/nexus.ts`](src/nexus.ts) reads the snapshots Nexus keeps under `~/.nexus/` in its own format, and the agent modules use the same managed-signal logic Nexus uses to decide whether an agent is routed.

## Measured results

On this machine (macOS, Node 26.13.1), against the real configs and in the test suite:

| Measure | Result |
|---------|-------:|
| Acceptance tests | 15 of 15 pass (`npm test`) |
| Bytes changed by `use` outside the model value | 0 |
| Configs restored byte for byte after snapshot, use, restore | 2 of 2 |
| Writes lost or corrupted when killed mid-write | 0 |
| Network requests made by the tool | 0 |
| Key values printed | 0 |
| Agents added per new module in `src/agents/` | 1 |

Before and after a `use` call, run in a throwaway `HOME` holding the two fixture configs:

```
$ switchyard status
┌──────────┬───────────┬──────────────────────┬──────────────────────────────────────────────┬─────────┬───────┐
│ Agent    │ Provider  │ Model                │ Key source                                   │ Running │ Nexus │
├──────────┼───────────┼──────────────────────┼──────────────────────────────────────────────┼─────────┼───────┤
│ claude   │ anthropic │ opus                 │ Claude Code login                            │ live    │ -     │
├──────────┼───────────┼──────────────────────┼──────────────────────────────────────────────┼─────────┼───────┤
│ opencode │ venice    │ venice/llama-3.3-70b │ opencode.json provider.venice.options.apiKey │ live    │ -     │
└──────────┴───────────┴──────────────────────┴──────────────────────────────────────────────┴─────────┴───────┘

$ switchyard use claude claude-sonnet-4-5-20250929
claude model set to claude-sonnet-4-5-20250929 (/tmp/switchyard-demo.XXXXXX/.claude/settings.json)
note: a running claude process is still holding its previous settings; restart it to pick up the change.

$ switchyard status
┌──────────┬───────────┬────────────────────────────┬──────────────────────────────────────────────┬─────────┬───────┐
│ Agent    │ Provider  │ Model                      │ Key source                                   │ Running │ Nexus │
├──────────┼───────────┼────────────────────────────┼──────────────────────────────────────────────┼─────────┼───────┤
│ claude   │ anthropic │ claude-sonnet-4-5-20250929 │ Claude Code login                            │ live    │ -     │
├──────────┼───────────┼────────────────────────────┼──────────────────────────────────────────────┼─────────┼───────┤
│ opencode │ venice    │ venice/llama-3.3-70b       │ opencode.json provider.venice.options.apiKey │ live    │ -     │
└──────────┴───────────┴────────────────────────────┴──────────────────────────────────────────────┴─────────┴───────┘
```

("live" appeared because a Claude Code process was running on the machine at the time; the warning is real.)

Run the tests:

```bash
npm test
```

```
✔ 4: use claude <model> writes the model and leaves every other byte identical
✔ 6: use killed mid-write leaves the original file intact and parseable
✔ 10: snapshot then use then restore restores both configs byte for byte
✔ 1: status shows one row per agent with the model from its file
✔ 2: a missing config shows as not installed and the other row is unaffected
✔ 3: an unrecognised config reads unknown with exit code 0 and is left untouched
✔ 5: use on a missing config exits non-zero, names the agent, creates no file
✔ 7: use while the lock is held exits with a message naming the lock and never writes
✔ 8: a running agent's row is marked live
✔ 9: use on a running agent writes the file and says the process still holds previous settings
✔ 11: use with an unknown agent lists the agents Switchyard knows
✔ 12: use on a read-only config fails with a permission message and leaves nothing behind
✔ extra: status after use reports exactly the model that use was given
✔ Nexus integration: status shows agents routed by Nexus and restore from the Nexus snapshot reproduces each config byte for byte
✔ extra: use opencode with no model lists models from its config and writes the numbered pick
ℹ tests 15
ℹ pass 15
ℹ fail 0
```

Each test runs the CLI against its own `mkdtemp` home directory, so no real config is touched. The **Nexus integration** test is the one that shows the Nexus integration does something: given `~/.nexus/` snapshots in Nexus's real format, `status` shows both agents as routed, `restore nexus` reproduces each pre-Nexus config byte for byte, and `status` then shows neither as routed.

## Commands

| Command | Purpose |
|---------|---------|
| `switchyard status` | One table: agent, provider, model, key source, running, Nexus routing |
| `switchyard watch [--interval <ms>]` | Redraw that table until interrupted (default 2000 ms) |
| `switchyard use <agent> <model>` | Write the model into that agent's config behind a lock; omit `<model>` to pick from a list |
| `switchyard snapshot` | Copy both config files into `~/.switchyard/snapshots/<id>/` |
| `switchyard restore <id>` | Write a snapshot's configs back; `restore nexus` or `restore nexus:<agent>` restores from `~/.nexus/` |

A missing config shows as **not installed** and `use` on it exits non-zero naming the agent. A running agent shows as **live**. An unknown layout reads **unknown** and is left untouched.

## Supported agents

Filled in from reading this machine's real files; see [`docs/discovery.md`](docs/discovery.md) for the snapshot-vs-live diffs.

| Agent | Config path | Format | Key holding the model | Nexus-routed marker | Module |
|---|---|---|---|---|---|
| Claude Code | `~/.claude/settings.json` | JSON | top-level `"model"` | `env.ANTHROPIC_BASE_URL` = `https://api.fireworks.ai/inference` plus a managed signal (Nexus snapshot exists, `modelPicker.fireconnectManaged`, `X-Fireworks-Api-Key` header, or `CLAUDE_CODE_PLUGIN_DIRS` under `~/.nexus/`) | [`src/agents/claude.ts`](src/agents/claude.ts) |
| OpenCode | `~/.config/opencode/opencode.json` | JSON (not TOML) | top-level `"model"` (`provider/model` string) | a `nexus-*` provider entry in `provider` / `providers` (e.g. `nexus-fireworks`), or `model` prefixed `nexus-` | [`src/agents/opencode.ts`](src/agents/opencode.ts) |

Note: the PRD assumed Claude Code's model lived in `~/.claude.json`. Discovery showed that file has no `model` key; the model, and the file Nexus snapshots, is `~/.claude/settings.json`.

## How Nexus was used

Discovery on this machine (2026-12-20) showed both agents routed through Nexus:

- **Claude Code**: model `auto[1m]` ("Nexus Auto"), provider `fireworks`, key sourced from `env.ANTHROPIC_CUSTOM_HEADERS` (`X-Fireworks-Api-Key`) in `~/.claude/settings.json`, with Nexus's snapshot of the pre-Nexus original at `~/.nexus/claude/provider-backup.json`.
- **OpenCode**: model `nexus-fireworks/auto`, provider `nexus-fireworks` (`opencode.json` `provider.nexus-fireworks.options.apiKey`), with Nexus's snapshot at `~/.nexus/opencode/config-backup.305926329f8ae6f6.json`.

Switchyard reads those Nexus snapshots directly (no network, no key): `status` shows whether Nexus is routing each agent, and `restore nexus` writes the pre-Nexus original back byte for byte.

> **Fill in before submitting (not written by the build agent):** the specific tasks routed through Nexus during the build, and links to usage screenshots. The build agent did not route work through Nexus itself and did not invent this part.

## What is stubbed

Nothing in the product path is seeded or faked. The test seams and demo choices, disclosed plainly:

- **`SWITCHYARD_TEST_PROCESSES`** — when set (e.g. `claude,node`), `src/running.ts` uses that list instead of calling `ps-list`, so tests 8 and 9 are deterministic. Unset, it reads the real process table with `ps-list`. Verified by hand on this machine: `ps-list` reports `claude` and `opencode`.
- **`SWITCHYARD_TEST_HOLD_BEFORE_RENAME`** — test 6's seam. When set, `src/safe-write.ts` pauses after the temp file is written and fsynced, just before the rename, prints `SWITCHYARD_HOLD_BEFORE_RENAME <tmp>` to stderr, and waits. The test SIGKILLs the process there and asserts the original file is intact. Inert unless the variable is set.
- **`HOME`** — every path is derived from `process.env.HOME`, so tests (and the README demo) point it at an `mkdtemp` directory. No test writes to a real config.
- **Fixtures** — `test/fixtures/*.json` contain obviously fake keys (`fake-fireworks-key-not-real`, `fake-venice-key-not-real`), never real ones.
- **Screenshot** — `assets/status.svg` is the real `switchyard status` output from this machine rendered to SVG, not a hand-drawn mockup.
- **Nexus snapshots in the Nexus test** — constructed in Nexus's real on-disk format (`{ configPath, snapshot: { existed, raw, mode, gid } }`), matching the shape read from `~/.nexus/` on this machine.
- **Not implemented** — `@opentui/solid` watch UI (deliberately out of the critical path; `watch` is a plain redraw).

# Switchyard

See which model every coding agent is pointed at, and change any of them safely.

![switchyard status](docs/screenshot.svg)

## Problem

A developer running several coding agents cannot see which model any of them is pointed at right now. Each agent keeps its own configuration in its own file, in its own format, in its own location, and nothing reads across them. So the only record of what your agents are set to is the config files themselves, and those change every time a router, an installer or an update rewrites one.

## Install and run

Requires **Node 22 or newer** (built and tested on Node 26.13.1) and npm. No build step: TypeScript runs through `tsx`.

```sh
git clone <your-fork-or-repo-url> switchyard
cd switchyard
npm ci
npm run switchyard -- status
```

To run the tests:

```sh
npm test
```

Optional, to put `switchyard` on your PATH:

```sh
npm link
switchyard status
```

`npm run switchyard -- <args>` and `npx tsx src/cli.ts <args>` are the same thing.

## Commands

| Command | What it does |
|---|---|
| `switchyard status` | Prints one table: agent, provider, model, where its key comes from, and whether that agent is running (plus whether Nexus is routing it) |
| `switchyard watch` | Redraws that table on an interval until interrupted (`--interval <ms>`, default 2000) |
| `switchyard use <agent> <model>` | Writes the model into that agent's config file, behind a lock. Omit `<model>` (`switchyard use opencode`) to list the models found in that agent's config and pick one by number |
| `switchyard snapshot` | Copies both config files into a dated folder Switchyard owns (`~/.switchyard/snapshots/<id>/`) |
| `switchyard restore <id>` | Writes a snapshot's configs back. Also `restore nexus` (both agents) or `restore nexus:<agent>` to restore from the snapshot Nexus keeps under `~/.nexus/` |

Behaviour:

- A missing config shows as **not installed**; `use` on it exits non-zero, names the agent, and creates nothing.
- A running agent shows as **live**; `use` writes the file and then says the running process is still holding its previous settings.
- Every write goes through one function: lock, temp file in the same directory, fsync, rename, unlock. A kill at any point leaves the old file or the new one.
- A config layout Switchyard does not recognise reads **unknown** in the model column, exits 0, and is never modified.
- `use` edits only the byte span of the top-level `model` value. Every other byte of the file, including keys, order, indentation and key values, is left exactly as it was.
- Switchyard holds no credentials, prints no key values (only where a key comes from), sends no network request, and has no server or account.

## Supported agents

Filled in from reading this machine's real files; see [`docs/discovery.md`](docs/discovery.md) for the full evidence and the snapshot-vs-live diffs.

| Agent | Config path | Format | Key holding the model | Nexus-routed marker | Module |
|---|---|---|---|---|---|
| Claude Code | `~/.claude/settings.json` | JSON | top-level `"model"` | `env.ANTHROPIC_BASE_URL` = `https://api.fireworks.ai/inference` plus a managed signal (Nexus snapshot exists, `modelPicker.fireconnectManaged`, `X-Fireworks-Api-Key` header, or `CLAUDE_CODE_PLUGIN_DIRS` under `~/.nexus/`) | [`src/agents/claude.ts`](src/agents/claude.ts) |
| OpenCode | `~/.config/opencode/opencode.json` | JSON (not TOML) | top-level `"model"` (`provider/model` string) | a `nexus-*` provider entry in `provider` / `providers` (e.g. `nexus-fireworks`), or `model` prefixed `nexus-` | [`src/agents/opencode.ts`](src/agents/opencode.ts) |

Note: the PRD assumed Claude Code's model lived in `~/.claude.json`. Discovery showed that file has no `model` key; the model, and the file Nexus snapshots, is `~/.claude/settings.json`.

Adding a third agent means adding one module to `src/agents/` that exports an `agent` object matching [`src/agent-types.ts`](src/agent-types.ts). The registry in [`src/agents.ts`](src/agents.ts) discovers modules in that directory automatically; nothing else changes.

## How Nexus was used

Discovery on this machine (2026-12-20) showed both agents routed through Nexus:

- **Claude Code**: model `auto[1m]` ("Nexus Auto"), provider `fireworks`, key sourced from `env.ANTHROPIC_CUSTOM_HEADERS` (`X-Fireworks-Api-Key`) in `~/.claude/settings.json`, with Nexus's snapshot of the pre-Nexus original at `~/.nexus/claude/provider-backup.json`.
- **OpenCode**: model `nexus-fireworks/auto`, provider `nexus-fireworks` (`opencode.json` `provider.nexus-fireworks.options.apiKey`), with Nexus's snapshot at `~/.nexus/opencode/config-backup.305926329f8ae6f6.json`.

Switchyard reads those Nexus snapshots directly (no network, no key): `status` shows whether Nexus is routing each agent, and `restore nexus` writes the pre-Nexus original back byte for byte.

> **Fill in before submitting (not written by the build agent):** the specific tasks routed through Nexus during the build, and links to usage screenshots. The build agent did not route work through Nexus itself and did not invent this part.

## Reproduce the evaluation

Run the tests:

```sh
npm test
```

Expected output (all 15 pass; each test runs the CLI against its own `mkdtemp` home directory, so no real config is touched):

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

The **Nexus integration** test is the one that shows the Nexus integration does something: given `~/.nexus/` snapshots in Nexus's format, `status` shows both agents as routed, `restore nexus` reproduces each pre-Nexus config byte for byte, and `status` then shows neither as routed.

Before and after a `use` call, run in a throwaway `HOME` holding the two fixture configs (`test/fixtures/claude-settings.json` and `test/fixtures/opencode.json`):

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

## What is stubbed

Nothing in the product path is seeded or faked. The following are test seams and demo choices, disclosed plainly:

- **`SWITCHYARD_TEST_PROCESSES`** — when set (e.g. `claude,node`), `src/running.ts` uses that list instead of calling `ps-list`, so tests 8 and 9 are deterministic. Unset, it reads the real process table with `ps-list`. Verified by hand on this machine: `ps-list` reports `claude` and `opencode`.
- **`SWITCHYARD_TEST_HOLD_BEFORE_RENAME`** — test 6's seam. When set, `src/safe-write.ts` pauses after the temp file is written and fsynced, just before the rename, prints `SWITCHYARD_HOLD_BEFORE_RENAME <tmp>` to stderr, and waits. The test SIGKILLs the process there and asserts the original file is intact. Inert unless the variable is set.
- **`HOME`** — every path is derived from `process.env.HOME`, so tests (and the README demo) point it at an `mkdtemp` directory. No test writes to a real config.
- **Fixtures** — `test/fixtures/*.json` contain obviously fake keys (`fake-fireworks-key-not-real`, `fake-venice-key-not-real`), never real ones.
- **Screenshot** — `docs/screenshot.svg` is the real `switchyard status` output from this machine rendered to SVG, not a hand-drawn mockup.
- **Nexus snapshots in the Nexus test** — constructed in Nexus's real on-disk format (`{ configPath, snapshot: { existed, raw, mode, gid } }`), matching the shape read from `~/.nexus/` on this machine.
- **Not implemented** — `@opentui/solid` watch UI (deliberately out of the critical path; `watch` is a plain redraw).

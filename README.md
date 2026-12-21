<div align="center">

# Switchyard

**See and switch expensive models behind every agent swarm, without breaking context or spilling sessions.**

Switchyard shows Claude Code and OpenCode side by side: configured models, key locations, live sessions, busy or idle state, last observed models, and subagent counts. Short commands change the default model behind a lock, with snapshots for recovery.

Running sessions keep their loaded model until restarted. Switchyard does not spawn agents or assign their work.

[Quick start](#quick-start) · [Judge checklist](#judge-checklist) · [Commands](#commands) · [Troubleshooting](#troubleshooting)

</div>

![sw showing 10 live Claude Code and OpenCode sessions and their subagents](assets/demo.gif)

[Watch the recording as video](assets/demo.mp4)

## The problem

We help builders see and switch expensive models behind every agent swarm in one click.

## The solution

Switchyard puts every session, subagent and model in one view, with safe switching and one-command restore.

| | Editing by hand | Switchyard |
| :--- | :---: | :---: |
| Every agent's model in one view | No | **Yes** |
| Counts running sessions per agent | No | **Yes** |
| Shows each session and subagent counts | No | **Yes** |
| Rest of the file kept as it was | Depends | **Yes** |
| Safe if interrupted mid-write | No | **Yes** |
| Two writes at once blocked | No | **Yes** |
| Restore to a saved snapshot | No | **Yes** |

## Quick start

Requires **Node 22.13 or later**, Git, and npm. macOS is tested. Linux and Windows are not verified.

```sh
git clone https://github.com/fozagtx/Switchyard
cd Switchyard
npm ci
npm link
sw
```

`npm link` puts `sw` on your PATH. If you cannot link globally, use `npm run sw -- <command>` instead.

To add the experimental `/sw` command to installed agents, run `sw setup`, then restart those agents.

![Clone, install, link, test, and run Switchyard](assets/setup.gif)

[Watch the setup recording as video](assets/setup.mp4)

## Judge checklist

Three-command demo:

```sh
sw w
sw b
sw restore
```

Run `sw b` in a second terminal while `sw w` is open. `sw b` saves a snapshot automatically before changing either config.

| Step | Run | Expected result |
| :--- | :--- | :--- |
| 1. Verify the build | `npm run typecheck` | No TypeScript errors |
| 2. Run the tests | `npm test` | 42 tests pass; every write uses a temporary home |
| 3. Inspect your swarm | `sw` | One summary row per agent, then one row per live session |
| 4. Watch live work | `sw w` | Tables refresh every second; Ctrl-C exits |
| 5. See available models | `sw cc` or `sw oc` | Numbered models already named in that agent's config |
| 6. Save a restore point | `sw snapshot` | A short snapshot id |
| 7. Switch a model | `sw cc <model>` or `sw oc <model>` | A short confirmation and a restart note for live sessions |
| 8. Undo the test | `sw restore <snapshot-id>` | The saved config bytes are restored |

Steps 6 to 8 write and restore real config files. Skip them for a read-only evaluation. At the model list, press Enter without a selection to exit without writing.

The recording shows 10 real sessions doing read-only work, including live subagent activity. The demo's final `sw restore` returns both configs to their pre-recording bytes.

## Commands

| Type | What it does |
| :--- | :--- |
| `sw` | Summary table, then live sessions with folder, state, last model and subagent counts |
| `sw cc` | List Claude Code models already named in its config |
| `sw cc opus` | Switch Claude Code to `opus` |
| `sw cc kimi` | Use the one model matching `kimi`, or list the matches |
| `sw oc 3` | Switch OpenCode to number 3 from its list |
| `sw b` | Save a snapshot, pick Claude Code by number, then reuse it for OpenCode or pick separately |
| `sw b opus` | Save a snapshot, then change both agents using the model name `opus` |
| `sw b <claude-model> <opencode-model>` | Give each agent a different model without opening the picker |
| `sw snapshot` | Save every readable installed config and print its snapshot id |
| `sw restore` | Restore the latest snapshot |
| `sw restore <id>` | Restore a specific snapshot |
| `sw restore nexus` | Restore originals that Nexus saved in `~/.nexus/` |
| `sw w` | Refresh both tables every second until Ctrl-C |
| `sw setup` | Install `/sw` command files for installed agents |

| Short name | Agent |
| :--- | :--- |
| `cc`, `c`, `claude` | Claude Code |
| `oc`, `o`, `opencode` | OpenCode |

A model fragment with no match is written as typed. Use the numbered list when you want to choose only from configured names.

## What the tables mean

| Field | Meaning |
| :--- | :--- |
| Model | Default model in the config; new sessions load it |
| Key source | Where the key is configured, never the key value |
| Running | Number of live session processes; helper children are not counted twice |
| State | Claude Code's session state, or OpenCode's busy and idle timestamps |
| Last model | Model that produced the session's last observed response |
| Subagents | Running and total subagent counts for that session |
| `unknown` | The data could not be read; it is not reported as zero |
| OpenCode `*` | Metadata inferred from folder and newest activity because its database has no owning pid |

Claude Code records live in `~/.claude/sessions/` and `~/.claude/projects/`. OpenCode records live in `opencode.db`. Switchyard reads these records without editing them.

## Config files

| Agent | Config file | Model key | Module |
| :--- | :--- | :--- | :--- |
| Claude Code | `~/.claude/settings.json` | `model` | [src/agents/claude.ts](src/agents/claude.ts) |
| OpenCode | `~/.config/opencode/opencode.json` | `model` | [src/agents/opencode.ts](src/agents/opencode.ts) |

A missing file shows `not installed`. To add another agent, add one module to `src/agents/`. Config layouts are in [docs/discovery.md](docs/discovery.md).

## Safety

| Guarantee | How |
| :--- | :--- |
| Key values stay hidden | Output shows only the key's location |
| Local operation | Switchyard makes no network requests |
| One write at a time | Lock at `~/.switchyard/write.lock`; a second run exits and names the lock |
| Rest of the file kept | Only the top-level `model` value's byte span changes |
| Atomic writes | Temp file in the same directory, flushed to disk, then renamed |
| Read-only respected | Fails with a permission message and leaves the file untouched |
| Malformed configs left alone | Parsing fails with no write |
| Recovery | Raw-byte snapshots live at `~/.switchyard/snapshots/<id>/` |

## Troubleshooting

| You see | Do this |
| :--- | :--- |
| `command not found: sw` | Run `npm link` in the repo, or use `npm run sw -- status` |
| `/sw` not in the command list | Run `sw setup`, then restart the agent |
| `sw setup` left `sw.md` unchanged | You already have your own `sw.md`; move it aside before rerunning setup |
| `not installed` | No config exists at the documented path for that agent |
| `unknown` in the model column | The config layout is unrecognised; inspect the file before switching |
| `another switchyard run holds the lock` | Wait for the other run; a dead process's lock is cleared on the next run |
| `permission denied` | Make the config writable with `chmod u+w <file>` |
| `no snapshots yet` | Run `sw snapshot` before `sw restore` |
| `no Nexus snapshot found` | Nexus has not saved an original for that agent |
| New model not used by a running agent | Restart the agent; it loads its config at start |

## Verification

| Check | Result |
| :--- | :--- |
| Fresh clone from GitHub | Passed on 2026-12-21 |
| Install | `npm ci` and an isolated `npm link` passed |
| CLI startup | Linked `sw --help` and `sw` ran successfully |
| Typecheck | Passed |
| Tests | 42 passed, 0 failed |
| Real demo | 10 live sessions, real work, real subagent records |
| `/sw` | Command files installed and visible in OpenCode; full TUI execution is not verified |

## Development

| Script | Runs |
| :--- | :--- |
| `npm test` | All tests with node:test |
| `npm run typecheck` | TypeScript type check |
| `npm run sw -- <command>` | Run the CLI without linking |

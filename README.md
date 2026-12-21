<div align="center">

# Switchyard

**See and switch the model behind every agent swarm, without breaking context or spilling sessions.**

Switchyard reads Claude Code and OpenCode side by side and shows which model each one uses, where its key is stored, every live session, and its subagent count. One command changes the model in either config, behind a lock.

It changes the default model that new sessions load. Running sessions keep their loaded model until restarted. Switchyard does not spawn agents or assign their work.

[Get started](#get-started) · [Commands](#commands) · [Troubleshooting](#troubleshooting)

</div>

![sw showing 10 live Claude Code and OpenCode sessions and their subagents](assets/demo.gif)

[Watch the recording as video](assets/demo.mp4)

## The problem

This is for developers running several Claude Code and OpenCode sessions at once, often with subagents working alongside them.

Each harness stores its default model in a different config file. Once work is running, the config alone cannot tell you which model produced a session's last response or how many subagents are active. You have to check each harness separately.

That matters when a wrong model changes the cost, speed or quality of new work, or when a bad edit stops an agent from starting. It also matters when the config shows a new model while your running sessions still use the old one. Without a clear view and a restore point, a routine model change becomes guesswork across the whole swarm.

## The solution

```text
  CONFIG FILES                          SWITCHYARD

  ~/.claude/settings.json          -->  status: agent, provider, model,
  ~/.config/opencode/opencode.json      key source, running, nexus

  use opencode venice/qwen3-coder  -->  lock, temp file, rename
                                        model value changed, rest of file kept
```

| | Editing by hand | Switchyard |
| :--- | :---: | :---: |
| Every agent's model in one view | No | **Yes** |
| Counts running sessions per agent | No | **Yes** |
| Shows each session and subagent counts | No | **Yes** |
| Rest of the file kept as it was | Depends | **Yes** |
| Safe if interrupted mid-write | No | **Yes** |
| Two writes at once blocked | No | **Yes** |
| Restore to a saved snapshot | No | **Yes** |

## Get started

| Step | Run | What you get |
| :--- | :--- | :--- |
| 1. Check Node | `node --version` | `v22` or later. Install Node 22+ first if lower. |
| 2. Clone | `git clone https://github.com/fozagtx/Switchyard && cd Switchyard` | The repo |
| 3. Install | `npm ci` | Dependencies, no build step |
| 4. Link | `npm link` | The `sw` command on your PATH |
| 5. Add `/sw` to your agents | `sw setup` | A `/sw` slash command inside Claude Code and OpenCode |
| 6. Check your agents | `sw` | One row per agent with its model |
| 7. Save a restore point | `sw snapshot` | A snapshot to undo to |
| 8. Change a model | `sw oc kimi` | Switched, or a short list of matches to pick from |

Switchyard reads these files. An agent whose file is missing shows `not installed`.

| Agent | Config file | Model key | Module |
| :--- | :--- | :--- | :--- |
| Claude Code | `~/.claude/settings.json` | `model` | [src/agents/claude.ts](src/agents/claude.ts) |
| OpenCode | `~/.config/opencode/opencode.json` | `model` | [src/agents/opencode.ts](src/agents/opencode.ts) |

To add an agent, add one module to `src/agents/`. Config layouts are in [docs/discovery.md](docs/discovery.md).

| Session field | Source |
| :--- | :--- |
| State | Claude Code's session record; OpenCode's busy and idle timestamps |
| Last model | The model that produced the session's last response |
| Subagents | Running and total. Active Claude Code subagents omit `finished` until done |
| Unknown values | Shown as `unknown`, never as a confirmed zero |
| OpenCode `*` | Metadata inferred from folder and newest activity because its database has no owning pid |

Claude Code records live in `~/.claude/sessions/` and `~/.claude/projects/`; OpenCode records live in `opencode.db`. Switchyard reads these records and never edits them.

## Commands

| Type | What it does |
| :--- | :--- |
| `sw` | Status table, then one row per live session with folder, state, last model and subagent counts |
| `sw cc` | Numbered list of Claude Code's models, pick one |
| `sw cc opus` | Switch Claude Code to `opus` |
| `sw oc kimi` | Switch OpenCode to the one model matching `kimi`, or list the matches |
| `sw oc 3` | Switch OpenCode to number 3 from its list |
| `sw snapshot` | Save every readable installed config |
| `sw restore` | Put back the latest snapshot |
| `sw restore nexus` | Put back the originals Nexus saved in `~/.nexus/` |
| `sw watch` | Both tables redrawn every 2 seconds, so you see sessions and subagents start, work and stop |
| `sw setup` | Install the `/sw` slash command into each installed agent |

| Short name | Agent |
| :--- | :--- |
| `cc`, `c`, `claude` | Claude Code |
| `oc`, `o`, `opencode` | OpenCode |

Inside Claude Code or OpenCode, type the same thing after `/sw`: `/sw` for the table, `/sw oc` for the list, `/sw oc 3` to pick.

## Safety

| Guarantee | How |
| :--- | :--- |
| Key values stay hidden | The key column shows where a key is stored, such as `settings.json env` |
| Local files only | Reads and writes config files on your machine, makes no network requests |
| One write at a time | Lock at `~/.switchyard/write.lock`; a second run exits and names the lock |
| Rest of the file kept | Replaces the byte span of the top-level `model` value and parses the result first |
| Atomic writes | Temp file in the same directory, flushed to disk, renamed over the config |
| Read-only respected | Fails with a permission message and leaves nothing behind |
| Unknown layouts left alone | Shows `unknown` and leaves the file unchanged |

## Troubleshooting

| You see | Do this |
| :--- | :--- |
| `command not found: sw` | Run `npm link` in the repo, or use `npm run sw -- status` |
| `/sw` not in the agent's command list | Run `sw setup`, then restart the agent |
| `sw setup` left `sw.md` unchanged | You already have your own `sw.md` command. Move it aside and run `sw setup` again |
| `not installed` | No config at the path above for that agent. Check the agent is installed and uses that path |
| `unknown` in the model column | The config layout is unrecognised. Switchyard leaves it unchanged |
| `another switchyard run holds the lock` | Wait for the other run to finish. A lock left by a dead process is cleared on the next run |
| `permission denied` | The config is read-only. Run `chmod u+w <file>` |
| `no snapshots yet` | Run `sw snapshot` before `sw restore` |
| `no Nexus snapshot found` | Nexus has not routed that agent, so there is no original to restore |
| New model not used by a running agent | Restart the agent. It loads its config at start |

## Status

| | |
| :--- | :--- |
| Tested on | macOS, Node 26, real Claude Code and OpenCode configs |
| Untested | Linux and Windows (ps-list supports both) |
| Tests | 36 passing, each against its own temporary home directory |

## Development

| Script | Runs |
| :--- | :--- |
| `npm test` | All tests with node:test |
| `npm run typecheck` | TypeScript type check |
| `npm run sw -- <command>` | The CLI without `npm link` |

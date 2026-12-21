<div align="center">

# Switchyard

**See and switch the model behind every coding agent.**

Switchyard reads Claude Code and OpenCode side by side and shows which model each one uses, where its key is stored, whether it is running, and whether Nexus routes it. One command changes the model in either config, behind a lock.

[Get started](#get-started) · [Commands](#commands) · [Troubleshooting](#troubleshooting)

</div>

![switchyard status](assets/status.svg)

## The problem

Each coding agent keeps its model in its own file, in its own format, in its own place. Routers, installers and updates rewrite those files. To know what an agent runs, you open every file and read it.

Editing those files by hand carries its own risk. A half-saved file breaks the agent, and a running agent keeps the model it loaded at start.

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
| Shows which agents are running | No | **Yes** |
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
| 4. Link | `npm link` | `switchyard` on your PATH |
| 5. Short name (optional) | `echo 'alias sw=switchyard' >> ~/.zshrc && source ~/.zshrc` | `sw status` works |
| 6. Check your agents | `switchyard status` | One row per agent with its model |
| 7. Save a restore point | `switchyard snapshot` | A snapshot id to undo to |
| 8. Change a model | `switchyard use opencode` | A numbered list of models; pick one |

Switchyard reads these files. An agent whose file is missing shows `not installed`.

| Agent | Config file | Model key | Module |
| :--- | :--- | :--- | :--- |
| Claude Code | `~/.claude/settings.json` | `model` | [src/agents/claude.ts](src/agents/claude.ts) |
| OpenCode | `~/.config/opencode/opencode.json` | `model` | [src/agents/opencode.ts](src/agents/opencode.ts) |

To add an agent, add one module to `src/agents/`. Config layouts are in [docs/discovery.md](docs/discovery.md).

## Commands

| Command | What it does | Example |
| :--- | :--- | :--- |
| `status` | One table: agent, provider, model, key source, running, Nexus | `switchyard status` |
| `watch` | Redraws the table every 2 seconds until Ctrl-C | `switchyard watch --interval 5000` |
| `use <agent> <model>` | Writes the model into that agent's config | `switchyard use claude claude-sonnet-4-5-20250929` |
| `use <agent>` | Lists models from that agent's config, pick by number | `switchyard use opencode` |
| `snapshot` | Copies both configs to `~/.switchyard/snapshots/<id>/` | `switchyard snapshot` |
| `restore <id>` | Writes a snapshot's configs back exactly | `switchyard restore 20261221T101500Z` |
| `restore nexus` | Writes back the originals Nexus saved in `~/.nexus/` | `switchyard restore nexus:claude` |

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
| `command not found: switchyard` | Run `npm link` in the repo, or use `npm run switchyard -- status` |
| `not installed` | No config at the path above for that agent. Check the agent is installed and uses that path |
| `unknown` in the model column | The config layout is unrecognised. Switchyard leaves it unchanged |
| `another switchyard run holds the lock` | Wait for the other run to finish. A lock left by a dead process is cleared on the next run |
| `permission denied` | The config is read-only. Run `chmod u+w <file>` |
| `no Nexus snapshot found` | Nexus has not routed that agent, so there is no original to restore |
| New model not used by a running agent | Restart the agent. It loads its config at start |

## Status

| | |
| :--- | :--- |
| Tested on | macOS, Node 26, real Claude Code and OpenCode configs |
| Untested | Linux and Windows (ps-list supports both) |
| Tests | 15 passing, each against its own temporary home directory |

## Development

| Script | Runs |
| :--- | :--- |
| `npm test` | All tests with node:test |
| `npm run typecheck` | TypeScript type check |
| `npm run switchyard -- <command>` | The CLI without `npm link` |

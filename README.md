<div align="center">

# Switchyard

**See and switch the model behind every coding agent.**

Switchyard reads Claude Code and OpenCode side by side and shows which model each one uses, where its key is stored, whether it is running, and whether Nexus routes it. One command changes the model in either config, behind a lock.

[Development](#development) · [How a write works](#how-a-write-works) · [Supported agents](#supported-agents)

</div>

![switchyard status](assets/status.svg)

## The problem

Each coding agent keeps its model in its own file, in its own format, in its own place. Routers, installers and updates rewrite those files. To know what an agent runs, you open every file and read it.

Editing those files by hand carries its own risk. A half-saved file breaks the agent, and a running agent keeps the model it loaded at start.

## The solution

Switchyard reads every agent's config into one table, and writes a new model into any of them with one command.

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

## The product

### See every agent

`switchyard status` prints one table. `switchyard watch` redraws it every two seconds.

### Change a model

`switchyard use claude claude-sonnet-4-5-20250929` writes the model. `switchyard use opencode` with no model lists the models in that agent's config and takes a number. If the agent is running, Switchyard tells you to restart it so the new model loads.

### Save and restore

`switchyard snapshot` copies both configs into `~/.switchyard/snapshots/<id>/`. `switchyard restore <id>` writes them back exactly.

### Nexus

Nexus saves each config before it routes an agent. `status` marks Nexus-routed agents as `routed`, and `switchyard restore nexus` writes the saved originals back.

## Who it is for

- **Developers** who run Claude Code and OpenCode on the same machine.
- **Small teams** running agents across several git worktrees.
- **Nexus users** who want to see what Nexus changed and put it back.

## Security

- **Key values stay hidden.** The key column shows where a key is stored, such as `settings.json env`.
- **Local files only.** Switchyard reads and writes config files on your machine and makes no network requests.
- **One write at a time.** A lock at `~/.switchyard/write.lock` blocks a second run, and the second run names the lock.
- **Atomic writes.** Temp file in the same directory, flushed to disk, renamed over the config. An interrupted run leaves the old file or the new one.
- **Read-only respected.** A read-only config fails with a permission message and leaves nothing behind.
- **Unknown layouts left alone.** A config Switchyard does not recognise shows `unknown` and is left unchanged.

## Status

Tested on macOS with Node 26 against real Claude Code and OpenCode configs. 15 tests pass. ps-list also supports Linux and Windows; those platforms are untested.

## Development

Requires Node 22+.

```bash
git clone https://github.com/fozagtx/Switchyard
cd Switchyard
npm ci
npm link            # puts switchyard on your PATH
switchyard status
```

Scripts: `npm test` (node:test), `npm run typecheck`, `npm run switchyard -- <command>`. For a shorter command, add `alias sw=switchyard` to `~/.zshrc`.

### Supported agents

| Agent | Config file | Model key | Module |
| :--- | :--- | :--- | :--- |
| Claude Code | `~/.claude/settings.json` | `model` | [src/agents/claude.ts](src/agents/claude.ts) |
| OpenCode | `~/.config/opencode/opencode.json` | `model` | [src/agents/opencode.ts](src/agents/opencode.ts) |

To add an agent, add one module to `src/agents/`. Config layouts are documented in [docs/discovery.md](docs/discovery.md).

### How a write works

`use` reads the config, finds the byte span of the top-level `model` value, and replaces that span alone. The result is parsed before anything is written. Then Switchyard takes the lock, writes a temp file in the same directory, flushes it to disk, renames it over the config, flushes the directory, and releases the lock.

### Tests

15 tests, each against its own temporary home directory. They cover every command, the lock, a write killed before the rename, a read-only config, and a restore from a Nexus snapshot.

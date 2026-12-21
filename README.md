# Switchyard

![switchyard status](assets/status.svg)

Switchyard shows the model each coding agent on your machine uses, and changes it with one command. It supports Claude Code and OpenCode.

## Features

- `status` prints one table with each agent's provider, model, key source, running state, and Nexus routing.
- `watch` redraws that table every two seconds.
- `use` writes a new model into an agent's config. Every other byte of the file stays the same.
- Every write goes through a lock, a temp file, and a rename. An interrupted write leaves either the old file or the new one.
- `snapshot` saves both config files. `restore` writes them back.
- `restore nexus` writes back the original configs Nexus saved under `~/.nexus/`.

## Prerequisites

- Node.js 22 or later
- npm

## Getting started

```bash
git clone https://github.com/fozagtx/Switchyard
cd Switchyard
npm ci
npm link
switchyard status
```

`npm link` adds `switchyard` to your PATH. For a shorter command, add `alias sw=switchyard` to `~/.zshrc`.

## Usage

```bash
switchyard status
switchyard watch
switchyard use claude claude-sonnet-4-5-20250929
switchyard use opencode          # pick a model from a numbered list
switchyard snapshot
switchyard restore <id>
switchyard restore nexus
```

If the agent is running when you change its model, restart it to load the new model. Switchyard prints a reminder when this applies.

## Supported agents

| Agent | Config file | Model key | Module |
|---|---|---|---|
| Claude Code | `~/.claude/settings.json` | `model` | [src/agents/claude.ts](src/agents/claude.ts) |
| OpenCode | `~/.config/opencode/opencode.json` | `model` | [src/agents/opencode.ts](src/agents/opencode.ts) |

To add an agent, add one module to `src/agents/`. Each config layout is documented in [docs/discovery.md](docs/discovery.md).

## Nexus

Switchyard reads the snapshots Nexus keeps at `~/.nexus/claude/provider-backup.json` and `~/.nexus/opencode/config-backup.*.json`. `status` marks an agent `routed` when Nexus manages it. `restore nexus` writes the saved original back.

## Tests

```bash
npm test
```

15 tests run the CLI against temporary home directories. They cover every command, the lock, a write killed partway, a read-only config, and a restore from a Nexus snapshot.

# Switchyard — PRD

Indie track · Fireworks Ultra-fast Buildathon · spec written test-first

## Problem and user

A developer running several coding agents cannot see which model any of them is pointed at right now.

The user is a solo builder or a team of two to five who runs more than one coding agent on the same machine. Claude Code in one terminal and OpenCode in another, often several at once across separate git worktrees.

Each agent keeps its own configuration in its own file, in its own format, in its own location. Nothing reads across them. So the only record of what your agents are set to is the config files themselves, and those change every time a router, an installer or an update rewrites one.

That costs you three things:

- Spend you find out about later. An agent left pointed at an expensive model keeps running that way through every task you give it. The feedback arrives as a bill.
- Quality you cannot attribute. When one agent produces worse output than another, the model it used is a plausible cause, and you have no record of what it used.
- Reconfiguration that breaks live work. Writing an agent's config while that agent is running gives you a half-applied change, and the agent carries on with stale settings it already loaded.

Why someone adopts it: one command shows every agent, and one command changes any of them safely. That replaces opening several files in an editor and guessing whether a running process has picked up the change.

## Scope

Switchyard is one command-line tool that reads and writes the configuration of the two coding agents you actually run: Claude Code and OpenCode.

These five commands are the whole product.

| Command | What it does |
|---|---|
| `switchyard status` | Prints one table: agent, provider, model, where its key comes from, and whether that agent is running |
| `switchyard watch` | Redraws that table on an interval until interrupted |
| `switchyard use <agent> <model>` | Writes the model into that agent's config file, behind a lock |
| `switchyard snapshot` | Copies both config files into a dated folder Switchyard owns |
| `switchyard restore <id>` | Writes a snapshot's configs back |

Behaviour that is part of the build:

- An agent whose config file is missing shows as not installed and is skipped by use.
- An agent that is running shows as live, and use on it writes the file, then reports that the running process is still holding its old settings.
- Every write is a write to a temporary file in the same directory followed by a rename, so an interrupted run leaves either the old file or the new one.
- One lock file means two Switchyard runs can never write at the same time.
- Reading a config Switchyard does not recognise reports unknown in the model column and leaves the file untouched.

The tool holds no credentials, sends no network requests, and has no server, account, or stored state beyond its snapshots.

Nexus is part of the product itself, not only how it was built. The config files Switchyard reads are the same ones the Nexus CLI rewrites, and Nexus keeps a snapshot of each original under `~/.nexus/`. So status reports whether Nexus is routing each agent, and restore can take its source from a Nexus snapshot as well as a Switchyard one. Switchyard makes no network request and holds no key to do this.

## Acceptance tests

Write these before the implementation. Each one runs against a temporary directory that stands in for the home directory, so no test touches a real agent config.

| # | Given | When | Then |
|---|---|---|---|
| 1 | Both config files exist with known models | status | One row per agent, each showing the model from its file |
| 2 | A config file is absent | status | That row reads not installed, the other rows are unaffected |
| 3 | A config file is laid out in a way Switchyard does not recognise | status | That row's model reads unknown, exit code is 0 |
| 4 | A config file exists | use claude <model> | The file now holds that model, every other key in it is byte-identical to before |
| 5 | A config file is absent | use claude <model> | Exit code is non-zero, a message names the missing agent, no file is created |
| 6 | A write is interrupted partway | use killed mid-write | The original file is intact and parseable |
| 7 | A lock file is already held | use | The second run waits or exits with a message naming the lock, never writes |
| 8 | One of the agents is running | status | That row is marked live |
| 9 | An agent is marked live | use on it | The write happens, and the output states the running process still holds its previous settings |
| 10 | Both configs exist | snapshot then use then restore | Both files match their pre-use contents byte for byte |
| 11 | A name that is not one of the agents | use nope <model> | Exit code is non-zero, a message lists the agents Switchyard knows |
| 12 | A config file is read-only | use | Exit code is non-zero, a message names the permission problem, no partial file remains |

Tests 4, 6 and 10 are the ones a judge will care about, because they are what makes the tool safe to point at a real machine. Write those three first and keep them passing.

One more check worth writing, beyond the table: for either agent, status after `use <agent> <model>` reports exactly the model that use was given.

Add one more test for the Nexus integration: given a Nexus snapshot directory containing a config, status shows that agent as routed by Nexus, and restore from that snapshot reproduces the config byte for byte. This is the test that shows the Nexus integration does something, so keep it passing and name it in the README.

## Architecture

Find out how both agents store their settings before you write any code.

1. Copy both agents' config folders somewhere safe.
2. Record the real path and format of each one. Claude Code keeps MCP servers in `~/.claude.json`, and Nexus snapshots whatever it rewrites under `~/.nexus/`, which gives you a before-and-after pair for free. OpenCode's path goes in this table once you have read it, rather than from memory.
3. Run `nexus claude off` and then `nexus claude on` a copy, and diff the result. The diff tells you exactly which keys set the provider and model, which is the only part Switchyard needs to change.
4. Fill the table below from what you actually read.

| Agent | Config path | Format | Key holding the model | Nexus-routed marker |
|---|---|---|---|---|
| Claude Code | see `docs/discovery.md` | JSON | top-level `model` in `~/.claude/settings.json` | Fireworks `ANTHROPIC_BASE_URL` + managed signal |
| OpenCode | see `docs/discovery.md` | JSON | top-level `model` in `~/.config/opencode/opencode.json` | `nexus-fireworks` provider / model prefix |

The tool itself is four layers, each one calling the next.

1. Reading the command. Reads what you typed, works out which agent you meant, picks a command. Touches no files.
2. One module per agent. Holds one small module per agent. Each one knows where that agent's config lives, how to read a model out of it, and how to write a new model back in.
3. Safe write. Takes the lock, writes a temporary file next to the real one, flushes it to disk, renames it over the real one, releases the lock. Every write goes through this one function. Tests 6, 7 and 12 are all about this function.
4. Checking what is running. Lists what is running and looks for each agent by name, which is where the live marker.

Every agent is described the same way once it has been read: name, installed or not, provider, model, where the key comes from, running or not. The per-agent modules differ only in how they fill that in. Adding a third agent means one new module and no change anywhere else.

## Build stack

Node 22 with TypeScript, run through tsx, so there is no build step between an edit and a run.

| Piece | Package | What it does |
|---|---|---|
| Commands | commander | Parses status, watch, use, snapshot, restore, and generates --help for free |
| Table | cli-table3 | Draws the table with aligned columns |
| Colour | picocolors | Marks rows live or stale |
| Running agents | ps-list | Lists running processes on macOS, Linux and Windows |
| Tests | node:test and node:assert | Built into Node, run with node --test, no dependency |
| Temp dirs for tests | node:fs/promises mkdtemp | Each test gets a throwaway home directory |
| TOML, only if needed | smol-toml | Read a config in TOML, if discovery shows one of the agents uses it |

Write the safe write and the lock yourself with node:fs alone: open a temp file in the same directory, write, flush to disk, rename over the target; and for the lock, open a file with the exclusive-create flag so a second run fails to take it.

## Repo and README

```
switchyard/
  src/cli.ts              reads the command you typed
  src/agents.ts           one module per agent
  src/safe-write.ts       lock, temp file, rename
  src/running.ts          checks which agents are running
  src/nexus.ts            reads ~/.nexus/ snapshots
  src/agents/claude.ts
  src/agents/opencode.ts
  test/                   the acceptance tests
  test/fixtures/          sample configs, no real keys
  README.md
  .env.example
```

README sections, in this order:

1. One-line description and a screenshot of the table.
2. Problem. Three sentences, lifted from the problem section.
3. Install and run. Exact commands, tested from a fresh clone on a machine that has never had the repo. State the Node version.
4. Commands. The five-row table from the scope section.
5. Supported agents. The config path table, filled in from discovery, with a link to the file that handles each one.
6. How Nexus was used. Name the coding agent, the model option, and the specific tasks routed through it.
7. Reproduce the evaluation. The command that runs the tests, the expected output, and a before-and-after pair of status output around a `use` call, pasted as text.
8. What is stubbed. Disclose anything seeded or faked.
9. Credits. Libraries, and the Nexus docs pages worked from.

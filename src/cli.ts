#!/usr/bin/env -S npx tsx
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { createInterface } from "node:readline";
import { Command } from "commander";

import { SLASH_COMMAND_MARKER, type Agent } from "./agent-types.ts";
import { describeAgents, findAgent, loadAgents, resolveAgent } from "./agents.ts";
import {
  NotInstalledError,
  SnapshotNotFoundError,
  SwitchyardError,
  UnknownAgentError,
} from "./errors.ts";
import { isAgentRunning, listRunningProcessNames } from "./running.ts";
import { installSignalCleanup, writeFileSafely } from "./safe-write.ts";
import { createSnapshot, latestSnapshotId, restoreFromNexus, restoreSnapshot } from "./snapshots.ts";
import { collectStatus, renderStatus } from "./status.ts";

function homeDir(): string {
  return process.env.HOME && process.env.HOME.length > 0 ? process.env.HOME : homedir();
}

const program = new Command();

program
  .name("sw")
  .description("See and switch the model behind every agent swarm.")
  .version("0.1.0")
  .showHelpAfterError()
  .addHelpText(
    "after",
    `
Short forms:
  sw                      same as sw status
  sw <agent> [model]      same as sw use <agent> [model]
  agents                  claude (cc), opencode (oc), or any unique prefix
  model                   full name, part of a name, or a number from the list`,
  );

program
  .command("status")
  .description("print one table: agent, provider, model, key source, running, Nexus routing")
  .action(async () => {
    await run(async () => {
      const home = homeDir();
      const agents = await loadAgents();
      console.log(renderStatus(await collectStatus(home, agents)));
    });
  });

program
  .command("watch")
  .description("redraw the status table on an interval until interrupted")
  .option("-i, --interval <ms>", "redraw interval in milliseconds", "2000")
  .action(async (opts: { interval: string }) => {
    await run(async () => {
      const interval = Number.parseInt(opts.interval, 10);
      if (!Number.isFinite(interval) || interval < 100) {
        throw new SwitchyardError(`invalid --interval "${opts.interval}": expected milliseconds >= 100`);
      }
      const home = homeDir();
      const agents = await loadAgents();

      for (;;) {
        const rows = await collectStatus(home, agents);
        const text = renderStatus(rows) + `\n\nupdated ${new Date().toLocaleTimeString()} - Ctrl-C to quit`;
        if (process.stdout.isTTY) {
          process.stdout.write("\x1b[2J\x1b[H" + text + "\n");
        } else {
          console.log(text + "\n");
        }
        await sleep(interval);
      }
    });
  });

program
  .command("use")
  .description("write a model into an agent's config, behind a lock")
  .argument("<agent>", "claude (cc), opencode (oc), or a unique prefix")
  .argument("[model]", "full name, part of a name, or a number; omit to pick from a list")
  .action(async (agentName: string, modelArg: string | undefined) => {
    await run(async () => {
      const home = homeDir();
      const { agent, agents } = await findAgent(agentName);
      if (!agent) {
        throw new UnknownAgentError(`unknown agent "${agentName}". Known agents: ${describeAgents(agents)}`);
      }

      const path = agent.configPath(home);
      let raw: string;
      try {
        raw = await readFile(path, "utf8");
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") {
          throw new NotInstalledError(`${agent.name} is not installed: no config file at ${path}; nothing was written`);
        }
        throw err;
      }

      const model = await resolveModel(agent, raw, path, modelArg);
      if (model.trim().length === 0 || /[\u0000-\u001f\u007f]/.test(model)) {
        throw new SwitchyardError("model name must be a non-empty single-line string");
      }

      // Pure transform: throws UnrecognizedConfigError and writes nothing if
      // the file is not a layout Switchyard knows.
      const next = agent.setModel(raw, model);

      const live = isAgentRunning(agent, await listRunningProcessNames());

      await writeFileSafely({ home, targetPath: path, content: next });

      console.log(`${agent.name} model set to ${model} (${path})`);
      if (live) {
        console.log(
          `note: a running ${agent.name} process is still holding its previous settings; restart it to pick up the change.`,
        );
      }
    });
  });

program
  .command("snapshot")
  .description("copy both config files into a dated folder Switchyard owns")
  .action(async () => {
    await run(async () => {
      const home = homeDir();
      const result = await createSnapshot(home, await loadAgents());
      const what = result.agents.length > 0 ? result.agents.join(", ") : "no agent configs found";
      console.log(`Snapshot ${result.id} saved (${what}) at ${result.dir}`);
    });
  });

program
  .command("restore")
  .description("write a snapshot's configs back: latest by default, an id, or 'nexus' / 'nexus:<agent>'")
  .argument("[id]", "snapshot id; omit for the latest; 'nexus' restores from ~/.nexus/")
  .action(async (idArg: string | undefined) => {
    await run(async () => {
      const home = homeDir();
      const agents = await loadAgents();

      if (idArg === "nexus" || idArg?.startsWith("nexus:")) {
        const onlyInput = idArg.startsWith("nexus:") ? idArg.slice("nexus:".length) : undefined;
        let only: string | undefined;
        if (onlyInput !== undefined) {
          const agent = resolveAgent(agents, onlyInput);
          if (!agent) {
            throw new UnknownAgentError(`unknown agent "${onlyInput}". Known agents: ${describeAgents(agents)}`);
          }
          only = agent.name;
        }
        const result = await restoreFromNexus(home, agents, only);
        if (result.restored.length === 0) {
          throw new SnapshotNotFoundError("no Nexus snapshot found under ~/.nexus/ for the requested agent(s)");
        }
        console.log(`Restored ${result.restored.join(", ")} from Nexus snapshot`);
        if (result.skipped.length > 0) {
          console.log(`Skipped (no Nexus snapshot): ${result.skipped.join(", ")}`);
        }
        return;
      }

      const id = idArg ?? (await latestSnapshotId(home));
      if (!id) {
        throw new SnapshotNotFoundError("no snapshots yet; run sw snapshot first");
      }
      const result = await restoreSnapshot(home, id, agents);
      if (result.restored.length === 0) {
        throw new SwitchyardError(`snapshot ${id} contains no configs for known agents`);
      }
      console.log(`Restored ${result.restored.join(", ")} from snapshot ${id}`);
    });
  });

program
  .command("setup")
  .description("install a /sw slash command into each installed agent")
  .action(async () => {
    await run(async () => {
      const home = homeDir();
      const refused: string[] = [];
      for (const agent of await loadAgents()) {
        if (!(await agent.read(home)).installed) {
          console.log(`${agent.name}: not installed, skipped`);
          continue;
        }
        const path = agent.slashCommandPath(home);
        const text = agent.slashCommandText();
        let existing: string | null = null;
        try {
          existing = await readFile(path, "utf8");
        } catch {
          existing = null;
        }
        if (existing !== null && !existing.includes(SLASH_COMMAND_MARKER)) {
          refused.push(path);
          continue;
        }
        if (existing !== text) {
          await writeFileSafely({ home, targetPath: path, content: text, mode: 0o644 });
        }
        console.log(`${agent.name}: /sw installed at ${path}`);
      }
      if (refused.length > 0) {
        throw new SwitchyardError(
          `left ${refused.join(", ")} unchanged because Switchyard did not write it; move it aside and run sw setup again`,
        );
      }
    });
  });

/**
 * Turn what the user typed into one model name:
 *   no model      -> pick from every model the config mentions
 *   a number      -> that entry in the full list
 *   exact name    -> that name
 *   part of names -> the one match, or a numbered list of the matches
 *   no match      -> the text as typed, for models the config does not list
 */
async function resolveModel(agent: Agent, raw: string, path: string, input: string | undefined): Promise<string> {
  const choices = agent.listModels(raw);
  const current = currentModel(raw);

  if (input === undefined) {
    if (choices.length === 0) {
      throw new SwitchyardError(`no models found in ${path}; run sw ${agent.name} <model>`);
    }
    return pick(agent, choices, current);
  }
  if (/^\d+$/.test(input) && !choices.includes(input)) {
    return byNumber(input, choices);
  }
  if (choices.includes(input)) return input;

  const needle = input.toLowerCase();
  const matches = choices.filter((m) => m.toLowerCase().includes(needle));
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) return pick(agent, matches, current);
  return input;
}

async function pick(agent: Agent, choices: string[], current: string | null): Promise<string> {
  console.log(`Models for ${agent.name}:`);
  choices.forEach((m, i) => {
    console.log(`  ${i + 1}) ${m}${m === current ? "  (current)" : ""}`);
  });
  const answer = (await ask("Pick a number or type a model name: "))?.trim() ?? "";
  if (answer.length === 0) {
    throw new SwitchyardError("no model selected; nothing was written");
  }
  return /^\d+$/.test(answer) ? byNumber(answer, choices) : answer;
}

function byNumber(answer: string, choices: string[]): string {
  const index = Number.parseInt(answer, 10) - 1;
  if (index < 0 || index >= choices.length) {
    throw new SwitchyardError(`selection ${answer} is out of range (1-${choices.length}); nothing was written`);
  }
  return choices[index];
}

/** Read one line from stdin. Resolves null when stdin closes with no answer. */
function ask(prompt: string): Promise<string | null> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    let answered = false;
    rl.on("close", () => {
      if (!answered) {
        process.stdout.write("\n");
        resolve(null);
      }
    });
    rl.question(prompt, (answer) => {
      answered = true;
      rl.close();
      resolve(answer);
    });
  });
}

function currentModel(raw: string): string | null {
  try {
    const parsed = JSON.parse(raw) as { model?: unknown };
    return typeof parsed.model === "string" ? parsed.model : null;
  } catch {
    return null;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function run(fn: () => Promise<void>): Promise<void> {
  installSignalCleanup();
  try {
    await fn();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`sw: ${message}`);
    process.exitCode = err instanceof SwitchyardError ? err.exitCode : 1;
  }
}

/**
 * Short forms: `sw` alone is `sw status`, and `sw <agent> [model]` is
 * `sw use <agent> [model]` when the first word names an agent.
 */
async function expandShortForms(argv: string[]): Promise<string[]> {
  const [node, script, ...args] = argv;
  if (args.length === 0) return [node, script, "status"];
  const first = args[0];
  const commands = new Set(program.commands.flatMap((c) => [c.name(), ...c.aliases()]).concat("help"));
  if (first.startsWith("-") || commands.has(first)) return argv;
  if (resolveAgent(await loadAgents(), first)) return [node, script, "use", ...args];
  return argv;
}

await program.parseAsync(await expandShortForms(process.argv));

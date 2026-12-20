#!/usr/bin/env -S npx tsx
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { createInterface } from "node:readline/promises";
import { Command } from "commander";

import type { Agent } from "./agent-types.ts";
import { findAgent, loadAgents } from "./agents.ts";
import {
  NotInstalledError,
  SnapshotNotFoundError,
  SwitchyardError,
  UnknownAgentError,
} from "./errors.ts";
import { isAgentRunning, listRunningProcessNames } from "./running.ts";
import { installSignalCleanup, writeFileSafely } from "./safe-write.ts";
import { createSnapshot, restoreFromNexus, restoreSnapshot } from "./snapshots.ts";
import { collectStatus, renderStatus } from "./status.ts";

function homeDir(): string {
  return process.env.HOME && process.env.HOME.length > 0 ? process.env.HOME : homedir();
}

const program = new Command();

program
  .name("switchyard")
  .description("See which model every coding agent is pointed at, and change any of them safely.")
  .version("0.1.0")
  .showHelpAfterError();

program
  .command("status")
  .description("print one table: agent, provider, model, key source, running, Nexus routing")
  .action(async () => {
    await run(async () => {
      const home = homeDir();
      const agents = await loadAgents();
      const rows = await collectStatus(home, agents);
      console.log(renderStatus(rows));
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
  .description("write the model into an agent's config file, behind a lock (omit <model> to pick from a list)")
  .argument("<agent>", "agent name (claude, opencode)")
  .argument("[model]", "model name to write; omit to choose from models in the agent's config")
  .action(async (agentName: string, modelArg: string | undefined) => {
    await run(async () => {
      const home = homeDir();
      const { agent, agents } = await findAgent(agentName);
      if (!agent) {
        throw new UnknownAgentError(
          `unknown agent "${agentName}". Known agents: ${agents.map((a) => a.name).join(", ")}`,
        );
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

      const model = modelArg ?? (await pickModel(agent, raw, path));
      if (model.trim().length === 0 || /[\u0000-\u001f\u007f]/.test(model)) {
        throw new SwitchyardError("model name must be a non-empty single-line string");
      }

      // Pure transform: throws UnrecognizedConfigError and writes nothing if
      // the file is not a layout Switchyard knows.
      const next = agent.setModel(raw, model);

      const runningNames = await listRunningProcessNames();
      const live = isAgentRunning(agent, runningNames);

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
      const agents = await loadAgents();
      const result = await createSnapshot(home, agents);
      const what = result.agents.length > 0 ? result.agents.join(", ") : "no agent configs found";
      console.log(`Snapshot ${result.id} saved (${what}) at ${result.dir}`);
    });
  });

program
  .command("restore")
  .description("write a snapshot's configs back (a Switchyard id, or 'nexus' / 'nexus:<agent>')")
  .argument("<id>", "snapshot id, or 'nexus' to restore from Nexus's snapshot under ~/.nexus/")
  .action(async (id: string) => {
    await run(async () => {
      const home = homeDir();
      const agents = await loadAgents();

      if (id === "nexus" || id.startsWith("nexus:")) {
        const only = id.startsWith("nexus:") ? id.slice("nexus:".length) : undefined;
        if (only && !agents.some((a) => a.name === only)) {
          throw new UnknownAgentError(
            `unknown agent "${only}". Known agents: ${agents.map((a) => a.name).join(", ")}`,
          );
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

      const result = await restoreSnapshot(home, id, agents);
      if (result.restored.length === 0) {
        throw new SwitchyardError(`snapshot ${id} contains no configs for known agents`);
      }
      console.log(`Restored ${result.restored.join(", ")} from snapshot ${id}`);
    });
  });

/** Interactive picker used when `use <agent>` is given without a model. */
async function pickModel(agent: Agent, raw: string, path: string): Promise<string> {
  const choices = agent.listModels(raw);
  if (choices.length === 0) {
    throw new SwitchyardError(
      `no model given and no models found in ${path}; use: switchyard use ${agent.name} <model>`,
    );
  }
  let current: string | null = null;
  try {
    const parsed = JSON.parse(raw) as { model?: unknown };
    current = typeof parsed.model === "string" ? parsed.model : null;
  } catch {
    current = null;
  }

  console.log(`Models for ${agent.name}:`);
  choices.forEach((m, i) => {
    console.log(`  ${i + 1}) ${m}${m === current ? "  (current)" : ""}`);
  });

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  let answer: string;
  try {
    answer = (await rl.question("Pick a number or type a model name: ")).trim();
  } finally {
    rl.close();
  }
  if (answer.length === 0) throw new SwitchyardError("no model selected; nothing was written");
  if (/^\d+$/.test(answer)) {
    const index = Number.parseInt(answer, 10) - 1;
    if (index < 0 || index >= choices.length) {
      throw new SwitchyardError(`selection ${answer} is out of range (1-${choices.length}); nothing was written`);
    }
    return choices[index];
  }
  return answer;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function run(fn: () => Promise<void>): Promise<void> {
  installSignalCleanup();
  try {
    await fn();
  } catch (err) {
    if (err instanceof SwitchyardError) {
      console.error(`switchyard: ${err.message}`);
      process.exitCode = err.exitCode;
    } else {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`switchyard: ${message}`);
      process.exitCode = 1;
    }
  }
}

await program.parseAsync(process.argv);

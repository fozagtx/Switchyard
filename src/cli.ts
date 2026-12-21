#!/usr/bin/env -S npx tsx
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { createInterface } from "node:readline";
import { Command } from "commander";
import pc from "picocolors";

import { SLASH_COMMAND_MARKER, type Agent } from "./agent-types.ts";
import { describeAgents, findAgent, loadAgents, resolveAgent } from "./agents.ts";
import {
  NotInstalledError,
  SnapshotNotFoundError,
  SwitchyardError,
  UnknownAgentError,
} from "./errors.ts";
import { countAgentSessions, listRunningProcesses } from "./running.ts";
import { installSignalCleanup, writeFileSafely } from "./safe-write.ts";
import { createSnapshot, latestSnapshotId, restoreFromNexus, restoreSnapshot } from "./snapshots.ts";
import { collectStatus } from "./status.ts";

function homeDir(): string {
  return process.env.HOME && process.env.HOME.length > 0 ? process.env.HOME : homedir();
}

const program = new Command();

program
  .name("sw")
  .description("See and switch expensive models behind every agent swarm, without breaking context or spilling sessions.")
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
      console.log(await collectStatus(home, agents));
    });
  });

program
  .command("watch")
  .alias("w")
  .description("redraw the status table every second until interrupted")
  .option("-i, --interval <ms>", "redraw interval in milliseconds", "1000")
  .action(async (opts: { interval: string }) => {
    await run(async () => {
      const interval = Number.parseInt(opts.interval, 10);
      if (!Number.isFinite(interval) || interval < 100) {
        throw new SwitchyardError(`invalid --interval "${opts.interval}": expected milliseconds >= 100`);
      }
      const home = homeDir();
      const agents = await loadAgents();

      for (;;) {
        const text = (await collectStatus(home, agents)) + `\n\nupdated ${new Date().toLocaleTimeString()} - Ctrl-C to quit`;
        if (process.stdout.isTTY) {
          process.stdout.write("\x1b[H\x1b[2J\x1b[3J" + text + "\n");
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
    await run(() => changeAgent(homeDir(), agentName, modelArg));
  });

program
  .command("both")
  .alias("b")
  .description("change Claude Code and OpenCode in one command; omit models to pick")
  .argument("[claude-model]", "Claude Code model or unique fragment; omit to pick")
  .argument("[opencode-model]", "OpenCode model; omit to use the same input for both")
  .action(async (claudeModel: string | undefined, opencodeModel: string | undefined) => {
    await run(async () => {
      const home = homeDir();
      const claude = await prepareChange(home, "claude", claudeModel);
      let opencodeInput = opencodeModel ?? claudeModel;
      if (claudeModel === undefined && opencodeModel === undefined) {
        const same = (await ask(pc.bold("same for OpenCode? [Y/n] ")))?.trim().toLowerCase();
        if (same === null) throw new SwitchyardError("no model selected; nothing was written");
        opencodeInput = same === "" || same === "y" || same === "yes" ? bareModelName(claude.model) : undefined;
      }
      const opencode = await prepareChange(home, "opencode", opencodeInput);
      const snapshot = await createSnapshot(home, await loadAgents());
      console.log(`snapshot ${pc.cyan(snapshot.id)}`);
      await writeChange(home, claude);
      await writeChange(home, opencode);
    });
  });

program
  .command("snapshot")
  .description("copy both config files into a dated folder Switchyard owns")
  .action(async () => {
    await run(async () => {
      const home = homeDir();
      const result = await createSnapshot(home, await loadAgents());
      console.log(`snapshot ${pc.cyan(result.id)}`);
    });
  });

program
  .command("restore")
  .alias("r")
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
        console.log(`${pc.green("restored")} ${result.restored.join(", ")} from nexus`);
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
      console.log(`${pc.green("restored")} ${pc.cyan(id)}`);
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
        console.log(`${pc.green("/sw")} added to ${pc.bold(agent.name)}`);
      }
      if (refused.length > 0) {
        throw new SwitchyardError(
          `left ${refused.join(", ")} unchanged because Switchyard did not write it; move it aside and run sw setup again`,
        );
      }
    });
  });

interface PendingChange {
  agent: Agent;
  path: string;
  next: string;
  model: string;
  sessions: number;
}

async function prepareChange(home: string, agentName: string, modelArg: string | undefined): Promise<PendingChange> {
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

  return {
    agent,
    path,
    next: agent.setModel(raw, model),
    model,
    sessions: countAgentSessions(agent, await listRunningProcesses()),
  };
}

async function writeChange(home: string, change: PendingChange): Promise<void> {
  await writeFileSafely({ home, targetPath: change.path, content: change.next });
  console.log(`${pc.bold(change.agent.name)}: ${pc.green(change.model)}`);
  if (change.sessions > 0) {
    console.log(
      pc.yellow(
        `${change.sessions} running ${change.sessions === 1 ? "session keeps" : "sessions keep"} the old model until restarted`,
      ),
    );
  }
}

async function changeAgent(home: string, agentName: string, modelArg: string | undefined): Promise<void> {
  await writeChange(home, await prepareChange(home, agentName, modelArg));
}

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
  choices.forEach((m, i) => {
    const line = `${pc.cyan(`${i + 1})`)} ${m}`;
    console.log(m === current ? `${line}  ${pc.green("(current)")}` : line);
  });
  const answer = (await ask(pc.bold("pick: ")))?.trim() ?? "";
  if (answer.length === 0) {
    throw new SwitchyardError("no model selected; nothing was written");
  }
  return /^\d+$/.test(answer) ? byNumber(answer, choices) : answer;
}

/** "muse-spark-open[1m]" -> "muse-spark-open", so OpenCode can match its own id. */
function bareModelName(model: string): string {
  return model.replace(/\[[^\]]*\]$/, "");
}

function byNumber(answer: string, choices: string[]): string {
  const index = Number.parseInt(answer, 10) - 1;
  if (index < 0 || index >= choices.length) {
    throw new SwitchyardError(`selection ${answer} is out of range (1-${choices.length}); nothing was written`);
  }
  return choices[index];
}

let promptReader: ReturnType<typeof createInterface> | undefined;
let pipedAnswers: Promise<string[]> | undefined;

/** Read one line. Piped input is queued so EOF cannot erase later answers. */
async function ask(prompt: string): Promise<string | null> {
  if (!process.stdin.isTTY) {
    process.stdout.write(prompt);
    pipedAnswers ??= (async () => {
      let text = "";
      process.stdin.setEncoding("utf8");
      for await (const chunk of process.stdin) text += chunk;
      return text.split(/\r?\n/);
    })();
    const answer = (await pipedAnswers).shift();
    process.stdout.write(`${answer ?? ""}\n`);
    return answer ?? null;
  }

  if (!promptReader) {
    promptReader = createInterface({ input: process.stdin, output: process.stdout });
  }
  const reader = promptReader;
  return new Promise((resolve) => {
    const onClose = () => {
      process.stdout.write("\n");
      resolve(null);
    };
    reader.once("close", onClose);
    reader.question(prompt, (answer) => {
      reader.off("close", onClose);
      resolve(answer);
    });
  });
}

function closePromptReader(): void {
  promptReader?.close();
  promptReader = undefined;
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
    console.error(`${pc.red("sw:")} ${message}`);
    process.exitCode = err instanceof SwitchyardError ? err.exitCode : 1;
  } finally {
    closePromptReader();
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

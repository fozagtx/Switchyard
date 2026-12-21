import { homedir } from "node:os";

import Table from "cli-table3";
import pc from "picocolors";

import type { Agent, SessionInfo } from "./agent-types.ts";
import { agentSessionProcesses, fillProcessCwds, listRunningProcesses } from "./running.ts";

export interface StatusRow {
  agent: string;
  installed: boolean;
  provider: string;
  model: string;
  keySource: string;
  /** Number of running sessions of this agent. */
  sessions: number;
  nexusRouted: boolean;
}

interface SessionRow extends SessionInfo {
  agent: string;
}

/** Read every agent and check what is running. Read-only: touches no file. */
export async function collectStatus(home: string, agents: Agent[]): Promise<string> {
  const processes = await listRunningProcesses();
  await fillProcessCwds(processes);
  const rows: StatusRow[] = [];
  const sessions: SessionRow[] = [];
  for (const agent of agents) {
    const read = await agent.read(home);
    // A missing config does not mean no process: agents can run with defaults.
    const procs = agentSessionProcesses(agent, processes);
    rows.push({
      agent: agent.name,
      installed: read.installed,
      provider: read.installed ? read.provider ?? "-" : "-",
      model: !read.installed ? "not installed" : read.recognized && read.model !== null ? read.model : "unknown",
      keySource: read.installed ? read.keySource ?? "-" : "-",
      sessions: procs.length,
      nexusRouted: read.installed && read.nexusRouted,
    });
    sessions.push(...(await agent.sessions(home, procs)).map((s) => ({ ...s, agent: agent.name })));
  }
  const agentsTable = renderStatus(rows);
  return sessions.length === 0 ? agentsTable : `${agentsTable}\n\n${renderSessions(sessions)}`;
}

function renderSessions(rows: SessionRow[]): string {
  const table = new Table({
    head: ["Agent", "Pid", "Folder", "State", "Last model", "Subagents"],
    style: { head: [], border: [], compact: true },
  });
  for (const row of rows) {
    table.push([
      row.agent,
      row.pid,
      row.folder ? compactFolder(row.folder) : pc.dim("unknown"),
      row.state === "busy" ? pc.yellow("busy") : row.state === "idle" ? pc.dim("idle") : row.state ?? pc.dim("unknown"),
      `${row.modelInUse ?? pc.dim("no response yet")}${row.inferred ? "*" : ""}`,
      row.subagentsRunning === null || row.subagentsTotal === null
        ? pc.dim("unknown")
        : `${row.subagentsRunning} running / ${row.subagentsTotal}${row.inferred ? "*" : ""}`,
    ]);
  }
  const note = rows.some((r) => r.inferred) ? "\n* OpenCode: inferred from folder and newest activity, not pid." : "";
  return table.toString() + note;
}

function compactFolder(folder: string): string {
  const home = process.env.HOME || homedir();
  const short = folder === home ? "~" : folder.startsWith(home + "/") ? `~${folder.slice(home.length)}` : folder;
  if (short.length <= 36) return short;
  return `…/${short.split("/").slice(-2).join("/")}`;
}

export function renderStatus(rows: StatusRow[]): string {
  const table = new Table({
    head: ["Agent", "Provider", "Model", "Key source", "Running", "Nexus"],
    style: { head: [], border: [], compact: true },
  });
  for (const row of rows) {
    const model = !row.installed
      ? pc.dim(row.model)
      : row.model === "unknown"
        ? pc.yellow(row.model)
        : row.model;
    const running = row.sessions > 0 ? pc.green(`${row.sessions} live`) : !row.installed ? pc.dim("-") : pc.dim("no");
    const nexus = row.nexusRouted ? pc.cyan("routed") : pc.dim("-");
    table.push([
      row.agent,
      row.provider,
      model,
      row.keySource,
      running,
      nexus,
    ]);
  }
  return table.toString();
}

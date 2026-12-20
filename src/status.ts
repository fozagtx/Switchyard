import Table from "cli-table3";
import pc from "picocolors";

import type { Agent } from "./agent-types.ts";
import { isAgentRunning, listRunningProcessNames } from "./running.ts";

export interface StatusRow {
  agent: string;
  installed: boolean;
  provider: string;
  model: string;
  keySource: string;
  running: boolean;
  nexusRouted: boolean;
}

/** Read every agent and check what is running. Read-only: touches no file. */
export async function collectStatus(home: string, agents: Agent[]): Promise<StatusRow[]> {
  const runningNames = await listRunningProcessNames();
  const rows: StatusRow[] = [];
  for (const agent of agents) {
    const read = await agent.read(home);
    rows.push({
      agent: agent.name,
      installed: read.installed,
      provider: read.installed ? read.provider ?? "-" : "-",
      model: !read.installed ? "not installed" : read.recognized && read.model !== null ? read.model : "unknown",
      keySource: read.installed ? read.keySource ?? "-" : "-",
      running: read.installed && isAgentRunning(agent, runningNames),
      nexusRouted: read.installed && read.nexusRouted,
    });
  }
  return rows;
}

export function renderStatus(rows: StatusRow[]): string {
  const table = new Table({
    head: ["Agent", "Provider", "Model", "Key source", "Running", "Nexus"],
    style: { head: [], border: [] },
  });
  for (const row of rows) {
    const model = !row.installed
      ? pc.dim(row.model)
      : row.model === "unknown"
        ? pc.yellow(row.model)
        : row.model;
    const running = !row.installed ? pc.dim("-") : row.running ? pc.green("live") : pc.dim("no");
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

import { basename } from "node:path";
import psList from "ps-list";

import type { Agent } from "./agent-types.ts";

/**
 * Which agents are running right now.
 *
 * Test seam: when SWITCHYARD_TEST_PROCESSES is set (e.g. "claude,node"), that
 * comma-separated list is used instead of asking the OS, so tests 8 and 9 are
 * deterministic. When it is unset, ps-list reads the real process table.
 */
export async function listRunningProcessNames(): Promise<string[]> {
  const fake = process.env.SWITCHYARD_TEST_PROCESSES;
  if (fake !== undefined) {
    return fake
      .split(",")
      .map((s) => normalize(s.trim()))
      .filter((s) => s.length > 0);
  }
  try {
    const processes = await psList();
    const names: string[] = [];
    for (const proc of processes) {
      names.push(normalize(proc.name));
      if (proc.cmd) names.push(normalize(basename(proc.cmd)));
    }
    return names;
  } catch {
    return [];
  }
}

export function isAgentRunning(agent: Agent, runningNames: string[]): boolean {
  const running = new Set(runningNames);
  return agent.processNames.some((name) => running.has(normalize(name)));
}

function normalize(name: string): string {
  const base = basename(name).toLowerCase();
  return base.endsWith(".exe") ? base.slice(0, -4) : base;
}

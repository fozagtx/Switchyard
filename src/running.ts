import { basename } from "node:path";
import psList from "ps-list";

import type { Agent } from "./agent-types.ts";

export interface RunningProcess {
  /** Process name, plus the command's file name when it differs. */
  names: string[];
  pid: number;
  ppid: number;
}

/**
 * The process table, reduced to name, pid and parent pid.
 *
 * Test seam: when SWITCHYARD_TEST_PROCESSES is set, it is used instead of the
 * OS process table. Entries are comma-separated, either "name" or
 * "name:pid:ppid". Unset, ps-list reads the real process table.
 */
export async function listRunningProcesses(): Promise<RunningProcess[]> {
  const fake = process.env.SWITCHYARD_TEST_PROCESSES;
  if (fake !== undefined) {
    return fake
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0)
      .map((entry, i) => {
        const [name, pid, ppid] = entry.split(":");
        return {
          names: [normalize(name)],
          pid: pid ? Number(pid) : 100_000 + i,
          ppid: ppid ? Number(ppid) : 1,
        };
      });
  }
  try {
    return (await psList()).map((p) => {
      const names = new Set([normalize(p.name)]);
      if (p.cmd) names.add(normalize(p.cmd.split(" ")[0]));
      return { names: [...names], pid: p.pid, ppid: p.ppid };
    });
  } catch {
    return [];
  }
}

/** Kept for callers that only need names. */
export async function listRunningProcessNames(): Promise<string[]> {
  return (await listRunningProcesses()).flatMap((p) => p.names);
}

/**
 * How many sessions of this agent are running. A process whose parent is
 * also one of this agent's processes is a helper of that session, not a new
 * session, so it is not counted.
 */
export function countAgentSessions(agent: Agent, processes: RunningProcess[]): number {
  const names = new Set(agent.processNames.map(normalize));
  const matching = processes.filter((p) => p.names.some((n) => names.has(n)));
  const pids = new Set(matching.map((p) => p.pid));
  return matching.filter((p) => !pids.has(p.ppid)).length;
}

export function isAgentRunning(agent: Agent, runningNames: string[]): boolean {
  const running = new Set(runningNames.map(normalize));
  return agent.processNames.some((name) => running.has(normalize(name)));
}

function normalize(name: string): string {
  const base = basename(name).toLowerCase();
  return base.endsWith(".exe") ? base.slice(0, -4) : base;
}

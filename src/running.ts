import { execFile } from "node:child_process";
import { readlink } from "node:fs/promises";
import { basename } from "node:path";
import psList from "ps-list";

import type { Agent } from "./agent-types.ts";

export interface RunningProcess {
  /** Process name, plus the command's file name when it differs. */
  names: string[];
  pid: number;
  ppid: number;
  /** Working directory, when known. Filled in by processCwd for real processes. */
  cwd?: string;
}

/**
 * The process table, reduced to name, pid and parent pid.
 *
 * Test seam: when SWITCHYARD_TEST_PROCESSES is set, it is used instead of the
 * OS process table. Entries are comma-separated, either "name" or
 * "name:pid:ppid[:cwd]". Unset, ps-list reads the real process table.
 */
export async function listRunningProcesses(): Promise<RunningProcess[]> {
  const fake = process.env.SWITCHYARD_TEST_PROCESSES;
  if (fake !== undefined) {
    return fake
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0)
      .map((entry, i) => {
        const [name, pid, ppid, ...cwd] = entry.split(":");
        return {
          names: [normalize(name)],
          pid: pid ? Number(pid) : 100_000 + i,
          ppid: ppid ? Number(ppid) : 1,
          cwd: cwd.length > 0 ? cwd.join(":") : undefined,
        };
      });
  }
  try {
    return (await psList()).map((p) => {
      const names = new Set([normalize(p.name)]);
      if (p.cmd) names.add(normalize(p.cmd.split(" ")[0]));
      return { names: [...names], pid: p.pid, ppid: p.ppid };
    });
  } catch (err) {
    throw new Error(`could not inspect running processes: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * How many sessions of this agent are running. A process whose parent is
 * also one of this agent's processes is a helper of that session, not a new
 * session, so it is not counted.
 */
export function countAgentSessions(agent: Agent, processes: RunningProcess[]): number {
  return agentSessionProcesses(agent, processes).length;
}

/** One process per running session of this agent (helpers left out), sorted by pid. */
export function agentSessionProcesses(agent: Agent, processes: RunningProcess[]): RunningProcess[] {
  const names = new Set(agent.processNames.map(normalize));
  const matching = processes.filter((p) => p.names.some((n) => names.has(n)));
  const pids = new Set(matching.map((p) => p.pid));
  return matching.filter((p) => !pids.has(p.ppid)).sort((a, b) => a.pid - b.pid);
}

/** Fill in the working directory of each process that does not have one yet. Read-only. */
export async function fillProcessCwds(processes: RunningProcess[]): Promise<void> {
  const missing = processes.filter((p) => p.cwd === undefined);
  if (missing.length === 0) return;
  if (process.platform === "linux") {
    for (const p of missing) {
      try {
        p.cwd = await readlink(`/proc/${p.pid}/cwd`);
      } catch {
        // process gone or not ours
      }
    }
    return;
  }
  // macOS and other BSDs: one lsof call for all pids. -F pn prints "p<pid>" then "n<path>".
  const out = await new Promise<string>((resolve) => {
    execFile("lsof", ["-a", "-d", "cwd", "-p", missing.map((p) => p.pid).join(","), "-Fpn"], (_err, stdout) =>
      resolve(stdout ?? ""),
    );
  });
  const byPid = new Map(missing.map((p) => [p.pid, p]));
  let current: RunningProcess | undefined;
  for (const line of out.split("\n")) {
    if (line.startsWith("p")) current = byPid.get(Number(line.slice(1)));
    else if (line.startsWith("n") && current) current.cwd = line.slice(1);
  }
}

function normalize(name: string): string {
  const base = basename(name).toLowerCase();
  return base.endsWith(".exe") ? base.slice(0, -4) : base;
}

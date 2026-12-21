import { access } from "node:fs/promises";
import { join } from "node:path";

import type { SessionInfo } from "../agent-types.ts";
import type { RunningProcess } from "../running.ts";

interface Row {
  id: string;
  parent_id: string | null;
  directory: string | null;
  model: string | null;
  time_busy: number | null;
  time_idle: number | null;
  time_updated: number | null;
}

/** OpenCode keeps sessions in $XDG_DATA_HOME/opencode/opencode.db (default ~/.local/share). */
export function opencodeDbPath(home: string): string {
  const data = process.env.XDG_DATA_HOME && process.env.XDG_DATA_HOME.length > 0
    ? process.env.XDG_DATA_HOME
    : join(home, ".local", "share");
  return join(data, "opencode", "opencode.db");
}

/**
 * OpenCode records sessions in the session_v2 table. A subagent is a session
 * with a parent_id. The database does not store which process owns a session,
 * so each running process is matched to the newest top-level sessions in its
 * working directory: N processes in one folder get that folder's N newest
 * sessions. Opened read-only.
 */
export async function opencodeSessions(home: string, processes: RunningProcess[]): Promise<SessionInfo[]> {
  const blank = (p: RunningProcess): SessionInfo => ({
    pid: p.pid,
    folder: p.cwd ?? null,
    state: null,
    modelInUse: null,
    subagentsRunning: null,
    subagentsTotal: null,
  });

  const dbPath = opencodeDbPath(home);
  let rows: Row[];
  try {
    await access(dbPath);
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      rows = db
        .prepare("select id, parent_id, directory, model, time_busy, time_idle, time_updated from session_v2 where time_archived is null and time_suspended is null")
        .all() as unknown as Row[];
    } finally {
      db.close();
    }
  } catch {
    return processes.map(blank);
  }

  const children = new Map<string, Row[]>();
  for (const r of rows) {
    if (!r.parent_id) continue;
    children.set(r.parent_id, [...(children.get(r.parent_id) ?? []), r]);
  }
  const taken = new Set<string>();

  return processes.map((p) => {
    const info = blank(p);
    if (!p.cwd) return info;
    const top = rows
      .filter((r) => !r.parent_id && r.directory === p.cwd && !taken.has(r.id))
      .sort((a, b) => (b.time_updated ?? 0) - (a.time_updated ?? 0))[0];
    if (!top) return info;
    taken.add(top.id);

    const subs = descendants(top.id, children);
    info.state = busy(top) || subs.some(busy) ? "busy" : "idle";
    info.modelInUse = modelName(top.model);
    info.inferred = true;
    info.subagentsTotal = subs.length;
    info.subagentsRunning = subs.filter(busy).length;
    return info;
  });
}

function descendants(id: string, children: Map<string, Row[]>): Row[] {
  const out: Row[] = [];
  for (const child of children.get(id) ?? []) out.push(child, ...descendants(child.id, children));
  return out;
}

function busy(r: Row): boolean {
  return r.time_busy !== null && (r.time_idle === null || r.time_busy > r.time_idle);
}

function modelName(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const m = JSON.parse(raw) as { id?: unknown; providerID?: unknown };
    if (typeof m.id !== "string") return null;
    return typeof m.providerID === "string" ? `${m.providerID}/${m.id}` : m.id;
  } catch {
    return null;
  }
}

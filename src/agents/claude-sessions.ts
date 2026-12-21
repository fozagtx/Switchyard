import { open, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import type { SessionInfo } from "../agent-types.ts";
import type { RunningProcess } from "../running.ts";

/**
 * Claude Code writes one record per running process to
 * ~/.claude/sessions/<pid>.json (pid, sessionId, cwd, status). The session's
 * transcript is ~/.claude/projects/<project>/<sessionId>.jsonl and each
 * subagent it starts has ~/.claude/projects/<project>/<sessionId>/subagents/
 * agent-<id>.meta.json with a `finished` flag. All reads, no writes.
 */
export async function claudeSessions(home: string, processes: RunningProcess[]): Promise<SessionInfo[]> {
  const projectsDir = join(home, ".claude", "projects");
  let projects: string[] = [];
  try {
    projects = await readdir(projectsDir);
  } catch {
    projects = [];
  }

  const out: SessionInfo[] = [];
  for (const proc of processes) {
    const record = await readJson(join(home, ".claude", "sessions", `${proc.pid}.json`));
    const sessionId = typeof record?.sessionId === "string" ? record.sessionId : null;
    const status = record?.status;
    const info: SessionInfo = {
      pid: proc.pid,
      folder: typeof record?.cwd === "string" ? record.cwd : proc.cwd ?? null,
      state: typeof status === "string" && status.length > 0 ? status : null,
      modelInUse: null,
      subagentsRunning: null,
      subagentsTotal: null,
    };

    if (sessionId && /^[A-Za-z0-9_-]+$/.test(sessionId)) {
      for (const project of projects) {
        const base = join(projectsDir, project);
        const model = await lastModel(join(base, `${sessionId}.jsonl`));
        if (model === undefined) continue; // no transcript in this project
        info.modelInUse = model;
        info.subagentsRunning = 0;
        info.subagentsTotal = 0;
        const subDir = join(base, sessionId, "subagents");
        let files: string[] = [];
        try {
          files = (await readdir(subDir)).filter((f) => f.endsWith(".meta.json"));
        } catch {
          files = [];
        }
        for (const f of files) {
          const meta = await readJson(join(subDir, f));
          if (!meta) continue;
          info.subagentsTotal += 1;
          // Active records omit `finished`; completed records set it to true.
          if (meta.finished !== true) info.subagentsRunning = (info.subagentsRunning ?? 0) + 1;
        }
        break;
      }
    }
    out.push(info);
  }
  return out;
}

/**
 * The model of the last assistant message in a transcript. Reads only the
 * tail of the file. Returns undefined when the file does not exist, null when
 * it exists but names no model yet.
 */
async function lastModel(path: string): Promise<string | null | undefined> {
  let handle;
  try {
    handle = await open(path, "r");
  } catch {
    return undefined;
  }
  try {
    const { size } = await handle.stat();
    const length = Math.min(size, 512 * 1024);
    const buf = Buffer.alloc(length);
    await handle.read(buf, 0, length, size - length);
    const lines = buf.toString("utf8").split("\n");
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i];
      if (!line.includes('"assistant"') || !line.includes('"model"')) continue;
      try {
        const entry = JSON.parse(line) as { type?: string; message?: { model?: unknown } };
        const model = entry.message?.model;
        if (entry.type === "assistant" && typeof model === "string" && !model.startsWith("<")) return model;
      } catch {
        continue; // first line of the tail may be cut
      }
    }
    return null;
  } finally {
    await handle.close();
  }
}

async function readJson(path: string): Promise<Record<string, unknown> | null> {
  try {
    const parsed = JSON.parse(await readFile(path, "utf8")) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

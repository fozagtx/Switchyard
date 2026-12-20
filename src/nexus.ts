import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";

/**
 * Reads the snapshots the Nexus CLI keeps under ~/.nexus/.
 *
 * Nexus writes a backup of the original config before it routes an agent:
 *   Claude Code: ~/.nexus/claude/provider-backup.json
 *   OpenCode:    ~/.nexus/opencode/config-backup.<hash>.json
 * Both share the shape { configPath, snapshot: { existed, raw, mode, gid } }
 * where `raw` is the exact original file text. Switchyard only reads these
 * files; it makes no network request and holds no key.
 */

export interface NexusSnapshot {
  agent: string;
  snapshotPath: string;
  configPath: string | null;
  existed: boolean;
  raw: string | null;
  mode: number | null;
}

export function nexusClaudeBackupPath(home: string): string {
  return join(home, ".nexus", "claude", "provider-backup.json");
}

export function nexusOpencodeDir(home: string): string {
  return join(home, ".nexus", "opencode");
}

export async function hasNexusSnapshot(home: string, agentName: string): Promise<boolean> {
  return (await readNexusSnapshot(home, agentName)) !== null;
}

/**
 * Read the Nexus snapshot for an agent. For OpenCode, which may have several
 * config-backup.*.json files, prefer the one whose configPath matches the
 * agent's live config path, otherwise the most recently modified.
 */
export async function readNexusSnapshot(
  home: string,
  agentName: string,
  expectedConfigPath?: string,
): Promise<NexusSnapshot | null> {
  if (agentName === "claude") {
    const path = nexusClaudeBackupPath(home);
    return parseSnapshotFile(path, agentName);
  }
  if (agentName === "opencode") {
    const dir = nexusOpencodeDir(home);
    let entries: string[];
    try {
      entries = await readdir(dir);
    } catch {
      return null;
    }
    const candidates: { path: string; mtimeMs: number; snap: NexusSnapshot }[] = [];
    for (const entry of entries) {
      if (!/^config-backup\..+\.json$/.test(entry)) continue;
      const path = join(dir, entry);
      const snap = await parseSnapshotFile(path, agentName);
      if (!snap) continue;
      if (expectedConfigPath && snap.configPath === expectedConfigPath) return snap;
      const st = await stat(path).catch(() => null);
      candidates.push({ path, mtimeMs: st?.mtimeMs ?? 0, snap });
    }
    candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return candidates[0]?.snap ?? null;
  }
  return null;
}

async function parseSnapshotFile(path: string, agentName: string): Promise<NexusSnapshot | null> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || !isRecord(parsed.snapshot)) return null;
  const snapshot = parsed.snapshot;
  if (typeof snapshot.existed !== "boolean") return null;
  if (snapshot.existed && typeof snapshot.raw !== "string") return null;
  return {
    agent: agentName,
    snapshotPath: path,
    configPath: typeof parsed.configPath === "string" ? parsed.configPath : null,
    existed: snapshot.existed,
    raw: typeof snapshot.raw === "string" ? snapshot.raw : null,
    mode: typeof snapshot.mode === "number" ? snapshot.mode & 0o777 : null,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { Agent } from "./agent-types.ts";
import { SnapshotNotFoundError, SwitchyardError } from "./errors.ts";
import { readNexusSnapshot } from "./nexus.ts";
import { acquireLock, writeFileSafely } from "./safe-write.ts";

/**
 * Switchyard's own snapshots live in ~/.switchyard/snapshots/<id>/:
 *   manifest.json   which agents were captured, their original file modes
 *   <agent>.json    exact raw bytes of that agent's config
 * Restore writes those raw bytes back through writeFileSafely().
 */

export function snapshotsDir(home: string): string {
  return join(home, ".switchyard", "snapshots");
}

interface ManifestEntry {
  file: string;
  mode: number;
}

interface Manifest {
  id: string;
  createdAt: string;
  agents: Record<string, ManifestEntry>;
}

export interface SnapshotResult {
  id: string;
  dir: string;
  agents: string[];
}

export async function createSnapshot(home: string, agents: Agent[]): Promise<SnapshotResult> {
  const lock = await acquireLock(home);
  try {
    const root = snapshotsDir(home);
    await mkdir(root, { recursive: true, mode: 0o700 });

    const id = await uniqueSnapshotId(root);
    const dir = join(root, id);
    await mkdir(dir, { mode: 0o700 });

    const manifest: Manifest = { id, createdAt: new Date().toISOString(), agents: {} };
    for (const agent of agents) {
      const path = agent.configPath(home);
      let raw: Buffer;
      try {
        raw = await readFile(path);
      } catch {
        continue; // not installed: skipped, not recorded
      }
      const st = await stat(path);
      const file = `${agent.name}.json`;
      await writeFile(join(dir, file), raw, { mode: 0o600 });
      manifest.agents[agent.name] = { file, mode: st.mode & 0o777 };
    }

    await writeFile(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", { mode: 0o600 });
    return { id, dir, agents: Object.keys(manifest.agents) };
  } finally {
    await lock.release();
  }
}

async function uniqueSnapshotId(root: string): Promise<string> {
  const base = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  for (let n = 1; n < 1000; n++) {
    const id = n === 1 ? base : `${base}-${n}`;
    try {
      await stat(join(root, id));
    } catch {
      return id;
    }
  }
  throw new SwitchyardError("could not allocate a snapshot id");
}

/** Id of the most recent Switchyard snapshot, or null when there are none. */
export async function latestSnapshotId(home: string): Promise<string | null> {
  let entries: string[];
  try {
    entries = await readdir(snapshotsDir(home));
  } catch {
    return null;
  }
  let latest: { id: string; createdAt: string } | null = null;
  for (const id of entries) {
    try {
      const manifest = JSON.parse(await readFile(join(snapshotsDir(home), id, "manifest.json"), "utf8")) as Manifest;
      const createdAt = typeof manifest.createdAt === "string" ? manifest.createdAt : "";
      if (!latest || createdAt > latest.createdAt || (createdAt === latest.createdAt && id > latest.id)) {
        latest = { id, createdAt };
      }
    } catch {
      continue; // not a snapshot folder
    }
  }
  return latest?.id ?? null;
}

export interface RestoreResult {
  restored: string[];
  skipped: string[];
}

export async function restoreSnapshot(home: string, id: string, agents: Agent[]): Promise<RestoreResult> {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) {
    throw new SnapshotNotFoundError(`no snapshot named "${id}"`);
  }
  const dir = join(snapshotsDir(home), id);
  let manifest: Manifest;
  try {
    manifest = JSON.parse(await readFile(join(dir, "manifest.json"), "utf8")) as Manifest;
  } catch {
    throw new SnapshotNotFoundError(`no snapshot named "${id}" in ${snapshotsDir(home)}`);
  }

  const restored: string[] = [];
  const skipped: string[] = [];
  for (const agent of agents) {
    const entry = manifest.agents?.[agent.name];
    if (!entry) {
      skipped.push(agent.name);
      continue;
    }
    const raw = await readFile(join(dir, entry.file));
    await writeFileSafely({
      home,
      targetPath: agent.configPath(home),
      content: raw,
      mode: entry.mode ?? 0o600,
    });
    restored.push(agent.name);
  }
  return { restored, skipped };
}

/**
 * Restore from the snapshot Nexus keeps under ~/.nexus/ (the pre-Nexus
 * original). `onlyAgent` limits it to one agent; otherwise all that have a
 * Nexus snapshot are restored.
 */
export async function restoreFromNexus(
  home: string,
  agents: Agent[],
  onlyAgent?: string,
): Promise<RestoreResult> {
  const restored: string[] = [];
  const skipped: string[] = [];
  for (const agent of agents) {
    if (onlyAgent && agent.name !== onlyAgent) continue;
    const snap = await readNexusSnapshot(home, agent.name, agent.configPath(home));
    if (!snap || !snap.existed || snap.raw === null) {
      skipped.push(agent.name);
      continue;
    }
    await writeFileSafely({
      home,
      targetPath: agent.configPath(home),
      content: snap.raw,
      mode: snap.mode ?? 0o600,
    });
    restored.push(agent.name);
  }
  return { restored, skipped };
}

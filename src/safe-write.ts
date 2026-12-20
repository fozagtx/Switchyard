import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { access, mkdir, open, readdir, readFile, rename, stat, unlink } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import { LockHeldError, PermissionProblemError } from "./errors.ts";

/**
 * Safe write: lock, temp file in the same directory, fsync, rename, unlock.
 * Written by hand with node:fs; every config write in Switchyard goes through
 * writeFileSafely().
 */

const TMP_MARKER = ".switchyard-tmp-";

export function lockPath(home: string): string {
  return join(home, ".switchyard", "write.lock");
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM means the process exists but belongs to another user.
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

export interface LockHandle {
  path: string;
  release(): Promise<void>;
}

/**
 * Take the single Switchyard write lock with an exclusive-create open.
 * A second run either sees a live holder and fails with a message naming the
 * lock, or breaks a lock whose holder PID is dead.
 */
export async function acquireLock(home: string): Promise<LockHandle> {
  const path = lockPath(home);
  const dir = dirname(path);
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 });
  } catch (err) {
    throw permissionError(`cannot create ${dir}`, err);
  }

  const token = randomBytes(8).toString("hex");

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const fh = await open(path, "wx", 0o600);
      try {
        await fh.writeFile(JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), token }));
        await fh.sync();
      } finally {
        await fh.close();
      }
      activeLock = { path, token };
      return {
        path,
        release: async () => {
          activeLock = null;
          await releaseLock(path, token);
        },
      };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "EEXIST") {
        const holder = await readLockHolder(path);
        if (holder !== null && isPidAlive(holder.pid)) {
          throw new LockHeldError(
            `another switchyard run holds the lock at ${path} (pid ${holder.pid}${holder.startedAt ? `, since ${holder.startedAt}` : ""}); nothing was written`,
          );
        }
        // Stale lock: holder is gone. Remove it and retry the exclusive create.
        await unlink(path).catch(() => {});
        continue;
      }
      if (code === "EACCES" || code === "EPERM" || code === "EROFS") {
        throw permissionError(`cannot create lock file ${path}`, err);
      }
      throw err;
    }
  }
  throw new LockHeldError(`could not take the lock at ${path} after breaking a stale lock; nothing was written`);
}

async function readLockHolder(path: string): Promise<{ pid: number; startedAt?: string } | null> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    return null; // Lock vanished between EEXIST and read; retry the create.
  }
  try {
    const parsed = JSON.parse(text) as { pid?: unknown; startedAt?: unknown };
    if (typeof parsed.pid === "number") {
      return { pid: parsed.pid, startedAt: typeof parsed.startedAt === "string" ? parsed.startedAt : undefined };
    }
  } catch {
    // Fall through: lock exists but is unreadable.
  }
  throw new LockHeldError(`another switchyard run holds the lock at ${path} (unreadable holder record); nothing was written`);
}

async function releaseLock(path: string, token: string): Promise<void> {
  try {
    const text = await readFile(path, "utf8");
    const parsed = JSON.parse(text) as { token?: unknown };
    if (parsed.token === token) await unlink(path);
  } catch {
    // Lock already gone; nothing to release.
  }
}

export interface SafeWriteOptions {
  home: string;
  targetPath: string;
  content: string | Buffer;
  /** Defaults to 0o600 when the target does not exist yet. */
  mode?: number;
}

/**
 * Atomically replace targetPath with content:
 *   1. take the Switchyard lock
 *   2. refuse if the target is not writable (rename would otherwise replace a read-only file)
 *   3. write content to a temp file in the same directory, fsync it
 *   4. rename the temp file over the target, fsync the directory
 *   5. release the lock
 * A kill at any point leaves either the old file or the new one.
 */
export async function writeFileSafely(opts: SafeWriteOptions): Promise<void> {
  const { home, targetPath, content } = opts;
  const lock = await acquireLock(home);
  let tmpPath: string | null = null;

  try {
    const dir = dirname(targetPath);
    const targetName = basename(targetPath);

    let mode = opts.mode ?? 0o600;
    let targetExists = true;
    try {
      const st = await stat(targetPath);
      if (!st.isFile()) {
        throw permissionError(`cannot write ${targetPath}: it is not a regular file`, null);
      }
      mode = st.mode & 0o777;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        targetExists = false;
      } else {
        throw err;
      }
    }

    if (targetExists) {
      try {
        await access(targetPath, constants.W_OK);
      } catch {
        throw new PermissionProblemError(
          `permission denied: ${targetPath} is read-only; nothing was written`,
        );
      }
    } else {
      try {
        await mkdir(dir, { recursive: true, mode: 0o700 });
      } catch (err) {
        throw permissionError(`cannot create directory ${dir}`, err);
      }
    }

    await removeStaleTempFiles(dir, targetName);

    tmpPath = join(dir, `.${targetName}${TMP_MARKER}${process.pid}-${randomBytes(6).toString("hex")}`);

    let fh;
    try {
      fh = await open(tmpPath, "wx", mode);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "EACCES" || code === "EPERM" || code === "EROFS") {
        throw permissionError(`permission denied: cannot create a temporary file in ${dir}`, err);
      }
      throw err;
    }
    try {
      await fh.chmod(mode);
      await fh.writeFile(content);
      await fh.sync();
    } catch (err) {
      await fh.close().catch(() => {});
      fh = undefined;
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "EACCES" || code === "EPERM" || code === "EROFS" || code === "ENOSPC") {
        throw permissionError(`could not write temporary file in ${dir}`, err);
      }
      throw err;
    }
    if (fh) await fh.close();

    // Test-only seam for acceptance test 6: pause after the temp file is
    // written and fsynced, before the rename. Inert unless the env var is set.
    if (process.env.SWITCHYARD_TEST_HOLD_BEFORE_RENAME) {
      process.stderr.write(`SWITCHYARD_HOLD_BEFORE_RENAME ${tmpPath}\n`);
      await new Promise<void>(() => {});
    }

    try {
      await rename(tmpPath, targetPath);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "EACCES" || code === "EPERM" || code === "EROFS") {
        throw permissionError(`permission denied: cannot replace ${targetPath}`, err);
      }
      throw err;
    }
    tmpPath = null;

    await fsyncDirectory(dir);
  } finally {
    if (tmpPath) await unlink(tmpPath).catch(() => {});
    await lock.release();
  }
}

async function fsyncDirectory(dir: string): Promise<void> {
  try {
    const dh = await open(dir, "r");
    try {
      await dh.sync();
    } finally {
      await dh.close();
    }
  } catch {
    // Some filesystems refuse fsync on a directory; the rename already landed.
  }
}

/** Remove temp files left by a Switchyard process that was killed mid-write. */
async function removeStaleTempFiles(dir: string, targetName: string): Promise<void> {
  const prefix = `.${targetName}${TMP_MARKER}`;
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.startsWith(prefix)) continue;
    const pid = Number.parseInt(entry.slice(prefix.length).split("-")[0] ?? "", 10);
    if (Number.isInteger(pid) && pid > 0 && !isPidAlive(pid)) {
      await unlink(join(dir, entry)).catch(() => {});
    }
  }
}

function permissionError(what: string, err: unknown): PermissionProblemError {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  const detail = code ? ` (${code})` : "";
  return new PermissionProblemError(`permission denied: ${what}${detail}; nothing was written`);
}

// Track the lock and temp file held by this process so SIGINT/SIGTERM can clean up.
let activeLock: { path: string; token: string } | null = null;
let handlersInstalled = false;

export function installSignalCleanup(): void {
  if (handlersInstalled) return;
  handlersInstalled = true;
  const onSignal = (signal: NodeJS.Signals) => {
    if (activeLock) {
      void releaseLock(activeLock.path, activeLock.token);
      activeLock = null;
    }
    process.exit(signal === "SIGINT" ? 130 : 143);
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
}

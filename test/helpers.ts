import { mkdtemp, mkdir, readFile, writeFile, readdir, rm } from "node:fs/promises";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const repoRoot = join(here, "..");
export const cliPath = join(repoRoot, "src", "cli.ts");
const fixtures = join(here, "fixtures");

export async function makeHome(): Promise<string> {
  return mkdtemp(join(tmpdir(), "switchyard-test-"));
}

export async function cleanupHome(home: string): Promise<void> {
  await rm(home, { recursive: true, force: true });
}

export type FixtureName =
  | "claude-settings.json"
  | "opencode.json"
  | "claude-routed.json"
  | "opencode-routed.json";

export function fixture(name: FixtureName): Promise<string> {
  return readFile(join(fixtures, name), "utf8");
}

export function claudeDir(home: string): string {
  return join(home, ".claude");
}

export function claudePath(home: string): string {
  return join(claudeDir(home), "settings.json");
}

export function opencodeDir(home: string): string {
  return join(home, ".config", "opencode");
}

export function opencodePath(home: string): string {
  return join(opencodeDir(home), "opencode.json");
}

export async function writeFileAt(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content, "utf8");
}

export async function installClaude(home: string, content?: string): Promise<string> {
  const text = content ?? (await fixture("claude-settings.json"));
  await writeFileAt(claudePath(home), text);
  return text;
}

export async function installOpencode(home: string, content?: string): Promise<string> {
  const text = content ?? (await fixture("opencode.json"));
  await writeFileAt(opencodePath(home), text);
  return text;
}

export interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

export interface RunOptions {
  home: string;
  env?: Record<string, string>;
  timeoutMs?: number;
  input?: string;
}

/** Run the Switchyard CLI against a throwaway HOME. Never touches the real home. */
export function runCli(args: string[], opts: RunOptions): CliResult {
  const res = spawnSync(process.execPath, ["--import", "tsx", cliPath, ...args], {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: opts.timeoutMs ?? 30_000,
    input: opts.input,
    env: {
      ...process.env,
      HOME: opts.home,
      // Keep OpenCode's data dir inside the temp home, never the real one.
      XDG_DATA_HOME: join(opts.home, ".local", "share"),
      NO_COLOR: "1",
      FORCE_COLOR: "0",
      ...opts.env,
    },
  });
  return { status: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
}

/** Spawn the CLI without waiting, for the mid-write kill test. */
export function spawnCli(args: string[], opts: RunOptions) {
  return spawn(process.execPath ?? process.execPath, ["--import", "tsx", cliPath, ...args], {
    cwd: repoRoot,
    env: {
      ...process.env,
      HOME: opts.home,
      // Keep OpenCode's data dir inside the temp home, never the real one.
      XDG_DATA_HOME: join(opts.home, ".local", "share"),
      NO_COLOR: "1",
      FORCE_COLOR: "0",
      ...opts.env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

export async function listDir(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch {
    return [];
  }
}

/** Find the table row printed by `status` for an agent. */
export function statusRow(stdout: string, agentName: string): string {
  const line = stdout
    .split(/\r?\n/)
    .find((l) => l.includes(agentName) && (l.includes("│") || l.includes("|")));
  assert.ok(line, `status output should contain a row for ${agentName}:\n${stdout}`);
  return line;
}

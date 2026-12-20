#!/usr/bin/env node
// Launcher for the switchyard CLI: runs src/cli.ts through the tsx installed
// in this package, from any working directory, without npx or a build step.
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const tsx = join(root, "node_modules", "tsx", "dist", "loader.mjs");
const cli = join(root, "src", "cli.ts");

const child = spawn(process.execPath, ["--import", tsx, cli, ...process.argv.slice(2)], {
  stdio: "inherit",
});
child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 1);
});

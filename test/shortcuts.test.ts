import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import {
  cleanupHome,
  makeHome,
  installClaude,
  installOpencode,
  claudePath,
  opencodePath,
  runCli,
  statusRow,
  writeFileAt,
} from "./helpers.ts";

const quiet = { SWITCHYARD_TEST_PROCESSES: "" };

test("sw with no command prints the status table", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));
  await installClaude(home);
  await installOpencode(home);

  const res = runCli([], { home, env: quiet });
  assert.equal(res.status, 0, res.stderr);
  assert.match(statusRow(res.stdout, "claude"), /\bopus\b/);
  assert.match(statusRow(res.stdout, "opencode"), /venice\/llama-3\.3-70b/);
});

test("sw <agent> <model> works without the word use", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));
  await installOpencode(home);

  const res = runCli(["opencode", "venice/qwen3-coder"], { home, env: quiet });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(JSON.parse(await readFile(opencodePath(home), "utf8")).model, "venice/qwen3-coder");
});

test("short agent names: cc is claude, oc is opencode, a unique prefix also works", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));
  await installClaude(home);
  await installOpencode(home);

  assert.equal(runCli(["use", "cc", "sonnet"], { home, env: quiet }).status, 0);
  assert.equal(JSON.parse(await readFile(claudePath(home), "utf8")).model, "sonnet");

  assert.equal(runCli(["oc", "venice/qwen3-coder"], { home, env: quiet }).status, 0);
  assert.equal(JSON.parse(await readFile(opencodePath(home), "utf8")).model, "venice/qwen3-coder");

  assert.equal(runCli(["o", "venice/llama-3.3-70b"], { home, env: quiet }).status, 0);
  assert.equal(JSON.parse(await readFile(opencodePath(home), "utf8")).model, "venice/llama-3.3-70b");
});

test("a partial model name that matches one known model writes that model", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));
  const before = await installOpencode(home);

  const res = runCli(["oc", "qwen"], { home, env: quiet });
  assert.equal(res.status, 0, res.stderr);
  const after = await readFile(opencodePath(home), "utf8");
  assert.equal(after, before.replace('"model": "venice/llama-3.3-70b"', '"model": "venice/qwen3-coder"'));
});

test("a partial model name that matches several models lists only those and takes a number", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));
  await installOpencode(home);

  const res = runCli(["oc", "venice"], { home, env: quiet, input: "2\n" });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /1\) venice\/llama-3\.3-70b/);
  assert.match(res.stdout, /2\) venice\/qwen3-coder/);
  assert.equal(JSON.parse(await readFile(opencodePath(home), "utf8")).model, "venice/qwen3-coder");
});

test("the picker exits cleanly with no input and writes nothing", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));
  const before = await installOpencode(home);

  const res = runCli(["oc"], { home, env: quiet, input: "", timeoutMs: 10_000 });
  assert.notEqual(res.status, 0, "no selection must exit non-zero");
  assert.notEqual(res.status, null, "the picker must not hang waiting for input");
  assert.match(res.stderr, /no model selected/);
  assert.equal(await readFile(opencodePath(home), "utf8"), before);
});

test("sw restore with no id restores the latest snapshot", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));
  const claudeBefore = await installClaude(home);
  const opencodeBefore = await installOpencode(home);

  assert.equal(runCli(["snapshot"], { home }).status, 0);
  assert.equal(runCli(["cc", "sonnet"], { home, env: quiet }).status, 0);
  assert.equal(runCli(["oc", "qwen"], { home, env: quiet }).status, 0);

  const res = runCli(["restore"], { home });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(await readFile(claudePath(home), "utf8"), claudeBefore);
  assert.equal(await readFile(opencodePath(home), "utf8"), opencodeBefore);
});

test("sw restore with no id and no snapshots says so", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));
  await installClaude(home);

  const res = runCli(["restore"], { home });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /no snapshots/i);
});

test("sw setup installs a /sw command for each installed agent", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));
  await installClaude(home);
  await installOpencode(home);

  const res = runCli(["setup"], { home });
  assert.equal(res.status, 0, res.stderr);

  const claudeCmd = await readFile(join(home, ".claude", "commands", "sw.md"), "utf8");
  const opencodeCmd = await readFile(join(home, ".config", "opencode", "commands", "sw.md"), "utf8");
  for (const text of [claudeCmd, opencodeCmd]) {
    assert.match(text, /!`sw \$ARGUMENTS`/, "the command must run sw with the typed arguments");
  }
  assert.match(claudeCmd, /allowed-tools: Bash\(sw \*\)/);

  // Running setup again leaves the same files.
  assert.equal(runCli(["setup"], { home }).status, 0);
  assert.equal(await readFile(join(home, ".claude", "commands", "sw.md"), "utf8"), claudeCmd);
});

test("sw setup leaves an existing sw.md it did not write untouched", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));
  await installClaude(home);
  const mine = "my own sw command\n";
  await writeFileAt(join(home, ".claude", "commands", "sw.md"), mine);

  const res = runCli(["setup"], { home });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /sw\.md/);
  assert.equal(await readFile(join(home, ".claude", "commands", "sw.md"), "utf8"), mine);
});

test("sw setup skips an agent that is not installed", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));
  await installClaude(home);

  const res = runCli(["setup"], { home });
  assert.equal(res.status, 0, res.stderr);
  await assert.rejects(readFile(join(home, ".config", "opencode", "commands", "sw.md"), "utf8"));
});

test("a number as the model picks that entry from the full list, so /sw oc 2 works inside an agent", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));
  await installOpencode(home);

  const res = runCli(["oc", "2"], { home, env: quiet });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(JSON.parse(await readFile(opencodePath(home), "utf8")).model, "venice/qwen3-coder");

  const out = runCli(["oc", "9"], { home, env: quiet });
  assert.notEqual(out.status, 0);
  assert.match(out.stderr, /out of range \(1-2\)/);
});

test("status counts every running session of each agent", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));
  await installClaude(home);
  await installOpencode(home);

  const res = runCli([], { home, env: { SWITCHYARD_TEST_PROCESSES: "claude,claude,claude,opencode,opencode,node" } });
  assert.equal(res.status, 0, res.stderr);
  assert.match(statusRow(res.stdout, "claude"), /\b3 live\b/);
  assert.match(statusRow(res.stdout, "opencode"), /\b2 live\b/);
});

test("a helper process started by an agent session is not counted as another session", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));
  await installOpencode(home);

  // name:pid:ppid. Session 10 started helper 11 with the same name.
  const res = runCli([], { home, env: { SWITCHYARD_TEST_PROCESSES: "opencode:10:1,opencode:11:10,opencode:20:1" } });
  assert.equal(res.status, 0, res.stderr);
  assert.match(statusRow(res.stdout, "opencode"), /\b2 live\b/);
});

test("use prints one short line per fact", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));
  await installClaude(home);

  const res = runCli(["cc", "sonnet"], { home, env: { SWITCHYARD_TEST_PROCESSES: "claude,claude,claude" } });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, "claude: sonnet\n3 running sessions keep the old model until restarted\n");

  const quietRun = runCli(["cc", "opus"], { home, env: quiet });
  assert.equal(quietRun.stdout, "claude: opus\n");
});

test("snapshot and restore print the id only", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));
  await installClaude(home);

  const snap = runCli(["snapshot"], { home });
  const id = snap.stdout.trim().replace(/^snapshot /, "");
  assert.match(snap.stdout, /^snapshot \S+\n$/);
  assert.equal(runCli(["r"], { home }).stdout, `restored ${id}\n`);
});

test("sw w is the watch command and defaults to a one-second refresh", async () => {
  const help = runCli(["--help"], { home: await makeHome() });
  assert.match(help.stdout, /watch\|w/);

  const res = runCli(["w", "--interval", "bad"], { home: await makeHome() });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /invalid --interval/);
});

test("sw b changes both agents to the same short model name", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));
  await installClaude(home);
  await installOpencode(home);

  const claudeBefore = await readFile(claudePath(home), "utf8");
  const opencodeBefore = await readFile(opencodePath(home), "utf8");
  const res = runCli(["b", "qwen"], { home, env: quiet });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^snapshot \S+/m, "sw b must save a snapshot before writing");
  assert.equal(JSON.parse(await readFile(claudePath(home), "utf8")).model, "qwen");
  assert.equal(JSON.parse(await readFile(opencodePath(home), "utf8")).model, "venice/qwen3-coder");

  const restored = runCli(["restore"], { home, env: quiet });
  assert.equal(restored.status, 0, restored.stderr);
  assert.equal(await readFile(claudePath(home), "utf8"), claudeBefore);
  assert.equal(await readFile(opencodePath(home), "utf8"), opencodeBefore);
});

test("sw b accepts a different model for Claude Code and OpenCode", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));
  await installClaude(home);
  await installOpencode(home);

  const res = runCli(["b", "sonnet", "qwen"], { home, env: quiet });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(JSON.parse(await readFile(claudePath(home), "utf8")).model, "sonnet");
  assert.equal(JSON.parse(await readFile(opencodePath(home), "utf8")).model, "venice/qwen3-coder");
});

test("sw b with no arguments picks Claude Code then reuses its model for OpenCode", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));
  await writeFileAt(claudePath(home), JSON.stringify({ model: "qwen3-coder" }, null, 2) + "\n");
  await installOpencode(home);

  const res = runCli(["b"], { home, env: quiet, input: "1\n\n" });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /same for OpenCode\?/i);
  assert.equal(JSON.parse(await readFile(claudePath(home), "utf8")).model, "qwen3-coder");
  assert.equal(JSON.parse(await readFile(opencodePath(home), "utf8")).model, "venice/qwen3-coder");
});

test("sw b can open a separate OpenCode picker", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));
  await installClaude(home);
  await installOpencode(home);

  const res = runCli(["b"], { home, env: quiet, input: "1\nn\n2\n" });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(JSON.parse(await readFile(claudePath(home), "utf8")).model, "opus");
  assert.equal(JSON.parse(await readFile(opencodePath(home), "utf8")).model, "venice/qwen3-coder");
});

test("sw b same-for-OpenCode maps a Claude model name to OpenCode's own id", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));
  await writeFileAt(claudePath(home), JSON.stringify({ model: "muse-spark-open[1m]" }, null, 2) + "\n");
  await writeFileAt(
    opencodePath(home),
    JSON.stringify(
      {
        model: "nexus-fireworks/auto",
        provider: { "nexus-fireworks": { models: { auto: {}, "accounts/fireworks/models/muse-spark-open": {} } } },
      },
      null,
      2,
    ) + "\n",
  );

  const res = runCli(["b"], { home, env: quiet, input: "1\n\n" });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(JSON.parse(await readFile(claudePath(home), "utf8")).model, "muse-spark-open[1m]");
  assert.equal(
    JSON.parse(await readFile(opencodePath(home), "utf8")).model,
    "nexus-fireworks/accounts/fireworks/models/muse-spark-open",
  );
});

test("sw b writes nothing when OpenCode has no matching model", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));
  await writeFileAt(claudePath(home), JSON.stringify({ model: "only-claude-has-this" }, null, 2) + "\n");
  await installOpencode(home);
  const claudeBefore = await readFile(claudePath(home), "utf8");
  const opencodeBefore = await readFile(opencodePath(home), "utf8");

  const res = runCli(["b"], { home, env: quiet, input: "1\n\n" });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /OpenCode.*provider\/model|no OpenCode model/i);
  assert.equal(await readFile(claudePath(home), "utf8"), claudeBefore);
  assert.equal(await readFile(opencodePath(home), "utf8"), opencodeBefore);
});

test("OpenCode refuses a model without a provider prefix", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));
  await installOpencode(home);
  const before = await readFile(opencodePath(home), "utf8");

  const res = runCli(["oc", "made-up-model"], { home, env: quiet });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /provider\/model/);
  assert.equal(await readFile(opencodePath(home), "utf8"), before);
});

test("status tables are compact: one separator line per table", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));
  await installClaude(home);
  await installOpencode(home);
  const res = runCli([], { home, env: { SWITCHYARD_TEST_PROCESSES: "claude:111:1,opencode:222:1" } });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout.split("\n").filter((l) => l.startsWith("├")).length, 2, res.stdout);
});

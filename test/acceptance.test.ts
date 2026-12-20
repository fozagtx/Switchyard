import { test } from "node:test";
import assert from "node:assert/strict";
import { chmod, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import {
  cleanupHome,
  makeHome,
  installClaude,
  installOpencode,
  claudePath,
  opencodePath,
  claudeDir,
  opencodeDir,
  runCli,
  spawnCli,
  listDir,
  fixture,
  writeFileAt,
  statusRow,
} from "./helpers.ts";

// ---------------------------------------------------------------------------
// Test 4: use claude <model> changes the model and nothing else.
// ---------------------------------------------------------------------------
test("4: use claude <model> writes the model and leaves every other byte identical", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));

  const before = await installClaude(home);
  const newModel = "claude-sonnet-4-5-20250929";

  const res = runCli(["use", "claude", newModel], { home });
  assert.equal(res.status, 0, `use should succeed, stderr: ${res.stderr}`);

  const after = await readFile(claudePath(home), "utf8");

  // The only byte span that may differ is the value of the top-level "model" key.
  const expected = before.replace('"model": "opus"', `"model": "${newModel}"`);
  assert.notEqual(expected, before, "fixture must contain the model key");
  assert.equal(after, expected, "every byte outside the model value must be identical");

  const parsed = JSON.parse(after);
  assert.equal(parsed.model, newModel);
  const original = JSON.parse(before);
  for (const key of Object.keys(original)) {
    if (key === "model") continue;
    assert.deepEqual(parsed[key], original[key], `key ${key} must be unchanged`);
  }

  const leftovers = (await listDir(claudeDir(home))).filter((f) => f.includes("tmp"));
  assert.deepEqual(leftovers, [], "no temp files may remain after a successful write");
});

// ---------------------------------------------------------------------------
// Test 6: a write killed mid-write leaves the original intact and parseable.
// ---------------------------------------------------------------------------
test("6: use killed mid-write leaves the original file intact and parseable", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));

  const before = await installClaude(home);

  const child = spawnCli(["use", "claude", "claude-haiku-4-5"], {
    home,
    env: { SWITCHYARD_TEST_HOLD_BEFORE_RENAME: "1" },
  });

  // Wait for the child to announce it has written and fsynced the temp file
  // and is holding just before the rename.
  let stderr = "";
  const marker = "SWITCHYARD_HOLD_BEFORE_RENAME";
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`child never reached the hold marker; stderr so far: ${stderr}`));
    }, 20_000);
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
      if (stderr.includes(marker)) {
        clearTimeout(timer);
        child.kill("SIGKILL");
      }
    });
    child.on("exit", () => {
      clearTimeout(timer);
      if (stderr.includes(marker)) resolve();
      else reject(new Error(`child exited before the hold marker; stderr: ${stderr}`));
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });

  // The kill landed after the temp file was written, before the rename.
  assert.ok(stderr.includes(marker), "child must have reached the hold point");

  const after = await readFile(claudePath(home), "utf8");
  assert.equal(after, before, "the original file must be byte-for-byte intact after a mid-write kill");
  assert.doesNotThrow(() => JSON.parse(after), "the original file must still be parseable");
});

// ---------------------------------------------------------------------------
// Test 10: snapshot, then use, then restore puts both files back byte for byte.
// ---------------------------------------------------------------------------
test("10: snapshot then use then restore restores both configs byte for byte", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));

  const claudeBefore = await installClaude(home);
  const opencodeBefore = await installOpencode(home);

  const snap = runCli(["snapshot"], { home });
  assert.equal(snap.status, 0, `snapshot should succeed, stderr: ${snap.stderr}`);
  const idMatch = snap.stdout.match(/Snapshot (\S+) saved/);
  assert.ok(idMatch, `snapshot output must name the snapshot id, got: ${snap.stdout}`);
  const id = idMatch[1];

  const useClaude = runCli(["use", "claude", "claude-opus-4-1"], { home });
  assert.equal(useClaude.status, 0, `use claude should succeed, stderr: ${useClaude.stderr}`);
  const useOpencode = runCli(["use", "opencode", "venice/qwen3-coder"], { home });
  assert.equal(useOpencode.status, 0, `use opencode should succeed, stderr: ${useOpencode.stderr}`);

  // Confirm the use calls actually changed both files, or the test proves nothing.
  assert.notEqual(await readFile(claudePath(home), "utf8"), claudeBefore);
  assert.notEqual(await readFile(opencodePath(home), "utf8"), opencodeBefore);

  const restore = runCli(["restore", id], { home });
  assert.equal(restore.status, 0, `restore should succeed, stderr: ${restore.stderr}`);

  assert.equal(await readFile(claudePath(home), "utf8"), claudeBefore);
  assert.equal(await readFile(opencodePath(home), "utf8"), opencodeBefore);

  const claudeLeftovers = (await listDir(claudeDir(home))).filter((f) => f.includes("tmp"));
  const opencodeLeftovers = (await listDir(opencodeDir(home))).filter((f) => f.includes("tmp"));
  assert.deepEqual(claudeLeftovers, []);
  assert.deepEqual(opencodeLeftovers, []);
});

// ---------------------------------------------------------------------------
// Test 1: both configs exist with known models -> status lists both.
// ---------------------------------------------------------------------------
test("1: status shows one row per agent with the model from its file", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));

  await installClaude(home);
  await installOpencode(home);

  const res = runCli(["status"], { home, env: { SWITCHYARD_TEST_PROCESSES: "" } });
  assert.equal(res.status, 0, `status should exit 0, stderr: ${res.stderr}`);

  const claudeRow = statusRow(res.stdout, "claude");
  const opencodeRow = statusRow(res.stdout, "opencode");
  assert.match(claudeRow, /\bopus\b/, `claude row should show its model:\n${claudeRow}`);
  assert.match(opencodeRow, /venice\/llama-3\.3-70b/, `opencode row should show its model:\n${opencodeRow}`);
});

// ---------------------------------------------------------------------------
// Test 2: one config absent -> that row reads not installed, other unaffected.
// ---------------------------------------------------------------------------
test("2: a missing config shows as not installed and the other row is unaffected", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));

  await installOpencode(home);

  const res = runCli(["status"], { home, env: { SWITCHYARD_TEST_PROCESSES: "" } });
  assert.equal(res.status, 0, `status should exit 0, stderr: ${res.stderr}`);

  const claudeRow = statusRow(res.stdout, "claude");
  const opencodeRow = statusRow(res.stdout, "opencode");
  assert.match(claudeRow, /not installed/i, `claude row should read not installed:\n${claudeRow}`);
  assert.match(opencodeRow, /venice\/llama-3\.3-70b/, `opencode row should be unaffected:\n${opencodeRow}`);
});

// ---------------------------------------------------------------------------
// Test 3: unrecognised layout -> model reads unknown, exit 0, file untouched.
// ---------------------------------------------------------------------------
test("3: an unrecognised config reads unknown with exit code 0 and is left untouched", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));

  const weird = '{\n  "theme": "dark",\n  "model": { "nested": true }\n}\n';
  await installClaude(home, weird);
  await installOpencode(home);

  const res = runCli(["status"], { home, env: { SWITCHYARD_TEST_PROCESSES: "" } });
  assert.equal(res.status, 0, `status should exit 0 even for an unknown layout, stderr: ${res.stderr}`);

  const claudeRow = statusRow(res.stdout, "claude");
  assert.match(claudeRow, /\bunknown\b/i, `claude row should read unknown:\n${claudeRow}`);
  assert.match(statusRow(res.stdout, "opencode"), /venice\/llama-3\.3-70b/);
  assert.equal(await readFile(claudePath(home), "utf8"), weird, "unrecognised config must be left untouched");

  // Non-JSON content is also unrecognised, not a crash.
  const broken = "this is not json at all\n";
  await installClaude(home, broken);
  const res2 = runCli(["status"], { home, env: { SWITCHYARD_TEST_PROCESSES: "" } });
  assert.equal(res2.status, 0);
  assert.match(statusRow(res2.stdout, "claude"), /\bunknown\b/i);
  assert.equal(await readFile(claudePath(home), "utf8"), broken);
});

// ---------------------------------------------------------------------------
// Test 5: absent config -> use exits non-zero, names the agent, creates nothing.
// ---------------------------------------------------------------------------
test("5: use on a missing config exits non-zero, names the agent, creates no file", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));

  const res = runCli(["use", "claude", "claude-sonnet-4-5"], { home });
  assert.notEqual(res.status, 0, "use on a missing config must exit non-zero");
  assert.match(res.stderr, /claude/, `message should name the missing agent, got: ${res.stderr}`);
  assert.match(res.stderr, /not installed|no config/i);
  assert.deepEqual(await listDir(claudeDir(home)), [], "no file may be created for a missing agent");
});

// ---------------------------------------------------------------------------
// Test 7: a lock file is already held -> second run names the lock, never writes.
// ---------------------------------------------------------------------------
test("7: use while the lock is held exits with a message naming the lock and never writes", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));

  const before = await installClaude(home);
  const lock = join(home, ".switchyard", "write.lock");
  await writeFileAt(lock, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), token: "held-by-test" }));

  const res = runCli(["use", "claude", "claude-opus-4-1"], { home, timeoutMs: 20_000 });
  assert.notEqual(res.status, 0, "a held lock must make use exit non-zero");
  assert.match(res.stderr, /lock/i, `message should name the lock, got: ${res.stderr}`);
  assert.ok(res.stderr.includes(lock), `message should include the lock path ${lock}, got: ${res.stderr}`);
  assert.equal(await readFile(claudePath(home), "utf8"), before, "config must not be written while locked");
  assert.equal(
    JSON.parse(await readFile(lock, "utf8")).token,
    "held-by-test",
    "the holder's lock file must be left alone",
  );
});

// ---------------------------------------------------------------------------
// Test 8: one agent running -> that row is marked live.
// ---------------------------------------------------------------------------
test("8: a running agent's row is marked live", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));

  await installClaude(home);
  await installOpencode(home);

  const res = runCli(["status"], { home, env: { SWITCHYARD_TEST_PROCESSES: "claude,node" } });
  assert.equal(res.status, 0, `status should exit 0, stderr: ${res.stderr}`);

  const claudeRow = statusRow(res.stdout, "claude");
  const opencodeRow = statusRow(res.stdout, "opencode");
  assert.match(claudeRow, /\blive\b/i, `claude row should be marked live:\n${claudeRow}`);
  assert.doesNotMatch(opencodeRow, /\blive\b/i, `opencode row should not be live:\n${opencodeRow}`);
});

// ---------------------------------------------------------------------------
// Test 9: use on a live agent writes, then warns the process holds old settings.
// ---------------------------------------------------------------------------
test("9: use on a running agent writes the file and says the process still holds previous settings", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));

  await installClaude(home);

  const res = runCli(["use", "claude", "claude-sonnet-4-5"], {
    home,
    env: { SWITCHYARD_TEST_PROCESSES: "claude" },
  });
  assert.equal(res.status, 0, `use should succeed, stderr: ${res.stderr}`);
  assert.equal(JSON.parse(await readFile(claudePath(home), "utf8")).model, "claude-sonnet-4-5");
  assert.match(
    res.stdout,
    /running claude process is still holding its previous settings/i,
    `output should warn about the running process, got: ${res.stdout}`,
  );
});

// ---------------------------------------------------------------------------
// Test 11: unknown agent name -> non-zero, message lists the known agents.
// ---------------------------------------------------------------------------
test("11: use with an unknown agent lists the agents Switchyard knows", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));

  await installClaude(home);

  const res = runCli(["use", "nope", "some-model"], { home });
  assert.notEqual(res.status, 0, "unknown agent must exit non-zero");
  assert.match(res.stderr, /claude/, `message should list claude, got: ${res.stderr}`);
  assert.match(res.stderr, /opencode/, `message should list opencode, got: ${res.stderr}`);
  assert.match(res.stderr, /nope/);
});

// ---------------------------------------------------------------------------
// Test 12: read-only config -> non-zero, permission message, no partial file.
// ---------------------------------------------------------------------------
test("12: use on a read-only config fails with a permission message and leaves nothing behind", async (t) => {
  const home = await makeHome();
  t.after(async () => {
    await chmod(claudePath(home), 0o644).catch(() => {});
    await cleanupHome(home);
  });

  const before = await installClaude(home);
  await chmod(claudePath(home), 0o444);

  const res = runCli(["use", "claude", "claude-opus-4-1"], { home });
  assert.notEqual(res.status, 0, "a read-only config must make use exit non-zero");
  assert.match(res.stderr, /permission/i, `message should name the permission problem, got: ${res.stderr}`);
  assert.equal(await readFile(claudePath(home), "utf8"), before, "read-only config must be unchanged");
  assert.equal((await stat(claudePath(home))).mode & 0o777, 0o444, "file mode must be unchanged");

  const leftovers = (await listDir(claudeDir(home))).filter((f) => f !== "settings.json");
  assert.deepEqual(leftovers, [], "no temp or partial file may remain after a permission failure");
});

// ---------------------------------------------------------------------------
// Extra: status after use reports exactly the model use was given, for both agents.
// ---------------------------------------------------------------------------
test("extra: status after use reports exactly the model that use was given", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));

  await installClaude(home);
  await installOpencode(home);

  const cases: [string, string][] = [
    ["claude", "claude-sonnet-4-5-20250929"],
    ["opencode", "venice/qwen3-coder-480b"],
  ];
  for (const [agentName, model] of cases) {
    const use = runCli(["use", agentName, model], { home, env: { SWITCHYARD_TEST_PROCESSES: "" } });
    assert.equal(use.status, 0, `use ${agentName} should succeed, stderr: ${use.stderr}`);

    const status = runCli(["status"], { home, env: { SWITCHYARD_TEST_PROCESSES: "" } });
    assert.equal(status.status, 0, `status should succeed, stderr: ${status.stderr}`);
    const row = statusRow(status.stdout, agentName);
    assert.ok(row.includes(model), `${agentName} row should show exactly "${model}":\n${row}`);
  }
});

// ---------------------------------------------------------------------------
// Nexus integration: status shows routed, restore from Nexus reproduces bytes.
// ---------------------------------------------------------------------------
test("Nexus integration: status shows agents routed by Nexus and restore from the Nexus snapshot reproduces each config byte for byte", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));

  const claudeOriginal = await fixture("claude-settings.json");
  const opencodeOriginal = await fixture("opencode.json");
  const claudeRouted = await fixture("claude-routed.json");
  const opencodeRouted = await fixture("opencode-routed.json");

  // Live configs as Nexus leaves them after routing.
  await installClaude(home, claudeRouted);
  await installOpencode(home, opencodeRouted);

  // Nexus snapshots of the pre-Nexus originals, in Nexus's own format.
  await writeFileAt(
    join(home, ".nexus", "claude", "provider-backup.json"),
    JSON.stringify(
      {
        configPath: claudePath(home),
        snapshot: { existed: true, raw: claudeOriginal, mode: 0o600, gid: 20 },
      },
      null,
      2,
    ),
  );
  await writeFileAt(
    join(home, ".nexus", "opencode", "config-backup.0123456789abcdef.json"),
    JSON.stringify(
      {
        configPath: opencodePath(home),
        snapshot: { existed: true, raw: opencodeOriginal, mode: 0o600, gid: 20 },
      },
      null,
      2,
    ),
  );

  const status = runCli(["status"], { home, env: { SWITCHYARD_TEST_PROCESSES: "" } });
  assert.equal(status.status, 0, `status should exit 0, stderr: ${status.stderr}`);
  assert.match(statusRow(status.stdout, "claude"), /routed/i, `claude row should show Nexus routing:\n${status.stdout}`);
  assert.match(statusRow(status.stdout, "opencode"), /routed/i, `opencode row should show Nexus routing:\n${status.stdout}`);

  const restore = runCli(["restore", "nexus"], { home });
  assert.equal(restore.status, 0, `restore nexus should succeed, stderr: ${restore.stderr}`);

  assert.equal(await readFile(claudePath(home), "utf8"), claudeOriginal, "claude config must match the Nexus snapshot byte for byte");
  assert.equal(await readFile(opencodePath(home), "utf8"), opencodeOriginal, "opencode config must match the Nexus snapshot byte for byte");

  // After restoring the pre-Nexus originals, neither agent is Nexus-routed any more.
  const after = runCli(["status"], { home, env: { SWITCHYARD_TEST_PROCESSES: "" } });
  assert.equal(after.status, 0);
  assert.doesNotMatch(statusRow(after.stdout, "claude"), /routed/i);
  assert.doesNotMatch(statusRow(after.stdout, "opencode"), /routed/i);
});

// ---------------------------------------------------------------------------
// Extra: use <agent> without a model offers a picker and writes the choice.
// ---------------------------------------------------------------------------
test("extra: use opencode with no model lists models from its config and writes the numbered pick", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));

  const before = await installOpencode(home);

  const res = runCli(["use", "opencode"], { home, input: "2\n" });
  assert.equal(res.status, 0, `picker should succeed, stderr: ${res.stderr}`);
  assert.match(res.stdout, /1\) venice\/llama-3\.3-70b\s+\(current\)/, `list should mark the current model:\n${res.stdout}`);
  assert.match(res.stdout, /2\) venice\/qwen3-coder/, `list should include models declared in the config:\n${res.stdout}`);

  const after = await readFile(opencodePath(home), "utf8");
  assert.equal(after, before.replace('"model": "venice/llama-3.3-70b"', '"model": "venice/qwen3-coder"'));
  assert.equal(JSON.parse(after).model, "venice/qwen3-coder");
});

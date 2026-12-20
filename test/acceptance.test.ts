import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, stat, chmod } from "node:fs/promises";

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

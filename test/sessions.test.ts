import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import { cleanupHome, installClaude, installOpencode, makeHome, runCli, writeFileAt } from "./helpers.ts";

/** One line of the sessions table that starts with this agent and pid. */
function sessionRow(stdout: string, agent: string, pid: number): string {
  const line = stdout.split("\n").find((l) => new RegExp(`│\\s*${agent}\\s*│\\s*${pid}\\s*│`).test(l));
  assert.ok(line, `no session row for ${agent} ${pid} in:\n${stdout}`);
  return line;
}

async function claudeSession(home: string, pid: number, sessionId: string, cwd: string, status: string) {
  await writeFileAt(join(home, ".claude", "sessions", `${pid}.json`), JSON.stringify({ pid, sessionId, cwd, status }));
}

test("sw lists each running Claude Code session with its folder, state, model in use and subagents", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));
  await installClaude(home);

  await claudeSession(home, 111, "s-one", "/work/a", "busy");
  await claudeSession(home, 222, "s-dead", "/work/old", "idle"); // no process: must not show

  const project = join(home, ".claude", "projects", "-work-a");
  await writeFileAt(
    join(project, "s-one.jsonl"),
    [
      JSON.stringify({ type: "user", message: { role: "user", content: "hi" } }),
      JSON.stringify({ type: "assistant", message: { model: "opus", content: [] } }),
      JSON.stringify({ type: "assistant", message: { model: "kimi-latest", content: [] } }),
      "",
    ].join("\n"),
  );
  await writeFileAt(join(project, "s-one", "subagents", "agent-1.meta.json"), JSON.stringify({ agentType: "Explore" }));
  await writeFileAt(join(project, "s-one", "subagents", "agent-2.meta.json"), JSON.stringify({ agentType: "Plan", finished: true }));

  const res = runCli([], { home, env: { SWITCHYARD_TEST_PROCESSES: "claude:111:1" } });
  assert.equal(res.status, 0, res.stderr);
  const row = sessionRow(res.stdout, "claude", 111);
  assert.match(row, /\/work\/a/);
  assert.match(row, /\bbusy\b/);
  assert.match(row, /kimi-latest/, "model in use is the last model the transcript used");
  assert.match(row, /1 running \/ 2/);
  assert.doesNotMatch(res.stdout, /│\s*claude\s*│\s*222\s*│/, "a session file whose process is gone is not listed");
});

test("sw lists each running OpenCode session from opencode.db with its subagents", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));
  await installOpencode(home);

  const dataDir = join(home, ".local", "share", "opencode");
  await mkdir(dataDir, { recursive: true });
  const db = new DatabaseSync(join(dataDir, "opencode.db"));
  db.exec(`create table session_v2 (id text, parent_id text, directory text, agent text, model text,
    time_busy integer, time_idle integer, time_updated integer, time_archived integer, time_suspended integer)`);
  const add = db.prepare("insert into session_v2 values (?, ?, ?, ?, ?, ?, ?, ?, null, null)");
  const m = (provider: string, id: string) => JSON.stringify({ id, providerID: provider });
  add.run("ses_top", null, "/work/b", "build", m("venice", "glm-5"), 500, 400, 500); // busy
  add.run("ses_sub1", "ses_top", "/work/b", "judge", m("venice", "glm-5"), 600, null, 600); // running
  add.run("ses_sub2", "ses_top", "/work/b", "explore", m("venice", "glm-5"), 300, 350, 350); // finished
  add.run("ses_older", null, "/work/b", "build", m("venice", "old"), 100, 200, 200); // older, same folder
  db.close();

  const res = runCli([], { home, env: { SWITCHYARD_TEST_PROCESSES: "opencode:10:1:/work/b" } });
  assert.equal(res.status, 0, res.stderr);
  const row = sessionRow(res.stdout, "opencode", 10);
  assert.match(row, /\/work\/b/);
  assert.match(row, /\bbusy\b/);
  assert.match(row, /venice\/glm-5/);
  assert.match(row, /1 running \/ 2/);
});

test("two OpenCode processes in one folder map to its two newest sessions, not the same one twice", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));
  await installOpencode(home);

  const dataDir = join(home, ".local", "share", "opencode");
  await mkdir(dataDir, { recursive: true });
  const db = new DatabaseSync(join(dataDir, "opencode.db"));
  db.exec(`create table session_v2 (id text, parent_id text, directory text, agent text, model text,
    time_busy integer, time_idle integer, time_updated integer, time_archived integer, time_suspended integer)`);
  const add = db.prepare("insert into session_v2 values (?, ?, ?, ?, ?, ?, ?, ?, null, null)");
  add.run("ses_a", null, "/w", "build", JSON.stringify({ id: "new", providerID: "p" }), 900, 950, 950);
  add.run("ses_b", null, "/w", "build", JSON.stringify({ id: "older", providerID: "p" }), 800, 850, 850);
  db.close();

  const res = runCli([], { home, env: { SWITCHYARD_TEST_PROCESSES: "opencode:10:1:/w,opencode:20:1:/w" } });
  assert.equal(res.status, 0, res.stderr);
  const models = [sessionRow(res.stdout, "opencode", 10), sessionRow(res.stdout, "opencode", 20)].map((r) =>
    /p\/(new|older)/.exec(r)?.[1],
  );
  assert.deepEqual(models.sort(), ["new", "older"]);
});

test("no sessions table when nothing is running", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));
  await installClaude(home);
  const res = runCli([], { home, env: { SWITCHYARD_TEST_PROCESSES: "" } });
  assert.equal(res.status, 0, res.stderr);
  assert.doesNotMatch(res.stdout, /Subagents/);
});

test("a live process is still listed when the agent has no config file", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));

  const res = runCli([], { home, env: { SWITCHYARD_TEST_PROCESSES: "claude:111:1" } });
  assert.equal(res.status, 0, res.stderr);
  const row = sessionRow(res.stdout, "claude", 111);
  assert.match(row, /unknown/, "missing session records are unknown, not confirmed zeroes");
  assert.doesNotMatch(row, /0 running \/ 0/);
  assert.match(statusRowForSummary(res.stdout), /1 live/);
});

function statusRowForSummary(stdout: string): string {
  return stdout.split("\n").find((l) => /│\s*claude\s*│/.test(l) && !/│\s*claude\s*│\s*\d+\s*│/.test(l)) ?? "";
}

test("OpenCode sessions with time_suspended set are still inspected while busy", async (t) => {
  const home = await makeHome();
  t.after(() => cleanupHome(home));
  await installOpencode(home);
  const dataDir = join(home, ".local", "share", "opencode");
  await mkdir(dataDir, { recursive: true });
  const db = new DatabaseSync(join(dataDir, "opencode.db"));
  db.exec(`create table session_v2 (id text, parent_id text, directory text, agent text, model text,
    time_busy integer, time_idle integer, time_updated integer, time_archived integer, time_suspended integer)`);
  db.prepare("insert into session_v2 values (?, null, '/w', 'build', ?, 500, null, 500, null, 500)")
    .run("ses_live", JSON.stringify({ id: "glm-5", providerID: "venice" }));
  db.prepare("insert into session_v2 values (?, ?, '/w', 'explore', ?, 600, null, 600, null, 600)")
    .run("ses_child", "ses_live", JSON.stringify({ id: "glm-5", providerID: "venice" }));
  db.close();

  const res = runCli([], { home, env: { SWITCHYARD_TEST_PROCESSES: "opencode:10:1:/w" } });
  assert.equal(res.status, 0, res.stderr);
  const row = sessionRow(res.stdout, "opencode", 10);
  assert.match(row, /busy/);
  assert.match(row, /1 running \/ 1/);
});

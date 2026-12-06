import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../echo-compliance/scripts/echo.mjs");

function sandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "echo-skill-"));
  const store = path.join(dir, "ledger.json");
  const cli = (args, input) => {
    const r = spawnSync(process.execPath, [CLI, "--store", store, ...args], { encoding: "utf8", input, cwd: dir });
    return { code: r.status, out: r.stdout, err: r.stderr, json: () => JSON.parse(r.stdout) };
  };
  return { dir, store, cli };
}

test("help and unknown command", () => {
  const { cli } = sandbox();
  assert.match(cli(["--help"]).out, /Usage: node echo.mjs/);
  const bad = cli(["frobnicate"]);
  assert.equal(bad.code, 2);
  assert.match(bad.err, /Unknown command/);
});

test("full lifecycle: log, guardrails, close with evidence, report, audit", () => {
  const { dir, store, cli } = sandbox();
  const t0 = "2026-03-01T08:00:00Z";
  const t1 = "2026-03-05T09:00:00Z";

  const logged = cli(["log", "--json", "--now", t0, "--site", "Block B", "--foreman", "Ife", "--text", "Unsafe scaffold on north side. Steel delivery delayed."]);
  assert.equal(logged.code, 0, logged.err);
  const { log } = logged.json();
  assert.equal(log.structured.reportPriority, "High");
  assert.ok(log.actionItems.length >= 2);
  assert.equal(fs.statSync(store).mode & 0o777, 0o600);

  const pulse = cli(["pulse", "--json", "--now", t1, "--site", "block b"]).json();
  assert.equal(pulse.siteName, "Block B");
  assert.ok(pulse.metrics.criticalPending >= 1);

  const critical = cli(["actions", "--json", "--now", t1]).json().actions.find((a) => a.reminderLevel === "critical");
  const blocked = cli(["update-action", critical.id, "--status", "closed", "--now", t1]);
  assert.equal(blocked.code, 2);
  assert.match(blocked.err, /acknowledged/);

  assert.match(cli(["ack-critical", "--now", t1]).out, /Acknowledged \d+/);
  const noEvidence = cli(["update-action", critical.id, "--status", "closed", "--now", t1]);
  assert.match(noEvidence.err, /Evidence is required/);

  const closed = cli(["update-action", critical.id, "--status", "closed", "--evidence", "Tag SC-114", "--now", t1, "--json"]).json();
  assert.equal(closed.action.status, "closed");
  assert.equal(closed.action.closureEvidence, "Tag SC-114");

  const reportPath = path.join(dir, "out", "pack.md");
  assert.equal(cli(["report", "--site", "Block B", "--out", reportPath, "--now", t1]).code, 0);
  const md = fs.readFileSync(reportPath, "utf8");
  assert.match(md, /# Compliance Pack — Block B/);
  assert.match(md, /## Open actions/);

  const events = cli(["audit", "--json"]).json().events.map((e) => e.type);
  assert.deepEqual(events.slice(0, 3), ["action_updated", "critical_acknowledged", "log_created"]);
});

test("agent-structured input is used and validated", () => {
  const { cli } = sandbox();
  const ok = cli([
    "log", "--json", "--site", "S", "--foreman", "F", "--text", "Crane lifts tomorrow.",
    "--structured", JSON.stringify({ priority: "Medium", risks: ["Lift in high wind"], actions: [{ description: "Check wind limits", owner: "Sam", dueInDays: 0 }] })
  ]).json();
  assert.equal(ok.log.structured.structuredBy, "agent");
  assert.equal(ok.log.actionItems[0].owner, "Sam");

  const bad = cli(["log", "--site", "S", "--foreman", "F", "--text", "x", "--structured", '{"priority":"Severe"}']);
  assert.equal(bad.code, 2);
  assert.match(bad.err, /priority must be one of/);
  assert.equal(cli(["logs", "--json"]).json().logs.length, 1, "rejected log is not written");
});

test("stdin text, personal-data warning and missing fields", () => {
  const { cli } = sandbox();
  const r = cli(["log", "--site", "S", "--foreman", "F", "--text", "-"], "Call me on 07700 900123.");
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /Possible personal data/);
  const missing = cli(["log", "--site", "S", "--text", "hi"]);
  assert.equal(missing.code, 2);
  assert.match(missing.err, /foreman is required/);
});

test("unknown site lists known sites", () => {
  const { cli } = sandbox();
  cli(["log", "--site", "Alpha", "--foreman", "F", "--text", "ok"]);
  const r = cli(["digest", "--site", "Beta"]);
  assert.equal(r.code, 2);
  assert.match(r.err, /Known sites: Alpha/);
});

test("export/import round-trip is web-app compatible and de-duplicates", () => {
  const { dir, cli } = sandbox();
  cli(["log", "--site", "A", "--foreman", "F", "--text", "Delay on site."]);
  const file = path.join(dir, "backup.json");
  cli(["export", "--out", file]);
  const backup = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(backup.version, 1);
  assert.ok(Array.isArray(backup.logs) && backup.logs.length === 1);

  const other = sandbox();
  assert.match(other.cli(["import", file]).out, /Imported 1 log/);
  assert.match(other.cli(["import", file]).out, /Imported 0 log/);

  fs.writeFileSync(path.join(dir, "enc.json"), JSON.stringify({ encrypted: true }));
  assert.match(other.cli(["import", path.join(dir, "enc.json")]).err, /encrypted/);
});

test("corrupt ledger is reported, never overwritten", () => {
  const { store, cli } = sandbox();
  fs.writeFileSync(store, "{ not json");
  const r = cli(["log", "--site", "S", "--foreman", "F", "--text", "x"]);
  assert.equal(r.code, 2);
  assert.match(r.err, /not valid JSON/);
  assert.equal(fs.readFileSync(store, "utf8"), "{ not json");
});

test("CLI source makes no network calls", () => {
  const dir = path.dirname(CLI);
  for (const file of ["echo.mjs", "lib/core.mjs"]) {
    const src = fs.readFileSync(path.join(dir, file), "utf8");
    assert.doesNotMatch(src, /\bfetch\(|node:https?|node:net|node:dgram|child_process|XMLHttpRequest|WebSocket/, file);
  }
});

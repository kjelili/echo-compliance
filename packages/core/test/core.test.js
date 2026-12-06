import { test } from "node:test";
import assert from "node:assert/strict";
import {
  acknowledgeCritical,
  applyActionUpdate,
  buildCompliancePulse,
  buildLog,
  buildRecurringRisks,
  detectSensitiveData,
  isDueWithin,
  isValidIsoDate,
  normalizeLog,
  structureDailyLog,
  ValidationError
} from "../src/index.js";

const NOW = new Date("2026-03-10T09:00:00.000Z");

function log(overrides = {}) {
  return buildLog({ siteName: "Site A", foreman: "Ife", updateText: "Routine update.", id: "L1", now: NOW, ...overrides });
}

test("routine update with lookalike words is not escalated", () => {
  const r = structureDailyLog({
    siteName: "A",
    foreman: "B",
    updateText: "Drainage trench backfilled. Isolated the DB board and updated the permit template. No risk to the public.",
    attachments: []
  });
  assert.deepEqual(r.tags.filter((t) => ["delay", "weather", "safety"].includes(t)), []);
  assert.equal(r.structured.reportPriority, "Low");
  assert.deepEqual(r.structured.riskWatchlist, []);
});

test("genuine hazards are High priority and captured as risks", () => {
  const r = structureDailyLog({
    siteName: "A",
    foreman: "B",
    updateText: "Foundation works complete. Delay from rain this afternoon. Near-miss at the scaffold edge.",
    attachments: [{ filename: "x.jpg" }]
  });
  for (const tag of ["progress", "delay", "safety", "weather"]) assert.ok(r.tags.includes(tag), tag);
  assert.equal(r.structured.reportPriority, "High");
  assert.ok(r.structured.riskWatchlist.some((risk) => /near-miss/i.test(risk)));
  assert.ok(r.structured.recommendedActions.some((a) => /scaffold/i.test(a)));
  assert.equal(r.structured.photoCount, 1);
});

test("agent override is validated and merged", () => {
  const r = structureDailyLog({
    siteName: "A",
    foreman: "B",
    updateText: "Quiet day.",
    override: {
      priority: "Medium",
      risks: ["Crane lift planned in high wind window"],
      actions: [{ description: "Confirm lift plan wind limits", owner: "Sam", dueInDays: 0 }, "Brief crew"]
    }
  });
  assert.equal(r.structured.reportPriority, "Medium");
  assert.equal(r.structured.structuredBy, "agent");
  assert.equal(r.actionTemplates[0].owner, "Sam");
  assert.equal(r.actionTemplates[0].dueInDays, 0);
  assert.equal(r.actionTemplates[1].owner, "B");
  assert.throws(() => structureDailyLog({ siteName: "A", foreman: "B", updateText: "x", override: { priority: "Huge" } }), ValidationError);
});

test("buildLog validates and stamps due dates from creation date", () => {
  assert.throws(() => buildLog({ siteName: "", foreman: "x", updateText: "y" }), ValidationError);
  assert.throws(() => buildLog({ siteName: "s", foreman: "x", updateText: "y".repeat(10001) }), ValidationError);
  const l = log({ updateText: "Steel delivery delayed." });
  assert.equal(l.actionItems[0].dueDate, "2026-03-11");
  assert.equal(l.actionItems[0].id, "L1-a1");
});

test("actions due today count toward the 48h window", () => {
  assert.equal(isDueWithin({ status: "open", dueDate: "2026-03-10" }, 48, NOW), true);
  assert.equal(isDueWithin({ status: "open", dueDate: "2026-03-12" }, 48, NOW), true);
  assert.equal(isDueWithin({ status: "open", dueDate: "2026-03-13" }, 48, NOW), false);
  assert.equal(isDueWithin({ status: "open", dueDate: "2026-03-09" }, 48, NOW), false);
  assert.equal(isDueWithin({ status: "closed", dueDate: "2026-03-10" }, 48, NOW), false);
});

test("closure guardrails", () => {
  const base = log({ updateText: "Steel delivery delayed." });
  base.actionItems[0].dueDate = "2026-03-05"; // 5 days overdue -> critical
  const logs = [base];
  const id = base.actionItems[0].id;

  assert.throws(() => applyActionUpdate(logs, id, { status: "closed" }, NOW), /acknowledged/);
  const { logs: acked, updatedCount } = acknowledgeCritical(logs, "site a", NOW);
  assert.equal(updatedCount, 1);
  assert.throws(() => applyActionUpdate(acked, id, { status: "closed" }, NOW), /Evidence is required/);
  const { action } = applyActionUpdate(acked, id, { status: "closed", closureEvidence: "Supplier delivery note #44 signed" }, NOW);
  assert.equal(action.status, "closed");
  assert.equal(action.closedAt, NOW.toISOString());
  assert.equal(action.reminderLevel, "normal");
  assert.throws(() => applyActionUpdate(logs, id, { dueDate: "2026-02-30" }, NOW), /real date/);
  assert.throws(() => applyActionUpdate(logs, "nope", { status: "open" }, NOW), /not found/);
  // input is not mutated
  assert.equal(logs[0].actionItems[0].status, "open");
});

test("pulse scores and grades", () => {
  const clean = buildCompliancePulse([log()], "Site A", NOW);
  assert.ok(clean.score <= 100 && clean.score >= 0);
  const risky = log({ updateText: "Unsafe scaffold. Injury reported.", id: "L2" });
  risky.actionItems[0].dueDate = "2026-03-01";
  const pulse = buildCompliancePulse([risky], "site a", NOW);
  assert.equal(pulse.metrics.criticalPending, 1);
  assert.equal(pulse.metrics.evidenceGapHighPriority, 1);
  assert.ok(pulse.score < clean.score);
  assert.ok(pulse.attentionZones.some((z) => z.zone === "working-at-height"));
});

test("recurring risks count once per log", () => {
  const a = { structured: { riskWatchlist: ["Scaffold gap", "scaffold gap!"] } };
  const b = { structured: { riskWatchlist: ["Scaffold gap"] } };
  assert.deepEqual(buildRecurringRisks([a, b]), [{ risk: "scaffold gap", count: 2 }]);
  assert.deepEqual(buildRecurringRisks([a]), []);
});

test("normalizeLog upgrades legacy records", () => {
  const legacy = { id: "old", createdAt: "2026-03-01T10:00:00Z", siteName: "S", foreman: "F", structured: { potentialRisks: ["x"] } };
  const n = normalizeLog(legacy, NOW);
  assert.deepEqual(n.tags, ["general"]);
  assert.deepEqual(n.structured.riskWatchlist, ["x"]);
  assert.deepEqual(n.actionItems, []);
});

test("misc validators", () => {
  assert.equal(isValidIsoDate("2026-02-28"), true);
  assert.equal(isValidIsoDate("2026-02-30"), false);
  assert.deepEqual(detectSensitiveData("call 07700 900123 or a@b.co"), ["email", "phone"]);
});

test("routine logs advise but do not create tracked actions", () => {
  const l = buildLog({ siteName: "S", foreman: "F", updateText: "Brickwork to level 2 completed. No incidents.", id: "R1", now: NOW });
  assert.equal(l.actionItems.length, 0);
  assert.equal(l.structured.recommendedActions.length, 1);
  assert.equal(l.structured.reportPriority, "Low");
});

test("site analytics use the stored site name", () => {
  const l = log({ siteName: "Riverside Block B", updateText: "Unsafe ladder." });
  assert.equal(buildCompliancePulse([l], "riverside block b", NOW).siteName, "Riverside Block B");
});

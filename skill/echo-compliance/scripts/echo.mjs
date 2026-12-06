#!/usr/bin/env node
/**
 * Echo Compliance CLI — local-first construction site compliance ledger.
 *
 * Zero dependencies (Node 18+). Reads and writes ONE local JSON file and
 * nothing else: no network calls, no telemetry, no environment secrets.
 * The ledger file uses the same format as the Echo Compliance web app's
 * "Export Backup", so it can be imported there and vice versa.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import * as core from "./lib/core.mjs";

const LEDGER_VERSION = 1;
const MAX_AUDIT = 2000;
const DEFAULT_STORE = path.join(".echo-compliance", "ledger.json");

const HELP = `Echo Compliance — local construction compliance ledger

Usage: node echo.mjs <command> [options]

Capture
  log        --site S --foreman F (--text T | --text-file PATH | --text -)
             [--photo PATH ...] [--structured JSON | --structured @file.json]
Review
  sites                                   list sites with log counts
  logs       [--site S] [--search Q] [--limit N]
  show       <logId> [--format report|brief|email]
  actions    [--site S] [--status open|in_progress|closed] [--overdue]
  pulse      --site S                     compliance score, grade, 48h forecast
  digest     --site S                     daily digest
  handover   --site S                     shift handover
  toolbox    --site S                     toolbox talk draft
  insights                                recurring risks/tags across all sites
  report     --site S [--out FILE.md]     full markdown compliance pack
Update
  update-action <actionId> [--status S] [--owner O] [--due YYYY-MM-DD]
             [--ack | --unack] [--evidence "what proves close-out"]
  ack-critical [--site S]
Data
  export     --out FILE.json              web-app compatible backup
  import     FILE.json [--replace]        merge (default) or replace ledger
  audit      [--limit N]

Global options
  --store PATH   ledger file (default ./${DEFAULT_STORE}, or $ECHO_COMPLIANCE_STORE)
  --json         machine-readable JSON output
  --help
`;

// ---------------------------------------------------------------------------

class CliError extends Error {}

function fail(message) {
  throw new CliError(message);
}

function resolveStore(opt) {
  return path.resolve(opt || process.env.ECHO_COMPLIANCE_STORE || DEFAULT_STORE);
}

function emptyLedger() {
  return { version: LEDGER_VERSION, engine: core.ENGINE_VERSION, logs: [], audit: [] };
}

function readLedger(storePath) {
  if (!fs.existsSync(storePath)) return emptyLedger();
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(storePath, "utf8"));
  } catch (error) {
    fail(`Ledger at ${storePath} is not valid JSON (${error.message}). Restore it from a backup before continuing.`);
  }
  if (!parsed || !Array.isArray(parsed.logs)) fail(`Ledger at ${storePath} has no "logs" array.`);
  return { ...emptyLedger(), ...parsed, audit: Array.isArray(parsed.audit) ? parsed.audit : [] };
}

function writeLedger(storePath, ledger) {
  fs.mkdirSync(path.dirname(storePath), { recursive: true });
  const body = JSON.stringify({ ...ledger, version: LEDGER_VERSION, engine: core.ENGINE_VERSION, exportedAt: new Date().toISOString() }, null, 2);
  const temp = `${storePath}.${process.pid}.tmp`;
  fs.writeFileSync(temp, body, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(temp, storePath);
}

function audit(ledger, type, message, siteName = "", now = new Date()) {
  ledger.audit = [{ id: randomUUID(), createdAt: new Date(now).toISOString(), type, message, siteName }, ...ledger.audit].slice(0, MAX_AUDIT);
}

function normalized(ledger, now) {
  return ledger.logs.map((log) => core.normalizeLog(log, now));
}

function requireSite(logs, site) {
  if (!site) fail("--site is required for this command.");
  if (!core.hasSite(logs, site)) {
    const known = core.listSites(logs).map((s) => s.siteName);
    fail(`No logs for site "${site}".${known.length ? ` Known sites: ${known.join(", ")}` : " The ledger is empty."}`);
  }
}

function readText(value) {
  if (value === "-") return fs.readFileSync(0, "utf8");
  return value;
}

function readJsonArg(value) {
  const raw = value.startsWith("@") ? fs.readFileSync(value.slice(1), "utf8") : value;
  try {
    return JSON.parse(raw);
  } catch (error) {
    fail(`--structured is not valid JSON: ${error.message}`);
  }
}

const MIME = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".heic": "image/heic", ".pdf": "application/pdf" };

function describePhoto(p) {
  const abs = path.resolve(p);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) fail(`Photo not found: ${p}`);
  return { filename: path.basename(abs), path: abs, mimetype: MIME[path.extname(abs).toLowerCase()] ?? "application/octet-stream", size: fs.statSync(abs).size };
}

// ---------------------------------------------------------------------------
// Text rendering

const line = (items, empty = "none") => (items?.length ? items.map((i) => `- ${i}`).join("\n") : `- ${empty}`);

function renderActions(actions) {
  if (!actions.length) return "No matching actions.";
  return actions
    .map((a) => {
      const flag = a.status === "closed" ? "✓" : a.reminderLevel === "critical" ? "‼" : a.overdue ? "!" : "·";
      const extra = a.overdue ? ` — OVERDUE ${a.overdueDays}d${a.reminderLevel === "critical" ? (a.escalationAcknowledged ? " (acknowledged)" : " (UNACKNOWLEDGED)") : ""}` : "";
      return `${flag} [${a.id}] ${a.description}\n    ${a.siteName} | owner ${a.owner} | due ${a.dueDate} | ${a.status}${extra}`;
    })
    .join("\n");
}

function renderPulse(p) {
  return [
    p.briefingText,
    "",
    "Attention zones:",
    line(p.attentionZones.map((z) => `${z.zone} (${z.count})`))
  ].join("\n");
}

function renderLogLine(log) {
  return `[${log.id}] ${log.createdAt.slice(0, 16).replace("T", " ")} | ${log.siteName} | ${log.structured.reportPriority} | ${log.summary}`;
}

function buildReport(logs, site, now) {
  const pulse = core.buildCompliancePulse(logs, site, now);
  const digest = core.buildDailyDigest(logs, site, now);
  const handover = core.buildHandover(logs, site, now);
  const toolbox = core.buildToolboxTalk(logs, site);
  const open = core.sortActions(core.collectActions(logs, site, now).filter((a) => a.status !== "closed"));
  const recent = logs
    .filter((l) => l.siteName.toLowerCase() === site.toLowerCase())
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 10);
  const cell = (v) => String(v).replace(/\|/g, "\\|").replace(/\n/g, " ");
  return [
    `# Compliance Pack — ${pulse.siteName}`,
    `Generated ${core.toIsoDate(now)} by Echo Compliance (engine ${core.ENGINE_VERSION}).`,
    "",
    `## Compliance pulse: ${pulse.score}/100 (grade ${pulse.grade})`,
    "",
    "| Metric | Value |",
    "|---|---|",
    ...Object.entries(pulse.metrics).map(([k, v]) => `| ${k} | ${v} |`),
    `| riskMomentum | ${pulse.riskMomentum.trend} (${pulse.riskMomentum.recentMentions} vs ${pulse.riskMomentum.previousMentions}) |`,
    "",
    "**Recommended focus**",
    "",
    line(pulse.recommendedFocus),
    "",
    "**Attention zones**",
    "",
    line(pulse.attentionZones.map((z) => `${z.zone} (${z.count})`)),
    "",
    `## Open actions (${open.length})`,
    "",
    open.length ? "| ID | Action | Owner | Due | Status | Escalation |\n|---|---|---|---|---|---|" : "_None._",
    ...open.map(
      (a) =>
        `| ${a.id} | ${cell(a.description)} | ${cell(a.owner)} | ${a.dueDate} | ${a.status} | ${a.reminderLevel}${a.reminderLevel === "critical" ? (a.escalationAcknowledged ? " (ack)" : " (unack)") : ""} |`
    ),
    "",
    "## Daily digest",
    "",
    "```",
    digest.digestText,
    "```",
    "",
    "## Shift handover",
    "",
    handover.handoverText,
    "",
    "## Toolbox talk",
    "",
    `Topics: ${toolbox.topics.join(", ")}`,
    "",
    toolbox.talkTrack,
    "",
    line(toolbox.checklist),
    "",
    `## Recent logs (${recent.length})`,
    "",
    ...recent.flatMap((l) => [
      `### ${l.createdAt.slice(0, 16).replace("T", " ")} — ${l.structured.reportPriority} priority — ${l.foreman}`,
      "",
      l.summary,
      "",
      `Risks:\n${line(l.structured.riskWatchlist)}`,
      `Photos: ${l.structured.photoCount} | Structured by: ${l.structured.structuredBy ?? "rules"}`,
      ""
    ]),
    "---",
    "_Decision-support only. Scores and priorities are derived from what was logged; they do not replace a competent person's assessment or statutory reporting duties._"
  ].join("\n");
}

// ---------------------------------------------------------------------------

export function run(argv, { stdout = process.stdout, now: nowOverride } = {}) {
  const { values: o, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    strict: true,
    options: {
      store: { type: "string" },
      json: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
      site: { type: "string" },
      foreman: { type: "string" },
      text: { type: "string" },
      "text-file": { type: "string" },
      photo: { type: "string", multiple: true },
      structured: { type: "string" },
      search: { type: "string" },
      limit: { type: "string" },
      format: { type: "string" },
      status: { type: "string" },
      overdue: { type: "boolean", default: false },
      owner: { type: "string" },
      due: { type: "string" },
      ack: { type: "boolean", default: false },
      unack: { type: "boolean", default: false },
      evidence: { type: "string" },
      out: { type: "string" },
      replace: { type: "boolean", default: false },
      now: { type: "string" }
    }
  });

  const [command, ...rest] = positionals;
  const out = (text, data) => stdout.write(`${o.json ? JSON.stringify(data ?? text, null, 2) : text}\n`);
  if (o.help || !command || command === "help") return out(HELP, { help: HELP });

  const now = nowOverride ?? (o.now ? new Date(o.now) : new Date());
  if (Number.isNaN(now.getTime())) fail("--now must be an ISO date-time.");
  const storePath = resolveStore(o.store);
  const ledger = readLedger(storePath);
  const logs = normalized(ledger, now);
  const limit = o.limit ? Math.max(1, Math.min(500, Number.parseInt(o.limit, 10) || 20)) : 20;

  switch (command) {
    case "log": {
      let text = o.text !== undefined ? readText(o.text) : undefined;
      if (o["text-file"]) text = fs.readFileSync(o["text-file"], "utf8");
      if (!text) fail("Provide the site update with --text, --text-file or --text - (stdin).");
      const attachments = (o.photo ?? []).map(describePhoto);
      const override = o.structured ? readJsonArg(o.structured) : undefined;
      const log = core.buildLog({ siteName: o.site, foreman: o.foreman, updateText: text, attachments, override, id: randomUUID(), now });
      ledger.logs.push(log);
      audit(ledger, "log_created", `Created daily log ${log.id}`, log.siteName, now);
      writeLedger(storePath, ledger);
      const sensitive = core.detectSensitiveData(text);
      const warning = sensitive.length ? `\n⚠ Possible personal data in this update (${sensitive.join(", ")}). Confirm it should be stored.` : "";
      return out(
        [`Logged ${log.id} for ${log.siteName} — priority ${log.structured.reportPriority}, tags: ${log.tags.join(", ")}`, "", "Actions created:", renderActions(core.collectActions([log], "", now)), warning].join("\n"),
        { log, sensitiveData: sensitive, store: storePath }
      );
    }
    case "sites": {
      const sites = core.listSites(logs);
      return out(sites.length ? sites.map((s) => `${s.siteName} — ${s.logs} log(s), last ${s.lastLogAt.slice(0, 10)}`).join("\n") : "No sites yet.", { sites });
    }
    case "logs": {
      let list = o.site ? logs.filter((l) => l.siteName.toLowerCase() === o.site.toLowerCase()) : logs;
      if (o.search) {
        const q = o.search.toLowerCase();
        list = list.filter((l) => [l.siteName, l.foreman, l.summary, l.updateText, ...l.tags].join(" ").toLowerCase().includes(q));
      }
      list = list.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
      return out(list.length ? list.map(renderLogLine).join("\n") : "No matching logs.", { logs: list });
    }
    case "show": {
      const log = logs.find((l) => l.id === rest[0]);
      if (!log) fail(`Log not found: ${rest[0] ?? "(missing id)"}`);
      const format = o.format ?? "report";
      if (format === "brief") return out(core.formatDailyBrief(log), { brief: core.formatDailyBrief(log) });
      if (format === "email") {
        const email = core.formatEmailSummary(log);
        return out(`Subject: ${email.subject}\n\n${email.body}`, email);
      }
      if (format !== "report") fail("--format must be report, brief or email.");
      return out(core.formatStructuredReportText(log.structured), { log });
    }
    case "actions": {
      if (o.status && !core.isValidActionStatus(o.status)) fail(`--status must be one of ${core.ACTION_STATUSES.join(", ")}.`);
      let actions = core.collectActions(logs, o.site ?? "", now);
      if (o.status) actions = actions.filter((a) => a.status === o.status);
      else actions = actions.filter((a) => a.status !== "closed");
      if (o.overdue) actions = actions.filter((a) => a.overdue);
      actions = core.sortActions(actions).slice(0, limit);
      return out(renderActions(actions), { actions });
    }
    case "update-action": {
      const id = rest[0];
      if (!id) fail("update-action needs an action id (see `actions`).");
      if (o.ack && o.unack) fail("Use either --ack or --unack, not both.");
      const updates = {};
      if (o.status) updates.status = o.status;
      if (o.owner !== undefined) updates.owner = o.owner;
      if (o.due) updates.dueDate = o.due;
      if (o.ack) updates.escalationAcknowledged = true;
      if (o.unack) updates.escalationAcknowledged = false;
      if (o.evidence) updates.closureEvidence = o.evidence;
      if (!Object.keys(updates).length) fail("Nothing to update. Pass --status, --owner, --due, --ack/--unack or --evidence.");
      const { logs: next, action } = core.applyActionUpdate(logs, id, updates, now);
      ledger.logs = next;
      const siteName = next.find((l) => l.actionItems.some((a) => a.id === id))?.siteName ?? "";
      audit(ledger, "action_updated", `Updated ${id}: ${JSON.stringify(updates)}`, siteName, now);
      writeLedger(storePath, ledger);
      return out(`Updated ${action.id}: ${action.status}, owner ${action.owner}, due ${action.dueDate}`, { action });
    }
    case "ack-critical": {
      const { logs: next, updatedCount } = core.acknowledgeCritical(logs, o.site ?? "", now);
      if (updatedCount) {
        ledger.logs = next;
        audit(ledger, "critical_acknowledged", `Acknowledged ${updatedCount} critical action(s)`, o.site ?? "all sites", now);
        writeLedger(storePath, ledger);
      }
      return out(`Acknowledged ${updatedCount} critical action(s).`, { updatedCount });
    }
    case "pulse": {
      requireSite(logs, o.site);
      const pulse = core.buildCompliancePulse(logs, o.site, now);
      return out(renderPulse(pulse), pulse);
    }
    case "digest": {
      requireSite(logs, o.site);
      const digest = core.buildDailyDigest(logs, o.site, now);
      return out(digest.digestText, digest);
    }
    case "handover": {
      requireSite(logs, o.site);
      const h = core.buildHandover(logs, o.site, now);
      return out([h.handoverText, "", "Open actions:", renderActions(h.openActions)].join("\n"), h);
    }
    case "toolbox": {
      requireSite(logs, o.site);
      const t = core.buildToolboxTalk(logs, o.site);
      return out([t.title, "", t.talkTrack, "", "Checklist:", line(t.checklist)].join("\n"), t);
    }
    case "insights": {
      const i = core.buildInsights(logs);
      return out(
        [
          "Recurring risks:",
          line(i.recurringRisks.map((r) => `${r.risk} (${r.count})`)),
          "Recurring tags:",
          line(i.recurringTags.map((t) => `${t.tag} (${t.count})`)),
          `High-priority logs without photos: ${i.highPriorityWithoutPhotos}`
        ].join("\n"),
        i
      );
    }
    case "report": {
      requireSite(logs, o.site);
      const md = buildReport(logs, o.site, now);
      if (o.out) {
        fs.mkdirSync(path.dirname(path.resolve(o.out)), { recursive: true });
        fs.writeFileSync(o.out, md, "utf8");
        return out(`Wrote ${path.resolve(o.out)}`, { file: path.resolve(o.out) });
      }
      return out(md, { markdown: md });
    }
    case "export": {
      if (!o.out) fail("export needs --out FILE.json");
      const backup = { version: LEDGER_VERSION, exportedAt: new Date(now).toISOString(), logs: ledger.logs };
      fs.writeFileSync(o.out, JSON.stringify(backup, null, 2), { encoding: "utf8", mode: 0o600 });
      return out(`Exported ${ledger.logs.length} log(s) to ${path.resolve(o.out)} (import it in the web app via Data Ownership → Import Backup).`, { file: path.resolve(o.out), count: ledger.logs.length });
    }
    case "import": {
      const file = rest[0];
      if (!file) fail("import needs a backup file path.");
      let parsed;
      try {
        parsed = JSON.parse(fs.readFileSync(file, "utf8"));
      } catch (error) {
        fail(`Cannot read backup: ${error.message}`);
      }
      if (parsed?.encrypted) fail("This is an encrypted web-app backup. Export a plain backup from the app, or decrypt it there first.");
      if (!Array.isArray(parsed?.logs)) fail("Backup has no logs array.");
      const incoming = parsed.logs.filter((l) => l && typeof l.id === "string" && typeof l.siteName === "string" && l.siteName.trim());
      let added = incoming.length;
      if (o.replace) ledger.logs = incoming;
      else {
        const ids = new Set(ledger.logs.map((l) => l.id));
        const fresh = incoming.filter((l) => !ids.has(l.id));
        added = fresh.length;
        ledger.logs.push(...fresh);
      }
      audit(ledger, "backup_imported", `${o.replace ? "Replaced with" : "Merged"} ${added} log(s) from ${path.basename(file)}`, "n/a", now);
      writeLedger(storePath, ledger);
      return out(`${o.replace ? "Replaced ledger with" : "Imported"} ${added} log(s); skipped ${parsed.logs.length - incoming.length} invalid${o.replace ? "" : " and " + (incoming.length - added) + " duplicate"} record(s).`, { added });
    }
    case "audit": {
      const events = ledger.audit.slice(0, limit);
      return out(events.length ? events.map((e) => `${e.createdAt.slice(0, 19)} ${e.type} — ${e.message}`).join("\n") : "No audit events.", { events });
    }
    default:
      fail(`Unknown command "${command}". Run with --help.`);
  }
  return undefined;
}

const invokedDirectly =
  process.argv[1] && fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  try {
    run(process.argv.slice(2));
  } catch (error) {
    const known = error instanceof CliError || error instanceof core.ValidationError || error?.code?.startsWith?.("ERR_PARSE_ARGS");
    process.stderr.write(`error: ${error.message}\n`);
    if (!known) process.stderr.write(`${error.stack}\n`);
    process.exitCode = known ? 2 : 1;
  }
}

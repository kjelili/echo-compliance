// GENERATED from packages/core/src/index.js by skill/build.mjs — do not edit here.
/**
 * Echo Compliance core engine.
 *
 * Pure, dependency-free ES module shared by the web app, the optional backend
 * and the agent skill. No I/O, no network, no globals: every time-dependent
 * function takes an optional `now` so results are deterministic and testable.
 */

export const ENGINE_VERSION = "2.0.0";

export const LIMITS = Object.freeze({
  siteName: 120,
  foreman: 120,
  updateText: 10000,
  actionDescription: 500,
  owner: 120,
  maxAttachments: 20,
  maxActionsPerLog: 8,
  maxListItems: 12
});

export const ACTION_STATUSES = Object.freeze(["open", "in_progress", "closed"]);
export const PRIORITIES = Object.freeze(["Low", "Medium", "High"]);

const DAY_MS = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// Rule tables. Word boundaries matter: without them "drainage" matched the
// weather rule, "isolated"/"template" matched "late", "threshold" matched "hold".
// ---------------------------------------------------------------------------

const TAG_RULES = [
  { tag: "progress", test: /\b(complete[ds]?|completion|done|finish(ed|ing)?|progress(ed|ing)?|handed over)\b/i },
  { tag: "delay", test: /\b(delay(ed|s)?|late|behind schedule|blocked|on hold|held up|stoppage|standby)\b/i },
  {
    tag: "safety",
    test: /\b(safety|incident|near[- ]miss|injur(y|ies|ed)|hazard(s|ous)?|risks?|unsafe|accident|first aid|ppe)\b/i
  },
  { tag: "labor", test: /\b(crew|labou?r|workers?|operatives?|shift|gang|subcontractors?)\b/i },
  {
    tag: "materials",
    test: /\b(materials?|supply|supplies|deliver(y|ies|ed)|concrete|steel|timber|rebar|aggregate|blocks?)\b/i
  },
  { tag: "weather", test: /\b(rain(ing|fall|ed)?|storm|weather|wind(s|y)?|gust(s|y)?|temperature|frost|snow|ice|heat ?wave)\b/i }
];

const HIGH_PRIORITY = /\b(incident|near[- ]miss|injur(y|ies|ed)|urgent|critical|hazard(s|ous)?|unsafe|accident|collapse|fall from height|dangerous occurrence|riddor)\b/i;
const HIGH_RISK_WORD = /\b(risks?)\b/i;
const MEDIUM_PRIORITY = /\b(delay(ed|s)?|late|blocked|on hold|held up|rework|stoppage)\b/i;

const RISK_SENTENCE = /\b(risks?|hazard(s|ous)?|incident|near[- ]miss|injur(y|ies|ed)|delay(ed|s)?|unsafe|accident|collapse)\b/i;

// "No risk", "without incident", "zero injuries", "nil hazards" etc. describe
// the absence of a problem and must not raise priority or populate risks.
const NEGATED = /\b(no|nil|zero|without|free of|not any|none)\b[^.?!;,]{0,25}\b(risks?|hazards?|incidents?|injur(y|ies)|delays?|accidents?|near[- ]misses|issues)\b/gi;

function stripNegated(text) {
  return text.replace(NEGATED, " ");
}

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

export function toIsoDate(date) {
  return new Date(date).toISOString().slice(0, 10);
}

export function addDays(isoDate, days) {
  const base = new Date(`${isoDate}T00:00:00.000Z`);
  return toIsoDate(base.getTime() + days * DAY_MS);
}

export function isValidIsoDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && toIsoDate(parsed) === value;
}

export function isValidActionStatus(status) {
  return ACTION_STATUSES.includes(status);
}

function clean(value, max) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim()
    .slice(0, max);
}

function cleanList(items, maxItems = LIMITS.maxListItems, maxLen = 400) {
  if (!Array.isArray(items)) {
    return [];
  }
  return items
    .map((item) => clean(item, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

function sameSite(a, b) {
  return String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();
}

function splitSentences(text) {
  return text
    .split(/(?<=[.?!])\s+|\n+/)
    .map((line) => line.replace(/[.?!]+$/, "").trim())
    .filter(Boolean);
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "ValidationError";
  }
}

export function validateLogInput({ siteName, foreman, updateText } = {}) {
  const errors = [];
  if (!clean(siteName, LIMITS.siteName)) errors.push("siteName is required.");
  if (!clean(foreman, LIMITS.foreman)) errors.push("foreman is required.");
  if (!clean(updateText, LIMITS.updateText)) errors.push("updateText is required.");
  if (String(siteName ?? "").length > LIMITS.siteName) errors.push(`siteName must be ≤ ${LIMITS.siteName} characters.`);
  if (String(foreman ?? "").length > LIMITS.foreman) errors.push(`foreman must be ≤ ${LIMITS.foreman} characters.`);
  if (String(updateText ?? "").length > LIMITS.updateText) {
    errors.push(`updateText must be ≤ ${LIMITS.updateText} characters.`);
  }
  return errors;
}

// ---------------------------------------------------------------------------
// Structuring a daily update
// ---------------------------------------------------------------------------

function extractRisks(text) {
  return splitSentences(text)
    .filter((sentence) => RISK_SENTENCE.test(stripNegated(sentence)))
    .slice(0, 5);
}

function inferPriority(text, tags) {
  const live = stripNegated(text);
  if (HIGH_PRIORITY.test(live) || HIGH_RISK_WORD.test(live)) return "High";
  if (MEDIUM_PRIORITY.test(live)) return "Medium";
  if (tags.includes("weather") || tags.includes("materials")) return "Medium";
  return "Low";
}

function buildActions(risks, tags, text) {
  const actions = [];
  if (risks.length) actions.push("Confirm mitigation owners and close out each flagged risk before next shift.");
  if (tags.includes("delay")) actions.push("Review blocker causes and publish a recovery plan with revised timeline.");
  if (tags.includes("materials")) actions.push("Validate material availability and escalation path for low-stock items.");
  if (tags.includes("safety") && /\bscaffold/i.test(text)) {
    actions.push("Reinspect scaffold zones and document controls before work resumes.");
  }
  if (tags.includes("weather") && risks.length) {
    actions.push("Check weather-sensitive activities against the forecast and secure loose materials.");
  }
  return actions.slice(0, 4);
}

/**
 * Rule-based structuring. Deterministic and offline. When an agent (or other
 * model) has already produced a better structure, pass it as `override` and it
 * is validated and merged on top of the rule-based baseline.
 */
export function structureDailyLog({ siteName, foreman, updateText, attachments = [], override } = {}) {
  const site = clean(siteName, LIMITS.siteName);
  const lead = clean(foreman, LIMITS.foreman);
  const text = clean(updateText, LIMITS.updateText);
  const photoCount = Array.isArray(attachments) ? Math.min(attachments.length, LIMITS.maxAttachments) : 0;

  const live = stripNegated(text);
  const tags = TAG_RULES.filter((rule) => rule.test.test(live)).map((rule) => rule.tag);
  const risks = extractRisks(text);
  const sentences = splitSentences(text);
  const summary = sentences.slice(0, 2).join(". ").trim();
  const priority = inferPriority(text, tags);
  const actions = buildActions(risks, tags, text);
  // Nothing flagged -> advise, but don't create a tracked action. Filler actions
  // on routine logs used to go overdue and drag the compliance score down.
  const recommendations = actions.length
    ? actions
    : ["Continue as planned and capture a verification photo set at end of shift."];

  const baseline = {
    summary: summary || "Site update captured successfully.",
    tags: tags.length ? tags : ["general"],
    actionTemplates: actions.map((description, index) => ({
      description,
      owner: lead,
      dueInDays: index === 0 ? 1 : 2,
      status: "open"
    })),
    structured: {
      siteName: site,
      foreman: lead,
      reportHeadline: `Daily Compliance Brief - ${site}`,
      reportPriority: priority,
      executiveSummary: summary || "Work update recorded; no detailed narrative was provided.",
      progressPoints: sentences.slice(0, 3),
      riskWatchlist: risks.length ? risks : [],
      recommendedActions: recommendations,
      handoverNotes: [`Next check-in owner: ${lead}`, `Evidence captured: ${photoCount} photo(s).`],
      keyActivities: sentences.slice(0, 5),
      potentialRisks: risks,
      photoCount,
      complianceNotes: risks.length
        ? "Risk terms detected. Please review and confirm mitigations."
        : "No explicit risks detected in this update.",
      structuredBy: "rules"
    }
  };

  return override ? mergeOverride(baseline, override, lead) : baseline;
}

function mergeOverride(baseline, override, lead) {
  if (typeof override !== "object" || override === null) {
    throw new ValidationError("override must be an object.");
  }
  const s = { ...baseline.structured };
  if (override.priority !== undefined) {
    if (!PRIORITIES.includes(override.priority)) {
      throw new ValidationError(`priority must be one of ${PRIORITIES.join(", ")}.`);
    }
    s.reportPriority = override.priority;
  }
  if (override.summary !== undefined) {
    s.executiveSummary = clean(override.summary, 1000) || s.executiveSummary;
  }
  if (override.progress !== undefined) {
    s.progressPoints = cleanList(override.progress);
    s.keyActivities = s.progressPoints;
  }
  if (override.risks !== undefined) {
    s.riskWatchlist = cleanList(override.risks);
    s.potentialRisks = s.riskWatchlist;
    s.complianceNotes = s.riskWatchlist.length
      ? "Risks identified. Please review and confirm mitigations."
      : "No risks identified in this update.";
  }
  if (override.complianceNotes !== undefined) {
    s.complianceNotes = clean(override.complianceNotes, 1000) || s.complianceNotes;
  }

  let tags = baseline.tags;
  if (override.tags !== undefined) {
    tags = cleanList(override.tags, 10, 40).map((tag) => tag.toLowerCase());
    if (!tags.length) tags = ["general"];
  }

  let actionTemplates = baseline.actionTemplates;
  if (override.actions !== undefined) {
    if (!Array.isArray(override.actions)) throw new ValidationError("actions must be an array.");
    actionTemplates = override.actions.slice(0, LIMITS.maxActionsPerLog).map((action) => {
      const item = typeof action === "string" ? { description: action } : action ?? {};
      const description = clean(item.description, LIMITS.actionDescription);
      if (!description) throw new ValidationError("Each action needs a description.");
      const dueInDays = Number.isInteger(item.dueInDays) && item.dueInDays >= 0 && item.dueInDays <= 365 ? item.dueInDays : 1;
      return { description, owner: clean(item.owner, LIMITS.owner) || lead, dueInDays, status: "open" };
    });
    s.recommendedActions = actionTemplates.map((a) => a.description);
  }

  s.structuredBy = "agent";
  return {
    summary: clean(override.summary, 1000) || baseline.summary,
    tags,
    actionTemplates,
    structured: s
  };
}

// ---------------------------------------------------------------------------
// Logs and actions
// ---------------------------------------------------------------------------

export function createActionItemsForLog(log, templates = []) {
  const createdDate = toIsoDate(log.createdAt);
  return templates.map((template, index) => ({
    id: `${log.id}-a${index + 1}`,
    description: template.description,
    owner: template.owner || log.foreman,
    dueDate: template.dueDate && isValidIsoDate(template.dueDate)
      ? template.dueDate
      : addDays(createdDate, template.dueInDays ?? 1),
    status: template.status || "open",
    reminderLevel: "normal",
    escalationAcknowledged: false,
    acknowledgedAt: null
  }));
}

/** Build a complete, normalised log record. `id` and `now` are injectable. */
export function buildLog({ siteName, foreman, updateText, attachments = [], override, id, now = new Date() }) {
  const errors = validateLogInput({ siteName, foreman, updateText });
  if (errors.length) throw new ValidationError(errors.join(" "));
  const result = structureDailyLog({ siteName, foreman, updateText, attachments, override });
  const createdAt = new Date(now).toISOString();
  const logId = id ?? globalThis.crypto.randomUUID();
  const site = clean(siteName, LIMITS.siteName);
  const lead = clean(foreman, LIMITS.foreman);
  return {
    id: logId,
    createdAt,
    siteName: site,
    foreman: lead,
    updateText: clean(updateText, LIMITS.updateText),
    attachments: Array.isArray(attachments) ? attachments.slice(0, LIMITS.maxAttachments) : [],
    summary: result.summary,
    tags: result.tags,
    structured: result.structured,
    actionItems: createActionItemsForLog({ id: logId, createdAt, foreman: lead }, result.actionTemplates)
  };
}

export function isOverdue(action, now = new Date()) {
  if (!action || action.status === "closed" || !action.dueDate) return false;
  return action.dueDate < toIsoDate(now);
}

export function calculateOverdueDays(action, now = new Date()) {
  if (!isOverdue(action, now)) return 0;
  const diff = new Date(`${toIsoDate(now)}T00:00:00Z`) - new Date(`${action.dueDate}T00:00:00Z`);
  return Math.max(1, Math.round(diff / DAY_MS));
}

export function getReminderLevel(action, now = new Date()) {
  if (!action || action.status === "closed") return "normal";
  const days = calculateOverdueDays(action, now);
  if (days >= 3) return "critical";
  if (days >= 1) return "high";
  return "normal";
}

/**
 * True when an open action falls due today or within the next `hours`.
 * (The previous implementation compared against UTC midnight of the due date,
 * so anything due *today* was neither overdue nor "due soon" — it vanished.)
 */
export function isDueWithin(action, hours = 48, now = new Date()) {
  if (!action || action.status === "closed" || !action.dueDate) return false;
  const today = toIsoDate(now);
  const horizon = toIsoDate(new Date(now).getTime() + hours * 60 * 60 * 1000);
  return action.dueDate >= today && action.dueDate <= horizon;
}

function normalizeStructured(log) {
  const s = log.structured ?? {};
  const riskWatchlist = s.riskWatchlist ?? s.potentialRisks ?? [];
  const progressPoints = s.progressPoints ?? s.keyActivities ?? [];
  return {
    ...s,
    siteName: log.siteName,
    foreman: log.foreman,
    reportHeadline: s.reportHeadline ?? `Daily Compliance Brief - ${log.siteName}`,
    reportPriority: PRIORITIES.includes(s.reportPriority) ? s.reportPriority : "Low",
    executiveSummary: s.executiveSummary ?? log.summary,
    progressPoints,
    riskWatchlist,
    recommendedActions: s.recommendedActions ?? [],
    handoverNotes: s.handoverNotes ?? [],
    keyActivities: s.keyActivities ?? progressPoints,
    potentialRisks: s.potentialRisks ?? riskWatchlist,
    photoCount: s.photoCount ?? log.attachments?.length ?? 0,
    complianceNotes: s.complianceNotes ?? "No compliance note."
  };
}

/** Upgrade any stored record (including older schema versions) to the current shape. */
export function normalizeLog(log, now = new Date()) {
  const normalized = {
    ...log,
    attachments: Array.isArray(log.attachments) ? log.attachments : [],
    tags: Array.isArray(log.tags) && log.tags.length ? log.tags : ["general"]
  };
  normalized.structured = normalizeStructured(normalized);
  const items = Array.isArray(log.actionItems) ? log.actionItems : [];
  normalized.actionItems = items.map((item, index) => {
    const action = {
      id: item.id ?? `${log.id}-a${index + 1}`,
      description: item.description ?? "Unspecified action",
      owner: item.owner ?? log.foreman,
      dueDate: item.dueDate ?? addDays(toIsoDate(log.createdAt ?? now), 1),
      status: isValidActionStatus(item.status) ? item.status : "open",
      escalationAcknowledged: Boolean(item.escalationAcknowledged),
      acknowledgedAt: item.acknowledgedAt ?? null
    };
    if (item.closedAt) action.closedAt = item.closedAt;
    if (item.closureEvidence) action.closureEvidence = item.closureEvidence;
    return { ...action, reminderLevel: getReminderLevel(action, now) };
  });
  return normalized;
}

export function collectActions(logs, siteName = "", now = new Date()) {
  return logs
    .filter((log) => !siteName || sameSite(log.siteName, siteName))
    .flatMap((log) =>
      (log.actionItems ?? []).map((action) => ({
        ...action,
        logId: log.id,
        siteName: log.siteName,
        reportPriority: log.structured?.reportPriority ?? "Low",
        overdue: isOverdue(action, now),
        overdueDays: calculateOverdueDays(action, now),
        reminderLevel: getReminderLevel(action, now),
        escalationAcknowledged: Boolean(action.escalationAcknowledged),
        acknowledgedAt: action.acknowledgedAt ?? null
      }))
    );
}

export function sortActions(actions) {
  return [...actions].sort((a, b) => {
    if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
    return String(a.dueDate).localeCompare(String(b.dueDate));
  });
}

/**
 * Apply an update to one action with closure guardrails. Returns
 * `{ logs, action }` without mutating the input; throws ValidationError.
 *
 * Guardrails on closing:
 *  - an owner is required
 *  - critical (≥3 days overdue) actions must be acknowledged first
 *  - overdue actions need photo evidence on the log, or explicit
 *    `closureEvidence` text describing what proves the close-out
 */
export function applyActionUpdate(logs, actionId, updates = {}, now = new Date()) {
  if (updates.status !== undefined && !isValidActionStatus(updates.status)) {
    throw new ValidationError(`status must be one of ${ACTION_STATUSES.join(", ")}.`);
  }
  if (updates.dueDate !== undefined && !isValidIsoDate(updates.dueDate)) {
    throw new ValidationError("dueDate must be a real date in YYYY-MM-DD format.");
  }
  if (updates.escalationAcknowledged !== undefined && typeof updates.escalationAcknowledged !== "boolean") {
    throw new ValidationError("escalationAcknowledged must be boolean.");
  }
  if (updates.owner !== undefined && String(updates.owner).length > LIMITS.owner) {
    throw new ValidationError(`owner must be ≤ ${LIMITS.owner} characters.`);
  }

  const stamp = new Date(now).toISOString();
  let updated = null;
  const nextLogs = logs.map((log) => {
    if (!(log.actionItems ?? []).some((a) => a.id === actionId)) return log;
    return {
      ...log,
      actionItems: log.actionItems.map((action) => {
        if (action.id !== actionId) return action;

        const status = updates.status ?? action.status;
        const dueDate = updates.dueDate ?? action.dueDate;
        const owner = updates.owner !== undefined ? clean(updates.owner, LIMITS.owner) : action.owner;
        const acknowledged =
          typeof updates.escalationAcknowledged === "boolean"
            ? updates.escalationAcknowledged
            : updates.dueDate
              ? false
              : Boolean(action.escalationAcknowledged);
        const evidence = clean(updates.closureEvidence, 1000);

        if (status === "closed" && action.status !== "closed") {
          const levelAtClose = getReminderLevel({ ...action, status: "open", dueDate }, now);
          if (!owner) throw new ValidationError("Owner is required before closing an action.");
          if (levelAtClose === "critical" && !acknowledged) {
            throw new ValidationError("Critical actions must be acknowledged before closure.");
          }
          if (levelAtClose !== "normal" && (log.structured?.photoCount ?? 0) === 0 && !evidence) {
            throw new ValidationError(
              "Evidence is required before closing an overdue action: attach photos to the log or record closure evidence."
            );
          }
        }

        updated = {
          ...action,
          status,
          owner,
          dueDate,
          escalationAcknowledged: acknowledged,
          acknowledgedAt:
            typeof updates.escalationAcknowledged === "boolean"
              ? updates.escalationAcknowledged
                ? stamp
                : null
              : updates.dueDate
                ? null
                : action.acknowledgedAt ?? null
        };
        if (status === "closed" && action.status !== "closed") updated.closedAt = stamp;
        if (status !== "closed") delete updated.closedAt;
        if (evidence) updated.closureEvidence = evidence;
        updated.reminderLevel = getReminderLevel(updated, now);
        return updated;
      })
    };
  });

  if (!updated) throw new ValidationError(`Action not found: ${actionId}`);
  return { logs: nextLogs, action: updated };
}

export function acknowledgeCritical(logs, siteName = "", now = new Date()) {
  const stamp = new Date(now).toISOString();
  let updatedCount = 0;
  const nextLogs = logs.map((log) => {
    if (siteName && !sameSite(log.siteName, siteName)) return log;
    return {
      ...log,
      actionItems: (log.actionItems ?? []).map((action) => {
        const level = getReminderLevel(action, now);
        if (action.status === "closed" || level !== "critical" || action.escalationAcknowledged) return action;
        updatedCount += 1;
        return { ...action, escalationAcknowledged: true, acknowledgedAt: stamp, reminderLevel: level };
      })
    };
  });
  return { logs: nextLogs, updatedCount };
}

// ---------------------------------------------------------------------------
// Analytics
// ---------------------------------------------------------------------------

function normalizeRiskKey(risk) {
  return String(risk).toLowerCase().replace(/[^a-z0-9\s]/g, "").replace(/\s+/g, " ").trim();
}

export function buildRecurringRisks(logs, minCount = 2) {
  const counts = new Map();
  logs.forEach((log) => {
    const seen = new Set();
    (log.structured?.riskWatchlist ?? []).forEach((risk) => {
      const key = normalizeRiskKey(risk);
      if (!key || seen.has(key)) return;
      seen.add(key);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    });
  });
  return [...counts.entries()]
    .filter(([, count]) => count >= minCount)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([risk, count]) => ({ risk, count }));
}

function canonicalSite(logs, siteName) {
  return logs.find((log) => sameSite(log.siteName, siteName))?.siteName ?? siteName;
}

function siteLogsFor(logs, siteName) {
  return logs
    .filter((log) => sameSite(log.siteName, siteName))
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

export function hasSite(logs, siteName) {
  return logs.some((log) => sameSite(log.siteName, siteName));
}

export function listSites(logs) {
  const sites = new Map();
  logs.forEach((log) => {
    const key = String(log.siteName).trim().toLowerCase();
    const entry = sites.get(key) ?? { siteName: log.siteName, logs: 0, lastLogAt: null };
    entry.logs += 1;
    if (!entry.lastLogAt || log.createdAt > entry.lastLogAt) entry.lastLogAt = log.createdAt;
    sites.set(key, entry);
  });
  return [...sites.values()].sort((a, b) => String(b.lastLogAt).localeCompare(String(a.lastLogAt)));
}

export function buildToolboxTalk(logs, requestedSite) {
  const siteName = canonicalSite(logs, requestedSite);
  const siteLogs = siteLogsFor(logs, siteName);
  const tagsCount = new Map();
  siteLogs.forEach((log) => (log.tags ?? []).forEach((tag) => tag !== "general" && tagsCount.set(tag, (tagsCount.get(tag) ?? 0) + 1)));
  const topTags = [...tagsCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([tag]) => tag);
  const topRisks = buildRecurringRisks(siteLogs).slice(0, 3).map((item) => item.risk);
  const topics = [...new Set([...topTags, ...topRisks])].slice(0, 5);
  const safeTopics = topics.length ? topics : ["general site awareness"];
  return {
    title: `Toolbox Talk - ${siteName}`,
    topics: safeTopics,
    talkTrack: `Today's talk focuses on ${safeTopics.join(", ")}. Confirm controls and stop-work escalation points before shift tasks begin.`,
    checklist: [
      "Confirm task-specific hazards with each crew lead.",
      "Verify PPE availability and compliance.",
      "Confirm emergency contacts and reporting flow.",
      "Close or escalate overdue actions before high-risk tasks."
    ]
  };
}

export function buildHandover(logs, requestedSite, now = new Date()) {
  const siteName = canonicalSite(logs, requestedSite);
  const siteLogs = siteLogsFor(logs, siteName);
  const openActions = sortActions(collectActions(siteLogs, "", now).filter((a) => a.status !== "closed"));
  const critical = openActions.filter((a) => a.reminderLevel === "critical").length;
  const riskWatchlist = buildRecurringRisks(siteLogs).map((item) => item.risk);
  const lastSummary = siteLogs[0]?.summary ?? "No recent summary available.";
  return {
    siteName,
    generatedAt: new Date(now).toISOString(),
    openActions: openActions.slice(0, 8),
    riskWatchlist: riskWatchlist.slice(0, 6),
    escalatedActions: critical,
    handoverText: [
      `Shift handover for ${siteName}:`,
      `Latest status: ${lastSummary}`,
      `Open actions: ${openActions.length}`,
      `Critical escalations: ${critical}`,
      `Recurring watch-outs: ${riskWatchlist.length ? riskWatchlist.join(", ") : "none"}`
    ].join(" ")
  };
}

export function buildDailyDigest(logs, requestedSite, now = new Date()) {
  const siteName = canonicalSite(logs, requestedSite);
  const siteLogs = siteLogsFor(logs, siteName);
  const today = toIsoDate(now);
  const todayLogs = siteLogs.filter((log) => String(log.createdAt ?? "").slice(0, 10) === today);
  const openActions = collectActions(siteLogs, "", now).filter((a) => a.status !== "closed");
  const escalated = openActions.filter((a) => a.reminderLevel === "critical");
  const highPriorityLogs = siteLogs.filter((log) => log.structured?.reportPriority === "High");
  const recurringRisks = buildRecurringRisks(siteLogs).map((item) => `${item.risk} (${item.count})`);
  const latestSummary = siteLogs[0]?.summary ?? "No recent summary available.";
  return {
    siteName,
    generatedAt: new Date(now).toISOString(),
    stats: {
      logsToday: todayLogs.length,
      openActions: openActions.length,
      criticalEscalations: escalated.length,
      highPriorityReports: highPriorityLogs.length
    },
    recurringRisks: recurringRisks.slice(0, 6),
    digestText: [
      `Daily Digest | ${siteName} | ${today}`,
      `Today's logs: ${todayLogs.length} | Open actions: ${openActions.length} | Critical escalations: ${escalated.length}`,
      `High-priority reports: ${highPriorityLogs.length}`,
      "",
      `Latest summary: ${latestSummary}`,
      "",
      `Recurring risks: ${recurringRisks.length ? recurringRisks.join(", ") : "none identified"}`
    ].join("\n")
  };
}

function buildRiskMomentum(siteLogs, now = new Date()) {
  const nowMs = new Date(now).getTime();
  const sevenDaysAgo = nowMs - 7 * DAY_MS;
  const fourteenDaysAgo = nowMs - 14 * DAY_MS;
  let recentMentions = 0;
  let previousMentions = 0;
  siteLogs.forEach((log) => {
    const count = log.structured?.riskWatchlist?.length ?? 0;
    const created = new Date(log.createdAt).getTime();
    if (created >= sevenDaysAgo) recentMentions += count;
    else if (created >= fourteenDaysAgo) previousMentions += count;
  });
  const trend = recentMentions > previousMentions ? "up" : recentMentions < previousMentions ? "down" : "stable";
  return { trend, recentMentions, previousMentions, delta: recentMentions - previousMentions };
}

const ZONE_RULES = [
  { zone: "working-at-height", test: /\b(scaffold\w*|ladders?|falls?|heights?|edge protection|leading edge|mewp)\b/gi },
  { zone: "plant-and-vehicle", test: /\b(plant|excavators?|vehicles?|traffic|cranes?|dumpers?|telehandlers?)\b/gi },
  { zone: "electrical-systems", test: /\b(electrical|cables?|energi[sz]ed|live|power|isolation)\b/gi },
  { zone: "lifting-operations", test: /\b(lifting|lifts?|rigging|loads?|hoists?|slings?)\b/gi },
  { zone: "housekeeping-access", test: /\b(housekeeping|debris|trip|access|walkways?|egress)\b/gi },
  { zone: "permit-control", test: /\b(permits?|ptw|authori[sz]ation|confined spaces?|hot work)\b/gi },
  { zone: "excavation-ground", test: /\b(excavations?|trench(es)?|shoring|ground collapse|buried services)\b/gi }
];

function buildAttentionZones(siteLogs, openActions) {
  const text = [
    ...siteLogs.flatMap((log) => log.structured?.riskWatchlist ?? []),
    ...openActions.map((a) => a.description)
  ].join(" ");
  const scored = ZONE_RULES.map((rule) => ({ zone: rule.zone, count: (text.match(rule.test) ?? []).length }))
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);
  if (scored.length) return scored;
  return buildRecurringRisks(siteLogs).slice(0, 3).map((item) => ({ zone: item.risk, count: item.count }));
}

export const PULSE_WEIGHTS = Object.freeze({
  criticalPending: 18,
  overdueOpen: 9,
  dueIn48Hours: 6,
  evidenceGapHighPriority: 8,
  riskTrendUp: 7
});

export function buildCompliancePulse(logs, requestedSite, now = new Date()) {
  const siteName = canonicalSite(logs, requestedSite);
  const siteLogs = siteLogsFor(logs, siteName);
  const actions = collectActions(siteLogs, "", now);
  const openActions = actions.filter((a) => a.status !== "closed");
  const criticalPending = openActions.filter((a) => a.reminderLevel === "critical").length;
  const overdueOpen = openActions.filter((a) => a.overdue).length;
  const dueIn48Hours = openActions.filter((a) => isDueWithin(a, 48, now)).length;
  const evidenceGapHighPriority = siteLogs.filter(
    (log) => log.structured?.reportPriority === "High" && (log.structured?.photoCount ?? 0) === 0
  ).length;
  const riskMomentum = buildRiskMomentum(siteLogs, now);
  const attentionZones = buildAttentionZones(siteLogs, openActions);

  const w = PULSE_WEIGHTS;
  const penalty =
    criticalPending * w.criticalPending +
    overdueOpen * w.overdueOpen +
    dueIn48Hours * w.dueIn48Hours +
    evidenceGapHighPriority * w.evidenceGapHighPriority +
    (riskMomentum.trend === "up" ? w.riskTrendUp : 0);
  const score = Math.max(0, 100 - penalty);
  const grade = score >= 85 ? "A" : score >= 70 ? "B" : score >= 55 ? "C" : score >= 40 ? "D" : "E";

  const weekAgo = new Date(now).getTime() - 7 * DAY_MS;
  const recentClosed = actions.filter(
    (a) => a.status === "closed" && new Date(a.closedAt ?? `${a.dueDate}T00:00:00Z`).getTime() >= weekAgo
  ).length;

  const focus = [];
  if (criticalPending) focus.push(`Resolve ${criticalPending} critical escalation(s) before next shift.`);
  if (overdueOpen - criticalPending > 0) focus.push(`Close or re-plan ${overdueOpen - criticalPending} overdue action(s).`);
  if (dueIn48Hours) focus.push(`Run pre-closure checks for ${dueIn48Hours} action(s) due within 48 hours.`);
  if (evidenceGapHighPriority) focus.push(`Capture photo evidence for ${evidenceGapHighPriority} high-priority log(s).`);
  if (riskMomentum.trend === "up") focus.push("Risk mentions are trending up; increase supervisor walkdowns this week.");
  if (!focus.length) focus.push("Maintain control discipline and continue daily evidence capture.");

  return {
    siteName,
    generatedAt: new Date(now).toISOString(),
    score,
    grade,
    metrics: { openActions: openActions.length, overdueOpen, criticalPending, dueIn48Hours, evidenceGapHighPriority, recentClosed },
    riskMomentum,
    attentionZones,
    recommendedFocus: focus,
    briefingText: [
      `Compliance Pulse | ${siteName} | ${toIsoDate(now)}`,
      `Score: ${score} (${grade})`,
      `Open actions: ${openActions.length} | Overdue: ${overdueOpen} | Critical: ${criticalPending} | Due in 48h: ${dueIn48Hours}`,
      `Evidence gaps (high priority, no photos): ${evidenceGapHighPriority}`,
      `Risk momentum: ${riskMomentum.trend} (${riskMomentum.recentMentions} vs ${riskMomentum.previousMentions})`,
      `Focus: ${focus.join(" ")}`
    ].join("\n")
  };
}

export function buildInsights(logs) {
  const tagCounts = new Map();
  logs.forEach((log) => (log.tags ?? []).forEach((tag) => tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1)));
  return {
    recurringRisks: buildRecurringRisks(logs),
    recurringTags: [...tagCounts.entries()]
      .filter(([, count]) => count >= 2)
      .sort((a, b) => b[1] - a[1])
      .map(([tag, count]) => ({ tag, count })),
    highPriorityWithoutPhotos: logs.filter(
      (log) => log.structured?.reportPriority === "High" && (log.structured?.photoCount ?? 0) === 0
    ).length
  };
}

// ---------------------------------------------------------------------------
// Text formatters
// ---------------------------------------------------------------------------

export function formatStructuredReportText(structured) {
  const r = structured ?? {};
  const asList = (items) => (Array.isArray(items) && items.length ? items.map((i) => `- ${i}`).join("\n") : "- None");
  return [
    `Headline: ${r.reportHeadline ?? "Daily Compliance Brief"}`,
    `Priority: ${r.reportPriority ?? "Low"}`,
    "",
    "Executive Summary:",
    r.executiveSummary ?? "No summary available.",
    "",
    "Progress Points:",
    asList(r.progressPoints ?? r.keyActivities),
    "",
    "Risk Watchlist:",
    asList(r.riskWatchlist ?? r.potentialRisks),
    "",
    "Recommended Actions:",
    asList(r.recommendedActions),
    "",
    "Handover Notes:",
    asList(r.handoverNotes),
    "",
    `Compliance Notes: ${r.complianceNotes ?? "No compliance note."}`,
    `Photo Count: ${r.photoCount ?? 0}`
  ].join("\n");
}

export function formatDailyBrief({ siteName, foreman, createdAt, summary, tags, structured }) {
  const r = structured ?? {};
  const actions = r.recommendedActions?.length ? r.recommendedActions.slice(0, 2) : ["Continue as planned and confirm end-of-shift checks."];
  const risks = r.riskWatchlist?.length ? r.riskWatchlist.slice(0, 2) : ["No explicit risks detected."];
  return [
    `Daily Brief | ${siteName} | ${toIsoDate(createdAt)}`,
    `Foreman: ${foreman} | Priority: ${r.reportPriority ?? "Low"}`,
    "",
    `Summary: ${summary}`,
    "",
    "Top Risks:",
    ...risks.map((i) => `- ${i}`),
    "",
    "Immediate Actions:",
    ...actions.map((i) => `- ${i}`),
    "",
    `Tags: ${(tags ?? []).join(", ") || "general"}`
  ].join("\n");
}

export function formatEmailSummary(log) {
  return {
    subject: `Daily Site Report - ${log.siteName} - ${toIsoDate(log.createdAt)}`,
    body: [
      `Site: ${log.siteName}`,
      `Foreman: ${log.foreman}`,
      "",
      "Summary:",
      log.summary,
      "",
      `Tags: ${(log.tags ?? []).join(", ")}`,
      "",
      "Structured Details:",
      formatStructuredReportText(log.structured)
    ].join("\n")
  };
}

// ---------------------------------------------------------------------------
// Privacy helpers
// ---------------------------------------------------------------------------

const SENSITIVE_PATTERNS = [
  { type: "email", regex: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i },
  { type: "phone", regex: /(?:\+\d{1,3}[\s.-]?)?\(?\d{2,5}\)?[\s.-]?\d{3,4}[\s.-]?\d{3,4}\b/ },
  { type: "uk-national-insurance", regex: /\b[A-CEGHJ-PR-TW-Z]{2}\s?\d{2}\s?\d{2}\s?\d{2}\s?[A-D]\b/i },
  { type: "long-number", regex: /\b\d{8,20}\b/ }
];

export function detectSensitiveData(text = "") {
  return SENSITIVE_PATTERNS.filter((p) => p.regex.test(String(text))).map((p) => p.type);
}

import { jsPDF } from "jspdf";
// The compliance engine is shared with the backend and the agent skill.
import {
  acknowledgeCritical,
  applyActionUpdate,
  buildCompliancePulse,
  buildDailyDigest,
  buildHandover,
  buildInsights,
  buildLog,
  buildToolboxTalk,
  collectActions,
  detectSensitiveData,
  formatDailyBrief,
  formatEmailSummary,
  formatStructuredReportText,
  hasSite,
  normalizeLog,
  sortActions
} from "@echo-compliance/core";

const LOGS_KEY = "echo-compliance:logs:v2";
const AUDIT_LOGS_KEY = "echo-compliance:audit:v1";

let cloudFileHandle = null;
let lastSyncedAt = "";

function nowIso() {
  return new Date().toISOString();
}

function parseJsonSafe(value, fallback) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function readPersistedLogs() {
  if (typeof window === "undefined") {
    return [];
  }
  const raw = window.localStorage.getItem(LOGS_KEY);
  return Array.isArray(parseJsonSafe(raw, [])) ? parseJsonSafe(raw, []) : [];
}

function readAuditEvents() {
  if (typeof window === "undefined") {
    return [];
  }
  const raw = window.localStorage.getItem(AUDIT_LOGS_KEY);
  const parsed = parseJsonSafe(raw, []);
  return Array.isArray(parsed) ? parsed : [];
}

function writeAuditEvents(events) {
  if (typeof window === "undefined") {
    return;
  }
  window.localStorage.setItem(AUDIT_LOGS_KEY, JSON.stringify(events));
}

function appendAuditEvent(event) {
  const events = readAuditEvents();
  const nextEvents = [
    {
      id: crypto.randomUUID(),
      createdAt: nowIso(),
      ...event
    },
    ...events
  ].slice(0, 2000);
  writeAuditEvents(nextEvents);
}

function writePersistedLogs(logs) {
  if (typeof window === "undefined") {
    return;
  }
  window.localStorage.setItem(LOGS_KEY, JSON.stringify(logs));
}

function toBase64(bytes) {
  const chars = [];
  bytes.forEach((byte) => chars.push(String.fromCharCode(byte)));
  return btoa(chars.join(""));
}

function fromBase64(base64) {
  const text = atob(base64);
  const bytes = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index += 1) {
    bytes[index] = text.charCodeAt(index);
  }
  return bytes;
}

async function deriveEncryptionKey(passphrase, salt) {
  const encoder = new TextEncoder();
  const keyMaterial = await window.crypto.subtle.importKey(
    "raw",
    encoder.encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return window.crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt,
      iterations: 250000,
      hash: "SHA-256"
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

async function encryptBackupPayload(payload, passphrase) {
  const encoder = new TextEncoder();
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveEncryptionKey(passphrase, salt);
  const encrypted = await window.crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    encoder.encode(JSON.stringify(payload))
  );
  return {
    version: 1,
    encrypted: true,
    algorithm: "AES-GCM",
    kdf: "PBKDF2-SHA256",
    iterations: 250000,
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(encrypted)),
    exportedAt: nowIso()
  };
}

async function decryptBackupPayload(encryptedPayload, passphrase) {
  const key = await deriveEncryptionKey(passphrase, fromBase64(encryptedPayload.salt));
  const decrypted = await window.crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(encryptedPayload.iv) },
    key,
    fromBase64(encryptedPayload.ciphertext)
  );
  const decoder = new TextDecoder();
  return parseJsonSafe(decoder.decode(decrypted), null);
}

function supportsCloudFileSync() {
  return (
    typeof window !== "undefined" &&
    typeof window.showSaveFilePicker === "function" &&
    typeof window.showOpenFilePicker === "function"
  );
}

async function syncToCloudIfConnected(logs) {
  if (!cloudFileHandle) {
    return;
  }
  await writeCloudSnapshot(logs);
}

async function writeCloudSnapshot(logs) {
  if (!cloudFileHandle) {
    return;
  }

  const writable = await cloudFileHandle.createWritable();
  const payload = JSON.stringify(
    {
      version: 1,
      exportedAt: nowIso(),
      logs
    },
    null,
    2
  );
  await writable.write(payload);
  await writable.close();
  lastSyncedAt = nowIso();
}

function triggerDownload(filename, blob) {
  const url = window.URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.URL.revokeObjectURL(url);
}


function readNormalizedLogs() {
  const now = new Date();
  return readPersistedLogs().map((log) => normalizeLog(log, now));
}

function findLogOrThrow(logId) {
  const log = readNormalizedLogs().find((item) => item.id === logId);
  if (!log) {
    throw new Error("Log not found.");
  }
  return log;
}

function siteLogsOrThrow(siteName) {
  const logs = readNormalizedLogs();
  if (!hasSite(logs, siteName)) {
    throw new Error("No logs found for this site.");
  }
  return logs;
}

export function detectSensitiveDataForText(text = "") {
  return detectSensitiveData(text);
}

export async function createLog(payload) {
  const attachments = (payload.photos ?? []).map((file) => ({
    filename: file.name,
    mimetype: file.type,
    size: file.size
  }));
  const newLog = buildLog({
    siteName: payload.siteName,
    foreman: payload.foreman,
    updateText: payload.updateText,
    attachments
  });
  const logs = readPersistedLogs();
  logs.push(newLog);
  writePersistedLogs(logs);
  appendAuditEvent({
    type: "log_created",
    message: `Created daily log for ${newLog.siteName}`,
    siteName: newLog.siteName
  });
  await syncToCloudIfConnected(logs);
  return { log: newLog };
}

export async function fetchLogs(query = "") {
  const search = query.toLowerCase().trim();
  const pageSize = 100;
  const logs = readNormalizedLogs();
  const filtered = search
    ? logs.filter((log) =>
        [log.siteName, log.foreman, log.summary, ...(log.tags ?? []), JSON.stringify(log.structured ?? {})]
          .join(" ")
          .toLowerCase()
          .includes(search)
      )
    : logs;
  const sortedLogs = filtered.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  return {
    logs: sortedLogs.slice(0, pageSize),
    pagination: {
      page: 1,
      pageSize,
      total: sortedLogs.length,
      totalPages: Math.max(1, Math.ceil(sortedLogs.length / pageSize))
    }
  };
}

export async function exportPdf(logId) {
  const log = findLogOrThrow(logId);
  const doc = new jsPDF();
  const lines = [
    "Echo Compliance Daily Report",
    "",
    `Site: ${log.siteName}`,
    `Foreman: ${log.foreman}`,
    `Created: ${new Date(log.createdAt).toLocaleString()}`,
    "",
    "Summary:",
    log.summary,
    "",
    `Tags: ${(log.tags ?? []).join(", ")}`,
    "",
    "Structured Report:",
    formatStructuredReportText(log.structured),
    "",
    `Attachments: ${(log.attachments ?? []).map((item) => item.filename).join(", ") || "None"}`
  ];
  // Paginate instead of letting long reports run off the bottom of page one.
  doc.setFontSize(11);
  const wrapped = doc.splitTextToSize(lines.join("\n"), 180);
  const lineHeight = 5;
  const pageBottom = doc.internal.pageSize.getHeight() - 12;
  let y = 12;
  wrapped.forEach((line) => {
    if (y > pageBottom) {
      doc.addPage();
      y = 12;
    }
    doc.text(line, 10, y);
    y += lineHeight;
  });
  doc.save(`echo-compliance-${log.id}.pdf`);
}

export async function fetchEmailSummary(logId) {
  return formatEmailSummary(findLogOrThrow(logId));
}

export async function fetchDailyBrief(logId) {
  return { brief: formatDailyBrief(findLogOrThrow(logId)) };
}

export async function fetchActions(params = {}) {
  let actions = collectActions(readNormalizedLogs(), params.siteName ?? "");
  if (params.status) {
    actions = actions.filter((item) => item.status === params.status);
  }
  if (params.overdueOnly) {
    actions = actions.filter((item) => item.overdue);
  }
  actions = sortActions(actions);
  return {
    actions,
    pagination: { page: 1, pageSize: actions.length || 1, total: actions.length, totalPages: 1 }
  };
}

export async function updateAction(actionId, updates) {
  const { logs: updatedLogs, action } = applyActionUpdate(readNormalizedLogs(), actionId, updates);
  writePersistedLogs(updatedLogs);
  appendAuditEvent({
    type: "action_updated",
    message: `Updated action ${action.id}`,
    siteName: updatedLogs.find((log) => (log.actionItems ?? []).some((item) => item.id === action.id))?.siteName ?? ""
  });
  await syncToCloudIfConnected(updatedLogs);
  return { action };
}

export async function acknowledgeCriticalActions(siteName) {
  const { logs: updatedLogs, updatedCount } = acknowledgeCritical(readNormalizedLogs(), siteName);
  if (updatedCount > 0) {
    writePersistedLogs(updatedLogs);
    appendAuditEvent({
      type: "critical_acknowledged",
      message: `Acknowledged ${updatedCount} critical action(s)`,
      siteName: siteName || "all sites"
    });
    await syncToCloudIfConnected(updatedLogs);
  }
  return { updatedCount };
}

export async function fetchHandover(siteName) {
  return buildHandover(siteLogsOrThrow(siteName), siteName);
}

export async function fetchToolboxTalk(siteName) {
  return buildToolboxTalk(siteLogsOrThrow(siteName), siteName);
}

export async function fetchDailyDigest(siteName) {
  return buildDailyDigest(siteLogsOrThrow(siteName), siteName);
}

export async function fetchCompliancePulse(siteName) {
  return buildCompliancePulse(siteLogsOrThrow(siteName), siteName);
}

export async function fetchInsights() {
  return buildInsights(readNormalizedLogs());
}

export async function getStorageStatus() {
  const logs = readPersistedLogs();
  const events = readAuditEvents();
  const storageEstimate = typeof navigator !== "undefined" && navigator.storage?.estimate
    ? await navigator.storage.estimate()
    : null;
  const usedBytes = storageEstimate?.usage ?? 0;
  const quotaBytes = storageEstimate?.quota ?? 0;
  return {
    mode: "local-first",
    cloudSyncSupported: supportsCloudFileSync(),
    cloudConnected: Boolean(cloudFileHandle),
    lastSyncedAt,
    logsCount: logs.length,
    auditEventsCount: events.length,
    usedBytes,
    quotaBytes,
    usagePercent: quotaBytes > 0 ? Number(((usedBytes / quotaBytes) * 100).toFixed(2)) : null
  };
}

export async function connectCloudStorageFile() {
  if (!supportsCloudFileSync()) {
    throw new Error("Cloud file sync requires a Chromium-based browser.");
  }
  const handle = await window.showSaveFilePicker({
    suggestedName: "echo-compliance-data.json",
    types: [
      {
        description: "JSON files",
        accept: {
          "application/json": [".json"]
        }
      }
    ]
  });
  cloudFileHandle = handle;

  const file = await cloudFileHandle.getFile();
  if (file.size > 0) {
    const raw = await file.text();
    const parsed = parseJsonSafe(raw, null);
    if (parsed && Array.isArray(parsed.logs)) {
      writePersistedLogs(parsed.logs);
      appendAuditEvent({
        type: "cloud_file_loaded",
        message: `Loaded ${parsed.logs.length} log(s) from connected cloud file`,
        siteName: "n/a"
      });
    }
  } else {
    await writeCloudSnapshot(readPersistedLogs());
  }
  appendAuditEvent({
    type: "cloud_file_connected",
    message: "Connected user-owned cloud storage file",
    siteName: "n/a"
  });
  return getStorageStatus();
}

export async function syncCloudStorageFile() {
  if (!cloudFileHandle) {
    throw new Error("No cloud storage file connected.");
  }
  await writeCloudSnapshot(readPersistedLogs());
  appendAuditEvent({
    type: "cloud_file_synced",
    message: "Synced local data to connected cloud file",
    siteName: "n/a"
  });
  return getStorageStatus();
}

export async function disconnectCloudStorageFile() {
  cloudFileHandle = null;
  appendAuditEvent({
    type: "cloud_file_disconnected",
    message: "Disconnected cloud storage file handle",
    siteName: "n/a"
  });
  return getStorageStatus();
}

export async function exportLocalBackupFile() {
  const logs = readPersistedLogs();
  const backup = JSON.stringify({ version: 1, exportedAt: nowIso(), logs }, null, 2);
  triggerDownload(`echo-compliance-backup-${new Date().toISOString().slice(0, 10)}.json`, new Blob([backup], { type: "application/json" }));
  appendAuditEvent({
    type: "backup_exported",
    message: "Exported plain JSON backup",
    siteName: "n/a"
  });
}

export async function exportEncryptedBackupFile(passphrase) {
  if (!passphrase || passphrase.length < 8) {
    throw new Error("Passphrase must be at least 8 characters.");
  }
  const logs = readPersistedLogs();
  const payload = await encryptBackupPayload({ version: 1, logs }, passphrase);
  triggerDownload(
    `echo-compliance-backup-encrypted-${new Date().toISOString().slice(0, 10)}.json`,
    new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" })
  );
  appendAuditEvent({
    type: "backup_exported_encrypted",
    message: "Exported encrypted backup",
    siteName: "n/a"
  });
}

function sanitizeImportedLogs(logs) {
  // Drop anything that is not a recognisable log record rather than corrupting local storage.
  return logs.filter(
    (log) => log && typeof log === "object" && typeof log.id === "string" && typeof log.siteName === "string" && log.siteName.trim()
  );
}

// Imports ADD to what is already stored (matching the agent skill); records whose id
// already exists are skipped. Replacing everything silently used to wipe local logs.
function mergeImportedLogs(incoming) {
  const existing = readPersistedLogs();
  const ids = new Set(existing.map((log) => log.id));
  const fresh = sanitizeImportedLogs(incoming).filter((log) => !ids.has(log.id));
  const merged = [...existing, ...fresh];
  writePersistedLogs(merged);
  return { merged, importedCount: fresh.length, skippedCount: incoming.length - fresh.length };
}

export async function importLocalBackupFile(file) {
  if (!file) {
    throw new Error("No backup file selected.");
  }
  const raw = await file.text();
  const parsed = parseJsonSafe(raw, null);
  if (!parsed || !Array.isArray(parsed.logs)) {
    throw new Error("Invalid backup file format.");
  }
  const { merged, importedCount, skippedCount } = mergeImportedLogs(parsed.logs);
  appendAuditEvent({
    type: "backup_imported",
    message: `Imported plain JSON backup (${importedCount} new, ${skippedCount} skipped)`,
    siteName: "n/a"
  });
  await syncToCloudIfConnected(merged);
  return { importedCount, skippedCount };
}

export async function importEncryptedBackupFile(file, passphrase) {
  if (!file) {
    throw new Error("No encrypted backup file selected.");
  }
  if (!passphrase || passphrase.length < 8) {
    throw new Error("Passphrase must be at least 8 characters.");
  }
  const raw = await file.text();
  const parsed = parseJsonSafe(raw, null);
  if (!parsed || !parsed.encrypted || !parsed.ciphertext || !parsed.iv || !parsed.salt) {
    throw new Error("Invalid encrypted backup format.");
  }
  const decrypted = await decryptBackupPayload(parsed, passphrase);
  if (!decrypted || !Array.isArray(decrypted.logs)) {
    throw new Error("Decryption failed or backup payload is invalid.");
  }
  const { merged, importedCount, skippedCount } = mergeImportedLogs(decrypted.logs);
  appendAuditEvent({
    type: "backup_imported_encrypted",
    message: `Imported encrypted backup (${importedCount} new, ${skippedCount} skipped)`,
    siteName: "n/a"
  });
  await syncToCloudIfConnected(merged);
  return { importedCount, skippedCount };
}

export async function fetchAuditEvents(limit = 30) {
  const max = Math.max(1, Math.min(200, Number(limit) || 30));
  return { events: readAuditEvents().slice(0, max) };
}

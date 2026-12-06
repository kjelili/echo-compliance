import express from "express";
import cors from "cors";
import multer from "multer";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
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
  formatDailyBrief,
  formatEmailSummary,
  hasSite,
  normalizeLog,
  sortActions,
  ValidationError
} from "@echo-compliance/core";
import { readLogs, writeLogs } from "./storage.js";
import { createPdfForLog } from "./pdf.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app = express();
app.disable("x-powered-by");

const uploadDir =
  process.env.VERCEL === "1" ? path.resolve("/tmp/echo-compliance/uploads") : path.resolve(__dirname, "../data/uploads");
fs.mkdirSync(uploadDir, { recursive: true });

const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]);
const upload = multer({
  dest: uploadDir,
  limits: { fileSize: 10 * 1024 * 1024, files: 6, fields: 10, fieldSize: 64 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_IMAGE_TYPES.has(file.mimetype)) return cb(null, true);
    return cb(new ValidationError(`Unsupported photo type: ${file.mimetype}`));
  }
});

// CORS: same-origin by default. Set CORS_ORIGINS="https://a.example,https://b.example" to allow others.
const allowedOrigins = (process.env.CORS_ORIGINS ?? "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);
app.use(cors({ origin: allowedOrigins.length ? allowedOrigins : false }));
app.use(express.json({ limit: "256kb" }));

// Optional shared-secret auth. Strongly recommended for any internet-facing deployment.
const API_KEY = process.env.ECHO_API_KEY?.trim();
if (!API_KEY && process.env.VERCEL === "1") {
  console.warn("[echo-compliance] ECHO_API_KEY is not set: the hosted API is open to anyone with the URL.");
}
function safeEqual(a, b) {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}
app.use("/api", (req, res, next) => {
  if (!API_KEY || req.path === "/health") return next();
  const header = req.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (token && safeEqual(token, API_KEY)) return next();
  return res.status(401).json({ error: "Unauthorized." });
});

// Uploaded photos are served as downloads only, never rendered inline.
app.use(
  "/api/uploads",
  express.static(uploadDir, {
    setHeaders: (res) => {
      res.setHeader("Content-Disposition", "attachment");
      res.setHeader("X-Content-Type-Options", "nosniff");
    }
  })
);

const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

async function loadLogs() {
  const now = new Date();
  return (await readLogs()).map((log) => normalizeLog(log, now));
}

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isNaN(parsed) || parsed <= 0 ? fallback : parsed;
}

function paginate(items, query, defaultSize) {
  const page = parsePositiveInt(query.page, 1);
  const pageSize = Math.min(parsePositiveInt(query.pageSize, defaultSize), 100);
  const start = (page - 1) * pageSize;
  return {
    items: items.slice(start, start + pageSize),
    pagination: { page, pageSize, total: items.length, totalPages: Math.max(1, Math.ceil(items.length / pageSize)) }
  };
}

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok" });
});

app.get(
  "/api/logs",
  asyncRoute(async (req, res) => {
    const search = (req.query.search ?? "").toString().toLowerCase().trim().slice(0, 200);
    const logs = await loadLogs();
    const filtered = search
      ? logs.filter((log) =>
          [log.siteName, log.foreman, log.summary, ...log.tags, JSON.stringify(log.structured ?? {})]
            .join(" ")
            .toLowerCase()
            .includes(search)
        )
      : logs;
    filtered.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    const { items, pagination } = paginate(filtered, req.query, 20);
    res.json({ logs: items, pagination });
  })
);

app.post(
  "/api/logs",
  upload.array("photos", 6),
  asyncRoute(async (req, res) => {
    const { siteName, foreman, updateText } = req.body ?? {};
    const attachments = (req.files ?? []).map((file) => ({
      filename: path.basename(file.originalname).slice(0, 200),
      storedAs: file.filename,
      mimetype: file.mimetype,
      size: file.size
    }));
    const newLog = buildLog({ siteName, foreman, updateText, attachments });
    const logs = await loadLogs();
    logs.push(newLog);
    await writeLogs(logs);
    res.status(201).json({ log: newLog });
  })
);

async function findLog(req, res) {
  const log = (await loadLogs()).find((item) => item.id === req.params.id);
  if (!log) res.status(404).json({ error: "Log not found." });
  return log;
}

app.get(
  "/api/logs/:id/export-pdf",
  asyncRoute(async (req, res) => {
    const log = await findLog(req, res);
    if (log) createPdfForLog(log, res);
  })
);

app.get(
  "/api/logs/:id/email-summary",
  asyncRoute(async (req, res) => {
    const log = await findLog(req, res);
    if (log) res.json(formatEmailSummary(log));
  })
);

app.get(
  "/api/logs/:id/daily-brief",
  asyncRoute(async (req, res) => {
    const log = await findLog(req, res);
    if (log) res.json({ brief: formatDailyBrief(log) });
  })
);

app.get(
  "/api/actions",
  asyncRoute(async (req, res) => {
    const logs = await loadLogs();
    const siteName = (req.query.siteName ?? "").toString();
    const status = (req.query.status ?? "").toString();
    const overdueOnly = (req.query.overdueOnly ?? "false").toString().toLowerCase() === "true";
    let actions = collectActions(logs, siteName);
    if (status) actions = actions.filter((a) => a.status === status);
    if (overdueOnly) actions = actions.filter((a) => a.overdue);
    const { items, pagination } = paginate(sortActions(actions), req.query, 25);
    res.json({ actions: items, pagination });
  })
);

app.patch(
  "/api/actions/:id",
  asyncRoute(async (req, res) => {
    const logs = await loadLogs();
    const exists = logs.some((log) => log.actionItems.some((a) => a.id === req.params.id));
    if (!exists) return res.status(404).json({ error: "Action not found." });
    const { logs: nextLogs, action } = applyActionUpdate(logs, req.params.id, req.body ?? {});
    await writeLogs(nextLogs);
    return res.json({ action });
  })
);

app.post(
  "/api/actions/acknowledge-critical",
  asyncRoute(async (req, res) => {
    const siteName = (req.body?.siteName ?? "").toString().trim();
    const { logs, updatedCount } = acknowledgeCritical(await loadLogs(), siteName);
    if (updatedCount > 0) await writeLogs(logs);
    res.json({ updatedCount });
  })
);

function siteRoute(builder) {
  return asyncRoute(async (req, res) => {
    const logs = await loadLogs();
    if (!hasSite(logs, req.params.siteName)) {
      return res.status(404).json({ error: "No logs found for this site." });
    }
    return res.json(builder(logs, req.params.siteName));
  });
}

app.get("/api/sites/:siteName/handover", siteRoute(buildHandover));
app.get("/api/sites/:siteName/toolbox-talk", siteRoute(buildToolboxTalk));
app.get("/api/sites/:siteName/daily-digest", siteRoute(buildDailyDigest));
app.get("/api/sites/:siteName/compliance-pulse", siteRoute(buildCompliancePulse));

app.get(
  "/api/insights",
  asyncRoute(async (_req, res) => {
    res.json(buildInsights(await loadLogs()));
  })
);

// eslint-disable-next-line no-unused-vars
app.use((error, _req, res, _next) => {
  if (error instanceof ValidationError || error instanceof multer.MulterError) {
    return res.status(400).json({ error: error.message });
  }
  if (error?.type === "entity.too.large") {
    return res.status(413).json({ error: "Request body too large." });
  }
  console.error("[echo-compliance] Unhandled error:", error);
  return res.status(500).json({ error: "Internal server error." });
});

const port = process.env.PORT || 4000;
if (process.env.VERCEL !== "1" && process.env.ECHO_NO_LISTEN !== "1") {
  app.listen(port, () => {
    console.log(`Echo Compliance API running on http://localhost:${port}`);
  });
}

export default app;

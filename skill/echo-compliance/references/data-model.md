# Ledger data model

One JSON file, written atomically (temp file + rename) with owner-only permissions (0600).

```jsonc
{
  "version": 1,
  "engine": "2.0.0",
  "exportedAt": "2026-03-05T09:00:00.000Z",
  "logs": [ /* Log */ ],
  "audit": [ { "id", "createdAt", "type", "message", "siteName" } ]   // newest first, max 2000
}
```

`{ version, exportedAt, logs }` is exactly the Echo Compliance web app's plain backup format, so files
move both ways. The web app ignores `audit`.

## Log

| Field | Notes |
|---|---|
| `id` | UUID |
| `createdAt` | ISO timestamp |
| `siteName` | ≤120 chars; matching is case-insensitive |
| `foreman` | ≤120 chars |
| `updateText` | original text, ≤10,000 chars |
| `attachments[]` | `{ filename, path, mimetype, size }` — references only, files are not copied |
| `summary`, `tags[]` | |
| `structured` | `reportPriority` (Low/Medium/High), `executiveSummary`, `progressPoints[]`, `riskWatchlist[]`, `recommendedActions[]`, `handoverNotes[]`, `photoCount`, `complianceNotes`, `structuredBy` (`rules` or `agent`) |
| `actionItems[]` | see below |

## Action

| Field | Notes |
|---|---|
| `id` | `<logId>-a<n>` |
| `description` | ≤500 chars |
| `owner` | ≤120 chars; required to close |
| `dueDate` | `YYYY-MM-DD` |
| `status` | `open` · `in_progress` · `closed` |
| `escalationAcknowledged`, `acknowledgedAt` | set by `ack-critical` / `--ack` |
| `closedAt`, `closureEvidence` | set on close |

## `--structured` input

```json
{
  "priority": "High",
  "summary": "One or two sentences.",
  "progress": ["L3 slab poured"],
  "risks": ["Edge protection missing, north elevation L3"],
  "tags": ["safety", "progress"],
  "complianceNotes": "Optional free text",
  "actions": [
    "Plain string action",
    { "description": "Reinstate edge protection", "owner": "Sam", "dueInDays": 0 }
  ]
}
```

Any field you omit keeps the rule-based value. Limits: up to 12 progress/risk items, 10 tags,
8 actions, `dueInDays` 0–365. Invalid input is rejected with a clear message and nothing is written.

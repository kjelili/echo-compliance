# Agensi listing — Echo Compliance

Draft copy for https://www.agensi.io/sell (Creator Studio). Upload `dist/echo-compliance-skill.zip` — SKILL.md at the zip root — (built with
`npm run package -w skill`).

## Title
Echo Compliance — Site Diary & Safety Actions for Construction

## Short description (≈160 chars)
Turn foreman updates into structured site logs, tracked safety actions and a compliance score. Local-first: your site data never leaves your machine.

## Long description

Site teams already say what happened today — Echo Compliance makes your agent turn that into a
record that stands up in an audit.

**What it does**
- **Daily logs from plain language.** Paste, type or dictate the update; your agent classifies
  priority, extracts specific risks and creates assignable actions with owners and due dates.
- **Action tracking with real guardrails.** Overdue actions escalate (high → critical at 3 days).
  Critical items must be acknowledged before closure, and overdue items can't be closed without
  evidence — photos or a recorded inspection tag/permit reference.
- **Compliance pulse.** A transparent 0–100 score and A–E grade per site, with a 48-hour forecast,
  evidence-gap detection, risk momentum and "attention zones" (work at height, lifting, plant,
  electrical, permits, excavation…). The formula is documented — no black box.
- **Outputs your site actually uses.** Daily digest, shift handover, toolbox talk draft, per-log
  email summary, and a full markdown compliance pack for clients, principal contractors or auditors.
- **Audit trail.** Every change is recorded in the ledger.

**Privacy and trust**
- Zero network calls, zero dependencies, no API keys, no tool-call charges. One readable JSON file
  on your machine (owner-only permissions, atomic writes).
- Point it at a OneDrive / Google Drive / Dropbox folder if you want sync — your storage, your control.
- Warns before storing phone numbers, emails or NI numbers in a log.
- Compatible with the free Echo Compliance web app's backup format: move records between your
  agent and the browser app any time.

**Works with** Claude Code, Codex, Cursor and any agent that loads `SKILL.md` skills. Needs Node.js 18.17+.

**Not a substitute** for a competent person or statutory reporting (e.g. RIDDOR/OSHA). It is
decision support that keeps your record complete and your actions moving.

## Example prompts
- "Log today for Riverside Block B: L3 slab poured, north edge protection missing, concrete 2 hours late. I'm Ife."
- "What's overdue on Riverside and who owns it?"
- "Give me the compliance pulse for Block B and tell me what moves the score most."
- "Close the edge protection action — scaffold tag SC-114 signed by Jo this morning."
- "Write tomorrow's toolbox talk from this week's risks."
- "Build the weekly compliance pack for the client as markdown."

## Suggested tags
construction, compliance, health-and-safety, site-diary, local-first, privacy, reporting, project-management

## Pricing note
No paid tools are used, so buyers pay only the listing price. Options to consider: free (audience
building, links back to the web app) or a low one-off price.

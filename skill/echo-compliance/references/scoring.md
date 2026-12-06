# Compliance pulse scoring

The pulse is a transparent, explainable score out of 100 for one site. It is computed only from what is
in the ledger — it does not know about anything that was not logged.

```
score = max(0, 100 − penalty)

penalty = 18 × critical pending      (open, ≥3 days overdue)
        +  9 × overdue open          (open, due date before today; includes critical ones)
        +  6 × due within 48 hours   (open, due today, tomorrow or the day after)
        +  8 × evidence gaps         (High-priority logs with no photos)
        +  7 if risk momentum is up  (risk mentions in the last 7 days > the 7 days before)
```

A critical action therefore costs 27 points (18 + 9). Acknowledging it does **not** remove the
penalty — only closing or re-planning it does. That is intentional: acknowledgement records that
management is aware; it is not resolution.

| Grade | Score |
|---|---|
| A | 85–100 |
| B | 70–84 |
| C | 55–69 |
| D | 40–54 |
| E | 0–39 |

## Reminder levels

| Level | Rule |
|---|---|
| normal | not overdue, or closed |
| high | 1–2 days overdue |
| critical | 3+ days overdue — must be acknowledged before it can be closed |

Dates are compared as calendar days in UTC.

## Attention zones

Risk text and open action descriptions are scanned for keyword families (working at height, plant &
vehicles, electrical, lifting, housekeeping & access, permits, excavation & ground). The count is the
number of keyword hits, used only to rank where supervisor attention should go.

## What moves the score fastest

1. Close critical actions (with evidence) — up to 27 points each.
2. Close or realistically re-plan overdue actions — 9 each.
3. Attach photos to High-priority logs — 8 each.

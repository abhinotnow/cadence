# Architecture overview

Cadence is a client-side PWA. IndexedDB is the local source of truth and the app works without an account. When Supabase is configured, email-code sign-in enables explicit two-way sync through a per-user Postgres snapshot. The static app does not use a service-role key or a custom server API.

## Record flow

```text
Setup / Today / Manage input
        ↓
Area → Habit definition → dated HabitLog
                     ↑          ↑
          tracking task ─────────┘
          direct log ────────────┘
        ↓
src/data/database.ts → IndexedDB → AppData → Today and derived Metrics
                             ↕ Sync now (optional)
                    src/data/sync.ts → Supabase snapshot
```

A tracking task points to one habit and date. Completing it logs that habit for that date. Direct logging creates the same `HabitLog` without a task. A log's presence is the completion state; there is no separate negative log or completion flag.

## Domain records

- `Area` groups habits and carries a stable ID, name, color, order, and optional archive date.
- `Habit` belongs to an area. It has one tracking mode (`check` or `number`), an optional unit and target, a schedule, an effective start date, optional reference note, order, and optional archive date.
- `HabitLog` points to a habit and area and stores a local calendar date, one check-off or numeric value, an optional note, and timestamps. There is at most one log per habit per date.
- `TrackingTask` points to a habit and area on one planned date. The matching `HabitLog` determines whether the task is complete.
- `AreaDayNote` stores context for one area and date.
- `AppSettings` stores theme, global accent, and setup completion.

Absence of a log is interpreted from the schedule. Daily and selected-day habits without a log show “Not logged.” A weekly schedule is a flexible quota. An unscheduled habit has no consistency denominator. Target attainment is derived separately from logging consistency.

## Main modules

- `src/domain/types.ts` defines persisted records and settings.
- `src/domain/habits.ts` defines schedule checks, target evaluation, and target formatting.
- `src/data/database.ts` owns IndexedDB setup, reads, writes, deletes, and setup completion. UI components do not construct database transactions.
- `src/data/supabase.ts` creates a client only when the public project URL and publishable key are configured.
- `src/data/sync.ts` merges local and remote records by stable IDs or their unique habit/date keys. Record timestamps choose the latest edit; tombstones propagate log and task deletion. Revision checks protect against simultaneous sync writes.
- `src/domain/dates.ts` contains local calendar-date helpers. Date keys use `YYYY-MM-DD` and avoid UTC shifting a user's selected day.
- `src/domain/metrics.ts` derives reporting windows, per-habit consistency, target counts, and chart ranges from stored logs. It does not persist derived values.
- `src/App.tsx` composes setup, Today, Metrics, and Manage. User actions save through the data module, refresh the loaded records, and update the relevant screen.
- `src/index.css` defines daisyUI themes, semantic colors, component styling, and responsive layouts.

## Decisions and trade-offs

- **Stable IDs with live names:** logs keep IDs for their habit and area. Renaming updates historical display without rewriting logs. Archiving preserves history while removing the item from new choices.
- **One date-only log:** numeric habits are recorded once at the end of the day. There are no running totals or multiple-entry accumulation.
- **One measure per habit:** a habit stores either a check-off or one number and unit. Optional targets are a minimum or range. This keeps logging and charts understandable.
- **Stable measure per history:** after a habit has logs, its tracking mode and unit are locked. The user can rename the habit or create a new one when the measure changes.
- **No negative log records:** a scheduled date without a log is derived from schedule and start date. This describes the record without treating absence as failure.
- **No composite area score:** area metrics list habits separately because their units and meanings differ.
- **Local-first storage:** laptop and iPhone data remain separate until the owner signs in and presses **Sync now**. Records with different IDs/dates merge; the later timestamp wins when the same record changed on both devices. Theme choices stay local.
- **Fresh local database:** the new model uses `cadence-habits`. The previous `cadence-local` database is not migrated or deleted. This follows the owner's choice to start fresh while leaving the earlier data intact in the browser.

## Current limits

- Export/restore is not implemented. Conflicting edits to the same record use last-update-wins; the app does not keep a version history for those conflicts.
- Goals, milestones, AI review, and broad progress assessment are not in the initial scope.
- Weekly quota consistency counts each active calendar week in the selected range; future refinement may prorate partial weeks.

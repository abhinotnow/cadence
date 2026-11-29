# Architecture overview

Cadence is a local-first PWA and Capacitor iOS app. IndexedDB is the working source of truth on each device. There is no account or sync requirement. Supabase access remains only for a user-triggered migration from an older Cadence account snapshot. The static app does not use a service-role key or a custom server API.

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
                             ↓
        encrypted .cadence backup ↔ user-directed import
                             ↓ (legacy migration only)
                    Supabase snapshot
```

A tracking task points to an area and date and may optionally link to a habit. Plain tasks remain in Today and never enter Metrics. Completing a habit-linked task contributes to that habit's history. Direct logging creates a habit record without a task. Optional reminders are stored in settings and scheduled through the native local-notifications plugin. A log's presence is the completion state; there is no separate negative log or completion flag.

## Domain records

- `Area` groups habits and carries a stable ID, name, color, order, and optional archive date.
- `Habit` belongs to an area. It has one tracking mode (`check` or `number`), an optional unit and target, a schedule, an effective start date, optional reference note, order, and optional archive date.
- `HabitLog` points to a habit and area and stores a local calendar date, one check-off or numeric value, an optional note, and timestamps. There is at most one log per habit per date.
- `TrackingTask` points to an area and one planned date, with an optional habit link. A plain task never contributes to habit Metrics.
- `AreaDayNote` stores context for one area and date.
- `AppSettings` stores theme, global accent, motion and haptics preferences, default Today layout, day boundary, local reminder definitions, vault identity, and setup completion.
- `demoMode` identifies the opt-in sample workspace. Starting it requires an empty vault; leaving it clears only the labeled demo dataset and creates a fresh vault identity.

Absence of a log is interpreted from the schedule. Daily and selected-day habits without a log show “Not logged.” A weekly schedule is a flexible quota. An unscheduled habit has no consistency denominator. Target attainment is derived separately from logging consistency.

## Main modules

- `src/domain/types.ts` defines persisted records and settings.
- `src/domain/habits.ts` defines schedule checks, target evaluation, and target formatting.
- `src/data/database.ts` owns IndexedDB setup, reads, writes, deletes, and setup completion. UI components do not construct database transactions.
- `src/data/vault.ts` encrypts version 1 `.cadence` snapshots with PBKDF2-SHA-256 and AES-256-GCM using Web Crypto. The file includes a stable vault ID, records, settings and deletion tombstones. A different vault requires explicit replacement; same-vault conflicts are shown before apply, and import is gated on downloading a pre-import backup.
- `src/data/supabase.ts` creates a client only when the public project URL and publishable key are configured.
- `src/data/sync.ts` reads the old remote snapshot only for the explicit legacy migration action. It merges it with local records by stable IDs or their unique habit/date keys and carries deletion tombstones. The old account is never written; the merged records are stored on-device and then encrypted into a local backup.
- `src/domain/dates.ts` contains local calendar-date helpers. Date keys use `YYYY-MM-DD` and avoid UTC shifting a user's selected day.
- `src/domain/metrics.ts` derives reporting windows, per-habit consistency, target counts, and chart ranges from stored logs. It does not persist derived values.
- `src/App.tsx` composes setup, Today, Metrics, and Manage. User actions save through the data module, refresh the loaded records, and update the relevant screen.
- `src/platform/capabilities.ts` gates Capacitor haptics and local notifications behind native platform checks. Web haptics use the optional Vibration API as a best effort. Browser reminders are unavailable and do not request browser notification permission.
- `capacitor.config.ts` and `ios/` define the iOS shell. `npm run ios:sync` builds the web bundle and synchronizes it into the native project.
- `src/index.css` defines daisyUI themes, semantic colors, component styling, and responsive layouts.

## Decisions and trade-offs

- **Stable IDs with live names:** logs keep IDs for their habit and area. Renaming updates historical display without rewriting logs. Archiving preserves history while removing the item from new choices.
- **One date-only log:** numeric habits are recorded once at the end of the day. There are no running totals or multiple-entry accumulation.
- **One measure per habit:** a habit stores either a check-off or one number and unit. Optional targets are a minimum or range. This keeps logging and charts understandable.
- **Stable measure per history:** after a habit has logs, its tracking mode and unit are locked. The user can rename the habit or create a new one when the measure changes.
- **No negative log records:** a scheduled date without a log is derived from schedule and start date. This describes the record without treating absence as failure.
- **No composite area score:** area metrics list habits separately because their units and meanings differ.
- **Local-first storage:** IndexedDB remains the working store on each device. Encrypted vault files support manual backup and transfer. Supabase is available only as a one-time user-initiated migration path for older snapshots.
- **Preserve the current database:** upgrades keep using `cadence-habits`; schema changes are additive. The app does not clear existing stores on startup.

- **Native add-ons are optional:** the same web bundle builds without an iPhone runtime. Native plugins are called only when Capacitor reports the platform and plugin available.

## Current limits

- Before applying an import, the browser initiates an encrypted backup download; the user must save that file to make it recoverable.
- Goals, milestones, AI review, and broad progress assessment are not in the initial scope.
- Weekly quota consistency counts each active calendar week in the selected range; future refinement may prorate partial weeks.

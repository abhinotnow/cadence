# Cadence rebuild audit and transition plan

This document preserves the original audit and transition decisions. The repository inventory below is historical; see [architecture.md](./architecture.md) for the current implementation map.

## Implementation status

- IndexedDB `cadence-habits` remains the local source of truth. Encrypted `.cadence` backups, explicit merge/replace, conflict review, deletion tombstones, and pre-import backup are implemented.
- Plain tasks, task editing, blank setup, an opt-in labeled sample workspace, past-day review, and List/Cards/Deck Today layouts are implemented.
- Metrics report per-habit Rhythm from scheduled days and keep plain tasks out. Streaks and milestones are not implemented.
- Capacitor iOS project, native haptics, local reminder controls, notification permission handling, and private install guides are implemented. An unsigned generic iOS device-target build and the web build succeeded. Physical iPhone interaction, notification delivery, and the laptop viewport visual review remain to be checked on a device/browser with those runtimes available.
- Supabase is retained only for a user-triggered, read-only migration of older snapshots. It is not written by Cadence and is not used for automatic sync.

## Baseline at audit time

## Repository inventory (historical)

- The app is a React 19, TypeScript, Vite, Tailwind and daisyUI PWA. The service worker is registered for production builds. `Agentation` is mounted only in Vite development.
- At audit time, `src/App.tsx` contained first-run setup, Today, Metrics and Manage, and combined area management, habit setup, date navigation, habit logs, dated tasks, metrics, and Supabase authentication/sync UI.
- `src/data/database.ts` owns IndexedDB database `cadence-habits`, currently version 4. It stores areas, habits, logs, tasks, skips, area notes, settings, sync tombstones and sync state. Opening and upgrading the database does not clear existing stores.
- At audit time, the task store required a habit link, plain tasks were unsupported, and Metrics combined task completions with direct habit logs. The task relationship is now optional and plain tasks stay out of Metrics.
- At audit time, `src/data/sync.ts` applied a bidirectional merge and the app triggered automatic sync. The current legacy migration only reads the remote snapshot and merges locally.
- The Supabase migrations define the old snapshot table and Realtime publication. They are historical artifacts. `docs/sync-setup.md` was replaced by `docs/legacy-account-migration.md`.
- The current docs describe account sync and say the older `cadence-local` database is left unread. Both claims are obsolete under the rebuild plan. The actual current database is `cadence-habits`; this rebuild must open and preserve it.
- V3 (`docs/Cadence v3.html`) is the source for visual composition and hierarchy. V2 (`docs/Cadence V2- Design Document.html`) contains interaction and motion guidance, including calm/off/lively motion and Today list/cards/deck concepts. V2 also proposes streaks, milestones, and platform-specific features that the rebuild explicitly excludes.

## Agreed product rules

- IndexedDB is the live per-device source of truth. No account, cloud sync, or live sync is required.
- Areas contain habits and tasks. A task may reference a habit, but the reference is optional. A plain task appears in Today and dated history and never affects habit Metrics.
- Habit records and habit logs alone determine Rhythm and other habit metrics. Rhythm is a percentage over scheduled habit days. Streaks, streak-loss warnings, milestones, widgets, HealthKit, and an overall life score are out of scope.
- Encrypted, versioned `.cadence` files are for backup, restore, and user-directed manual transfer. They are not live storage. Files move using the operating system's normal file handling.
- A vault has a stable identity. A file from another vault is not silently merged. The user may explicitly replace a device vault only after creating a backup. For same-vault import, distinct records merge, concurrent edits to one record enter conflict review, and deletion records prevent deleted items from reappearing.
- Any import that changes the live vault first creates a recoverable backup. Export and import require the user's passphrase.
- The web app remains a PWA. Capacitor is an optional iOS wrapper for local notifications and haptics. Browser APIs are a best-effort fallback. Notifications are opt-in, local, editable and cancellable.
- Blank setup is the default; areas and habits are optional. Demo data is explicitly separate from personal setup.

## Data transition behavior and implementation

1. Keep the existing `cadence-habits` IndexedDB database name and every existing store. Upgrade the schema additively; never delete, clear, or rename existing stores during app startup.
2. Preserve all existing areas, habits, logs, tasks, skips, notes and settings in place. Normalize legacy task records as needed without discarding their habit links or completion data. New `habitId` values may be absent for plain tasks.
3. The in-app legacy migration reads the signed-in remote snapshot, merges it with local data, applies the merge locally, and creates an encrypted `.cadence` backup. It never writes local data back to Supabase. If the old project is unavailable, local IndexedDB remains available for export.
4. The legacy migration is one-time and user initiated. Automatic sync listeners and Realtime behavior have been removed. The Supabase client and account UI remain only to support this explicit old-account migration. Historical SQL migrations can remain in the repository as deployment history.
5. A user who has not configured Supabase still opens the same IndexedDB database and keeps working immediately. They can export a backup before updating as an extra recovery option; the rebuilt app also adds its own pre-import backup path.
6. The older `cadence-local` name appears only in outdated documentation; there is no current migration code for that database. Do not delete or overwrite it. If a browser has that database, leave it untouched until a separately reviewed importer can identify its schema.

## Screen and architecture map

| Concern | Current location | Rebuild direction |
| --- | --- | --- |
| IndexedDB and schema | `src/data/database.ts` | Preserve `cadence-habits`; add vault identity, deletion metadata and safe backup/import operations |
| Domain records | `src/domain/types.ts` | Optional task-to-habit relationship; settings for motion, haptics, day boundary and reminders |
| Setup and navigation | `src/App.tsx` | Blank local vault first; optional areas/habits; distinct demo entry |
| Today and task editor | `src/App.tsx` | Plain or habit-linked tasks, date review, V2 interaction options, V3 visual direction |
| Metrics | `src/domain/metrics.ts`, `src/App.tsx` | Habit-only records, clear Rhythm denominator; no plain-task influence or streaks |
| Legacy account migration | `src/data/supabase.ts`, `src/data/sync.ts`, `src/App.tsx` | Read remote snapshot only; merge locally and create encrypted backup |
| Styling | `src/index.css` | Keep existing responsive foundation; align composition with V3 and motion behavior with V2 |
| PWA | `src/main.tsx`, `public/manifest.webmanifest`, `public/sw.js` | Keep usable as a static HTTPS PWA without native dependencies |
| iOS | `capacitor.config.ts`, `ios/`, `src/platform/capabilities.ts` | Capacitor wrapper with native haptics and local reminder schedules |

## Laptop phone-layout preview

For local visual review, use Chrome's device emulation against the Vite dev server: run `npm run dev`, open the local URL in Chrome, open DevTools, toggle **Device Toolbar**, choose an iPhone preset (or set a 390 px viewport), and reload. This is a development workflow only; it does not add a product screen or alter the PWA. Validate safe-area spacing and installed-PWA behavior separately on an actual iPhone.

## Original implementation order

1. Preserve the existing database and add the explicit legacy export/migration path before retiring Supabase runtime code.
2. Add the versioned encrypted vault format, export/import, conflict review, tombstones and pre-import backup.
3. Rework onboarding and Today for local-first use and optional habit-linked tasks.
4. Rework Metrics, settings and V3 visual treatment; implement Rhythm without streaks or milestones.
5. Add optional Capacitor iOS integration and document local notification/haptics fallbacks and private installation.
6. Document fresh-checkout development and manual verification paths. Keep the V2/V3 HTML references unchanged.

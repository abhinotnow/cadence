# Cadence rebuild audit and transition plan

This is the pre-implementation baseline for the local-first rebuild. It records the current app behavior, the agreed product rules, and how existing data is protected while the storage and sync model changes.

## Current repository

- The app is a React 19, TypeScript, Vite, Tailwind and daisyUI PWA. The service worker is registered for production builds. `Agentation` is mounted only in Vite development.
- `src/App.tsx` contains first-run setup, Today, Metrics and Manage. It currently combines area management, habit setup, date navigation, habit logs, dated tasks, metrics, and Supabase authentication/sync UI.
- `src/data/database.ts` owns IndexedDB database `cadence-habits`, currently version 4. It stores areas, habits, logs, tasks, skips, area notes, settings, sync tombstones and sync state. Opening and upgrading the database does not clear existing stores.
- The existing task store has an index on `habitId`; `TrackingTask.habitId` is required. Therefore plain tasks are not currently supported. Metrics currently combines task completions with direct habit logs.
- `src/data/supabase.ts` creates a client when the two public Vite environment variables are configured. `src/data/sync.ts` merges records by key and timestamp and applies a merged snapshot to local IndexedDB. `App.tsx` also triggers automatic sync on account startup, edits, foregrounding and Realtime changes.
- Two Supabase migrations define the snapshot table and Realtime publication. `docs/sync-setup.md` describes the current setup. These are historical migration artifacts, not a requirement for the rebuilt app.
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

## Data transition behavior

1. Keep the existing `cadence-habits` IndexedDB database name and every existing store. Upgrade the schema additively; never delete, clear, or rename existing stores during app startup.
2. Preserve all existing areas, habits, logs, tasks, skips, notes and settings in place. Normalize legacy task records as needed without discarding their habit links or completion data. New `habitId` values may be absent for plain tasks.
3. Before removing the old Supabase code, provide an in-app legacy migration action while the old sync client still exists. It must pull and merge the signed-in remote snapshot into the preserved local database, then create an encrypted `.cadence` backup and confirm its download. If sync is unconfigured or unavailable, show that remote-only changes cannot be fetched and leave the existing local data intact. Never silently replace local data with a cloud snapshot.
4. The legacy migration action is one-time and user initiated. It does not keep accounts, automatic sync, or Realtime in the rebuilt product. Once the backup has been produced and verified, the Supabase client, automatic sync listeners, setup instructions and active sync UI can be retired. Historical SQL migrations can remain in the repository as deployment history.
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
| Account sync | `src/data/supabase.ts`, `src/data/sync.ts`, `src/App.tsx` | Temporary legacy migration only, then retire runtime sync |
| Styling | `src/index.css` | Keep existing responsive foundation; align composition with V3 and motion behavior with V2 |
| PWA | `src/main.tsx`, `public/manifest.webmanifest`, `public/sw.js` | Keep usable as a static HTTPS PWA without native dependencies |
| iOS | Not present | Add Capacitor separately, with platform-aware local notification and haptics capabilities |

## Laptop phone-layout preview

For local visual review, use Chrome's device emulation against the Vite dev server: run `npm run dev`, open the local URL in Chrome, open DevTools, toggle **Device Toolbar**, choose an iPhone preset (or set a 390 px viewport), and reload. This is a development workflow only; it does not add a product screen or alter the PWA. Validate safe-area spacing and installed-PWA behavior separately on an actual iPhone.

## Implementation order

1. Preserve the existing database and add the explicit legacy export/migration path before retiring Supabase runtime code.
2. Add the versioned encrypted vault format, export/import, conflict review, tombstones and pre-import backup.
3. Rework onboarding and Today for local-first use and optional habit-linked tasks.
4. Rework Metrics, settings and V3 visual treatment; implement Rhythm without streaks or milestones.
5. Add optional Capacitor iOS integration and document local notification/haptics fallbacks and private installation.
6. Document fresh-checkout development and manual verification paths. Keep the V2/V3 HTML references unchanged.

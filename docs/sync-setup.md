# Account sync and phone installation

Cadence remains local-first: each device saves immediately to its own IndexedDB database and can continue logging while offline. Signing in is optional. Pressing **Sync now** merges that device's areas, habits, dated logs, planned tracking tasks, area notes, and deletion markers with the account snapshot. Theme and accent preferences stay on each device.

The merge keeps records with distinct IDs or dates, uses the latest `updatedAt` for the same record, and records log/task deletions so they propagate. If two devices sync at the same moment, revision checks reject the stale write and ask the user to sync again. A later edit wins when two devices edit the same record; use Sync now before switching devices to reduce stale edits.

## Configure Supabase once

1. Create a Supabase project and copy its project URL and **publishable** key. Never put a `service_role` key in this PWA.
2. Run [`../supabase/migrations/202611220001_cadence_snapshots.sql`](../supabase/migrations/202611220001_cadence_snapshots.sql) in the project's SQL Editor. The table is private to the signed-in user through row-level security.
3. In Authentication → Email templates, make the sign-in email contain `{{ .Token }}` so Supabase sends a six-digit code instead of only a link.
4. For testing, Supabase's built-in email sender is limited to addresses on the project team. Configure a custom SMTP provider before using other recipient addresses regularly.
5. Copy `.env.example` to `.env.local` and fill in `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. Restart Vite after editing environment variables.

The first device can set up its areas and habits, sign in from Manage → Account & sync, and press **Sync now**. On a second device, open the same deployed Cadence URL, choose **Sign in to sync** on the welcome screen, verify the code, and the existing account data will load. Later updates move only when Sync now is pressed.

## Deploy and install on iPhone

Cadence is a static Vite PWA. A static host such as Cloudflare Pages can build it with `npm run build` and publish the `dist` directory. Add the same two Supabase environment variables in the host's build settings, then use the stable HTTPS URL on both devices. A Git-connected deployment rebuilds when the connected branch is updated; the repository must first be pushed to GitHub or GitLab.

On iPhone, open that HTTPS URL in Safari, tap Share → Add to Home Screen, then launch Cadence from its icon. Sign in to the same account on both devices and use **Sync now** when you want to transfer changes. Local data stays available on each device if the network is unavailable.

## Conflict behavior

Cadence merges different habit logs instead of replacing a device's complete dataset. For conflicting edits to the same area, habit, note, or habit/date log, the record with the later update timestamp is kept. A deleted log or tracking task is represented by a sync tombstone so it does not reappear on the other device. Settings are intentionally not synced.

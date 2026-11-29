# One-time migration from an older Cadence account

This guide is only for someone who used the earlier Supabase account snapshot feature. New Cadence installs do not need an account, Supabase project, or server configuration.

## Before you start

- Keep using the same browser profile that contains your current Cadence IndexedDB data.
- The original Supabase project must still be available. The app owner must provide its project URL and publishable key to the migration build; a service-role key is not used.
- Have access to the email address used with the old account.
- Choose a passphrase with at least 10 characters and store it somewhere safe. Cadence cannot recover a forgotten passphrase.

## Migrate the old snapshot

1. Start the app with the old project's `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` configured in the local build environment.
2. Open **Manage → Existing account data**. Sign in to the old account if the app does not already show it.
3. Enter and confirm a backup passphrase, then choose **Load account data and download backup**.
4. Let the app read the account snapshot and merge it into local records. The migration never writes to the old Supabase account. Save the downloaded `cadence-account-migration-*.cadence` file somewhere safe.
5. Open **Manage → Vault backup and transfer** to create another backup or transfer the vault to another device.

The migration action runs only when you request it. It reads from Supabase, merges the snapshot on this device, then produces an encrypted backup. It never changes the remote snapshot and does not turn on automatic sync or Realtime. If the old account or project is unavailable, the app leaves local IndexedDB records in place; export those records from **Vault backup and transfer** instead. Remote-only changes cannot be recovered without access to the old snapshot.

## Fresh checkout

The app runs without these environment variables. Do not add credentials to the repository. `.env.example` contains placeholders only; a new user can follow the standard [local development](../README.md#run-locally) instructions without any Supabase configuration.

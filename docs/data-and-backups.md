# Your Cadence data

## First use

Cadence creates a local vault on this device. Choose or add areas, optionally add habits, and continue to Today. You can begin with plain tasks and create habits later. You do not need an account. **Explore sample data** opens a clearly labeled example workspace. Choose **Start my vault** to discard the sample records and return to blank setup. Today can be viewed as a vertical List, horizontally scrolling Cards, or a one-area-at-a-time Deck; choose the default in Manage.

## Where data lives

The active vault is stored in this browser or app's IndexedDB on this device. It works offline after the app has loaded. Browser site-data clearing, app removal, device loss or storage failure can remove the local vault. Cadence requests persistent browser storage where supported, but this is not a backup and cannot guarantee retention. A vault file is the recovery copy.

## Create and restore an encrypted backup

1. Open **Manage → Vault backup and transfer**.
2. Enter a passphrase of at least 10 characters and confirm it. Use a passphrase you can keep safe; Cadence cannot recover a forgotten passphrase.
3. Choose **Create encrypted backup** and save the `.cadence` file somewhere separate from this device, such as Files or a storage location you control.
4. To restore, choose the file, enter its passphrase, and review the import.

A file with the same vault identity merges distinct records. If the same record changed on both copies, choose which version to keep for each conflict. Cadence asks you to download a backup of the current vault before applying an import. Save that backup before continuing. A file from a different vault is rejected unless you explicitly choose to replace this device's vault.

Enabled reminder definitions are included in the encrypted file. On iPhone, Cadence restores their local schedules only if notification permission was already granted. It does not request permission during restore or app startup; open Manage and enable a reminder to request permission.

## Move data between devices

Create a backup on the source device, then use AirDrop, Files, or another transfer method you choose to move the file. Import it on the destination device with the passphrase. For regular use on both devices, transfer updated backup files manually; they do not synchronize automatically.

## Legacy accounts

If you used an older Cadence account-based build, use the one-time **Existing account data** migration in Manage. It imports the old snapshot and produces an encrypted backup. See [legacy account migration](./legacy-account-migration.md).

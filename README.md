# Cadence

A local-first daily tracker built with React, TypeScript, IndexedDB, and daisyUI.

## Run locally

```sh
npm install
npm run dev
```

Open the localhost URL printed by Vite on your laptop. For an iPhone preview on the same Wi-Fi, open the laptop's local network address and Vite port in Safari. That is useful for layout review; install and offline PWA behavior should be checked on an HTTPS preview deployment.

The habit tracker saves locally in IndexedDB and works offline. Cadence has no required account or routine cloud sync. Existing users with an older Supabase snapshot can use the one-time, read-only account migration in Manage to merge it onto this device and download an encrypted backup; see [`docs/legacy-account-migration.md`](./docs/legacy-account-migration.md). Use **Manage → Vault backup and transfer** for ongoing passphrase-encrypted `.cadence` backups and manual transfer. Same-vault files merge distinct records and let you review conflicts. A different vault requires explicit replacement, gated by a backup of current data.

The app uses IndexedDB database `cadence-habits` and upgrades its schema in place. It does not clear the database on startup.

First-run setup is blank by default and offers a clearly labeled sample workspace. Today supports List, Cards and Deck area layouts; List is the default.

### Preview the phone layout on a laptop

Run `npm run dev`, open the local URL in Chrome, then open DevTools and enable **Device Toolbar**. Pick an iPhone preset or set the viewport to 390 px wide and reload. This is a developer preview only; it does not add a product mode. Check safe-area spacing, offline behavior and installed-PWA behavior on a real iPhone before release.

See [`PRODUCT.md`](./PRODUCT.md), [`GLOSSARY.md`](./GLOSSARY.md), [`docs/architecture.md`](./docs/architecture.md), and [`docs/rebuild-audit.md`](./docs/rebuild-audit.md) for product rules, data flow and the migration plan. `DESIGN.md` records the visual direction.

User guides: [`docs/data-and-backups.md`](./docs/data-and-backups.md) and [`docs/ios-installation.md`](./docs/ios-installation.md).

## iOS build

The native iOS project is in `ios/`. From a Mac with Xcode installed, run `npm run ios:sync`, then `npm run ios:open` to choose a signing team and run on a device. `npm run ios:run` builds, syncs, and launches on a selected device or simulator. See [`docs/development.md`](./docs/development.md) and [`docs/ios-installation.md`](./docs/ios-installation.md) for fresh-checkout and private installation instructions.

# Cadence

A local-first daily tracker built with React, TypeScript, IndexedDB, and daisyUI.

## Run locally

```sh
npm install
npm run dev
```

Open the localhost URL printed by Vite on your laptop. For an iPhone preview on the same Wi-Fi, open the laptop's local network address and Vite port in Safari. That is useful for layout review; install and offline PWA behavior should be checked on an HTTPS preview deployment.

The habit tracker saves locally in IndexedDB and works offline. Optional account sync is retained temporarily for existing users; it requires a Supabase project. See [`docs/sync-setup.md`](./docs/sync-setup.md). Use **Manage → Vault backup and transfer** to create a passphrase-encrypted `.cadence` backup. Same-vault files merge distinct records and let you review conflicts. A different vault requires the explicit replace option, which is gated by downloading a backup of the current data first.

The app uses IndexedDB database `cadence-habits` and upgrades its schema in place. It does not clear the database on startup.

### Preview the phone layout on a laptop

Run `npm run dev`, open the local URL in Chrome, then open DevTools and enable **Device Toolbar**. Pick an iPhone preset or set the viewport to 390 px wide and reload. This is a developer preview only; it does not add a product mode. Check safe-area spacing, offline behavior and installed-PWA behavior on a real iPhone before release.

See [`PRODUCT.md`](./PRODUCT.md), [`GLOSSARY.md`](./GLOSSARY.md), [`docs/architecture.md`](./docs/architecture.md), and [`docs/rebuild-audit.md`](./docs/rebuild-audit.md) for product rules, data flow and the migration plan. `DESIGN.md` records the visual direction.

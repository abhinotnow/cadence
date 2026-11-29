# Cadence

A local-first daily tracker built with React, TypeScript, IndexedDB, and daisyUI.

## Run locally

```sh
npm install
npm run dev
```

Open the localhost URL printed by Vite on your laptop. For an iPhone preview on the same Wi-Fi, open the laptop's local network address and Vite port in Safari. That is useful for layout review; install and offline PWA behavior should be checked on an HTTPS preview deployment.

The habit tracker saves locally in IndexedDB and works offline. Optional account sync merges the local records with a private cloud snapshot when you press **Sync now**. It uses Supabase Auth and a per-user row protected with Postgres Row Level Security. Theme preferences stay on each device. Sync requires a Supabase project; see [`docs/sync-setup.md`](./docs/sync-setup.md). Backup/export is not implemented yet.

The habit-based tracker uses a fresh local database; the previous `cadence-local` database is left untouched and is not read by this version.

See [`PRODUCT.md`](./PRODUCT.md), [`GLOSSARY.md`](./GLOSSARY.md), and [`docs/architecture.md`](./docs/architecture.md) for the product model and data flow. `DESIGN.md` records the visual direction.

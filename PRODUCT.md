# Product

## Platform and purpose

Cadence is a local-first daily tracker for one person using an iPhone and laptop. The shared React app runs as a PWA; a Capacitor iOS wrapper adds native haptics and local notifications. IndexedDB is the working data store on each device. There is no account requirement or routine cloud sync.

Cadence helps people record habits across areas of life and inspect their records over time. It keeps logging quick and private, describes missed or unscheduled days without treating them as failure, and never combines unlike habits into a life score.

## Product model

- **Area:** a broad part of life used to group habits and tasks.
- **Habit:** a reusable done/not-done or numeric tracker with an optional schedule, target and note.
- **Tracking task:** a dated Today item. It may link to a habit; a plain task stays out of Metrics.
- **Habit log:** a dated habit-level record, entered directly or through a completed linked task.
- **Reminder:** an optional daily local notification in the native iPhone app. Reminders do not create tasks or habit logs.
- **Vault:** the per-device IndexedDB records plus a stable identity. Encrypted `.cadence` files are user-directed backups and transfer snapshots, not live sync.

## Product rules

- Setup starts blank, suggests areas, and lets habit setup be skipped. A clearly labeled sample workspace is available from first-run setup; leaving it discards those sample records and returns to a blank vault.
- Today supports List, Cards, and Deck area layouts. Each view operates on the same task records; List is the default and the preferred layout is saved locally.
- Tasks can exist without a habit and never affect Metrics. Habit-linked tasks contribute to that habit's daily record.
- Rhythm is a percentage based on scheduled habit days. Streaks, streak-loss warnings, milestones, widgets and an overall life score are out of scope.
- Data stays on the device unless the user exports a vault file or explicitly migrates an older Supabase account snapshot. There is no automatic background sync.
- Same-vault imports merge distinct records and present conflicts for review. A different vault can only replace after the current vault backup download step.
- A legacy Supabase account can be used once to bring old records onto the device and produce an encrypted backup; it is not the current storage architecture.
- Browser vibration is best effort. Native haptics and opt-in local notifications are available in the iOS wrapper. Web browsers do not request notification permission for Cadence reminders.

## Visual direction

V3 is the visual reference. V2 informs interactions and motion where it fits these product rules. The PWA is phone-first, with desktop support. A developer can preview the phone layout through Chrome DevTools Device Toolbar; that preview is not a product mode.

See [DESIGN.md](./DESIGN.md), [GLOSSARY.md](./GLOSSARY.md), and [docs/architecture.md](./docs/architecture.md).

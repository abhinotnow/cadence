# Design system

## Product surface

Cadence is a private, local-first daily tracker used on iPhone and laptop. Today is the primary working screen; Metrics and Manage stay within one shared navigation system. The PWA is the web product, and Capacitor adds native iPhone feedback and reminders.

## Visual direction

- **Reference:** V3 (`docs/Cadence v3.html`) sets screen composition, typography, color, and materials. V2 is used for interaction and motion only where it agrees with product rules.
- **Character:** a tactile daily planner with pixel lettering, warm paper, bold ink outlines, compact pixel labels, and a single bright orange action color.
- **Typography:** Pixelify Sans for interface copy and Silkscreen for short labels, dates, navigation, and metadata. Keep longer help text readable and avoid all-caps paragraphs.
- **Materials:** flat paper surfaces with square corners and crisp 2px outlines. No gradients, glass, soft shadows, stacked generic cards, or ornamental illustration.
- **Motion:** quick stepped feedback for completion and selection. Motion confirms an action; it never delays input. Respect `prefers-reduced-motion` and the user's motion setting.

## Layout

- **iPhone:** a single full-width working surface with safe-area spacing, date controls at the top, scrolling content, and a reachable bottom dock. Keep touch targets at least 44px where practical.
- **Laptop:** a fixed navigation rail and centered working column. Keep the same type, ink, paper, control, and grouping language as the phone view.
- **Today:** show the selected date, a compact completion summary, and active areas. Area groups use a strong heading strip and a flat task list. Log and Task stay available at each area. Never show empty scheduled habits as failed rows.
- **Day entries:** tasks remain one row each, with optional linked habits shown as secondary context. Plain tasks never appear in Metrics.
- **Metrics:** start with area and habit summaries, then show one selected habit's Rhythm, target context, trend or calendar, and dated history. Never combine unlike measures into a life score. No streaks or milestones.
- **Manage:** keep area and habit editing, appearance, reminders, and vault controls in clearly separated, scannable sections.
- **Setup:** two short steps, suggested or custom areas first, optional habits second. No preselected areas, invented habits, or account gate. The next action remains visible on iPhone.

## Colors

`src/index.css` defines the Cadence themes and accent choices.

| Token | Light | Dark | Use |
|---|---|---|---|
| `base-100` | `#efe8d8` | `#1c1b19` | Main paper surface |
| `base-200` | `#f7f2e6` | `#26241f` | Rows and raised paper |
| `base-300` | `#bdb4a0` | `#4a463d` | Separators and quiet outlines |
| `base-content` | `#1c1b19` | `#efe8d8` | Primary ink |
| `primary` | `#ff5b2e` | `#ff5b2e` | Main actions and logged marks |

Orange is the default accent. Blue, lavender, rose, teal, and sand remain user-selectable accents. Area marks stay distinct from the global accent. Use semantic colors only for real success, warning, or error states.

## Interaction rules

- A selected date is shown explicitly; future dates cannot be selected.
- Direct habit logging allows one entry per date. Each completed tracking task is an individual dated record. Numeric task values and direct values contribute to the same daily total.
- Rhythm measures logged scheduled days for the selected habit. Weekly schedules use planned-log counts. Unscheduled days are never presented as failure.
- A numeric log below target remains valid. Metrics separately show its value and target status.
- Past logs can be added, edited, or deleted from their date view. Renamed areas and habits use their current names in history; archived records remain available.
- Setup can finish with no areas or habits. Sample data is opt-in and clearly labeled.
- Theme follows the saved choice; new vaults start with the V3 light palette. Users can choose light, dark, or system appearance and a global accent.
- Keep visible keyboard focus, pressed and disabled states, contrast in both themes, and touch targets usable on compact iPhone screens.

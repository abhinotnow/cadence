# Design system

## Product surface

Cadence is a quiet utility for recording habits at the end of the day and reviewing their history. Today is the primary working screen. Metrics and Manage remain directly reachable from shared navigation. The PWA is designed phone-first for iPhone, with a comfortable laptop layout.

## Visual character

- **Mode:** Operate.
- **World:** Quiet utility. Hevy informs organization, notes, and per-item history, not the visual language.
- **Palette:** Neutral charcoal dark surfaces and a soft neutral light theme. Blue is the default global accent; users can choose from a small set of muted pastel accents. Area colors remain their own stable visual key.
- **Typography:** Native system sans-serif for a familiar, readable interface. Numeric summaries use tabular figures and clear units.
- **Materials:** Flat surfaces, thin separators, modest corner radii, and no decorative effects.
- **Signature move:** A compact area mark and name connect Today, setup, and Metrics. Measurement values and labels carry the information; color is secondary.

## Layout

- **Laptop:** fixed narrow left navigation, slim top status bar, and a centered content column.
- **iPhone:** compact top bar, full-width working content, and a safe-area-aware bottom dock.
- **Today:** show the selected date accurately. Use “Today” only for the current date; past dates use their weekday/date. Always show active areas, including empty ones. Do not fill Today with unsatisfied schedule rows. A habit appears only when a task is added for it or it is logged directly. Area groups start open and can be collapsed independently; keep Add Task and Log near each area.
- **Day entries:** render a flat checklist inside each area. A task is one row with a checkbox and optional name; show its linked habit as secondary context when the task name differs. Never nest the habit as a visible parent around its task. Numeric task check-off opens its value entry. Direct habit logs remain separate rows.
- **Metrics:** begin with an area overview listing individual habit summaries. Selecting a habit opens its value, target, logging consistency, trend or calendar view, and dated history. Use one measure per chart; do not combine unlike units into a score. Calendar marks show actual logs and never imply failure.
- Prefer horizontal rules and indentation to nested cards. Use a card only when it clarifies a distinct, actionable group.

## Colors

`src/index.css` is the source of truth for the implemented daisyUI 5 themes. Keep the page neutral and let the user-selected accent carry emphasis.

| Token | Dark | Light | Use |
|---|---|---|---|
| `base-100` | `#15171a` | `#f6f6f4` | Main page and row surfaces |
| `base-200` | `#1c1f23` | `#eeeeeb` | Subtle grouped surfaces and panels |
| `base-300` | `#292d32` | `#deded9` | Stronger neutral separation |
| `base-content` | `#e7e9ec` | `#25272a` | Primary text and icons |
| `primary` | `#a9c6ed` | `#a9c6ed` | Default blue accent and logged marks |

Accent choices are blue (`#a9c6ed`), lavender (`#c6b6dc`), rose (`#e0b5b2`), teal (`#a8d1c9`), and sand (`#dfc49e`). Keep `primary-content` paired with each accent. Area markers use their own muted sage, blue, sand, rose, violet, or teal values; they remain independent of the global accent. Semantic success, warning, and error colors indicate actual status only. Never use color alone to communicate a habit state.

## Typography

- Use the platform sans-serif stack: `-apple-system`, `BlinkMacSystemFont`, and `Segoe UI`. Do not introduce a display font for this utility interface.
- Keep a clear scale: page title about 28–33px, section headings 18–19px, body and habit names 14–16px, supporting labels 12–13px. Dense chart axes may be smaller when the date/value is also available through an accessible label and selected readout.
- Use regular or medium weights. Reserve heavier weights for values, selected states, and short labels.
- Use tabular numerals for counts and measurements. Always display units beside numeric values.
- Secondary text must remain legible in both themes. Avoid using the quietest text token for essential instructions or state.

## Components

- Use daisyUI 5 buttons, selects, inputs, textareas, checkboxes, tabs, and theme tokens. Prefer semantic `base-*`, `primary`, and state colors so the light/dark themes and accent choices stay coherent.
- Today is a sectioned register: date controls, area disclosures, habit rows, and an optional area note. Area headings collapse their own content; the Log and Task actions remain visible.
- Today offers three saved layouts: List for all areas in a vertical flow, Cards for a horizontally scrolling area carousel, and Deck for moving through one area at a time. All layouts use the same date and records.
- Keep task names and completion details in the selected day's record. Metrics show daily habit totals and consistency, never separate task series.
- Metrics follows area → habit → detail. Use separate sections for summaries, selected-habit detail, visualization, and log history. The Trend / Calendar switch changes only the visualization. Every plotted or calendar point can be inspected and linked to its day.
- Use flat list surfaces, whitespace, and thin separators as the default grouping. A bordered panel is reserved for a distinct action or focused input. Avoid generic nested cards and decorative shadows.
- Touch controls should be comfortably tappable on iPhone (aim for 44px where the layout permits), retain visible keyboard focus, and provide a pressed state. Respect `prefers-reduced-motion`.

## Interaction states

- A selected date is shown explicitly; future dates cannot be selected.
- Direct habit logging allows one entry per date. Each completed tracking task is an individual dated record. Numeric daily totals sum task values and the optional direct value; target status applies to this sum.
- Metrics count distinct logged days for consistency, even when multiple tasks were completed on one date. Charts show numeric daily totals.
- Metrics use the habit schedule to calculate expected days; Today does not show empty scheduled habits as **Not logged** rows.
- A numeric log below target remains a valid log. Metrics separately show the recorded value and whether it meets the target.
- Past logs can be added, edited, or deleted from their date view.
- Weekly-frequency habits show progress such as `2 of 3` and are not assigned individual missed days.
- Optional habit notes and log notes remain distinct.
- Renamed habits and areas use their current names in historical views; archived items remain available for historical context.
- Setup offers suggested areas and custom areas; it does not create habits without the user's choice. Adding habits during setup is optional and skippable.
- Theme defaults to the system preference. Users can override light/dark and choose a global accent color in Settings.

## Responsive behavior

At narrow widths, navigation moves to the bottom dock, section controls remain reachable, metrics can scroll horizontally only when the visualization requires it, and forms wrap without clipping. Controls retain visible keyboard focus and reduced-motion behavior. Keep the daily log action reachable without forcing a wide desktop-style table onto the phone.

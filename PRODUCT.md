# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

React + TypeScript, mobile-first PWA, IndexedDB as the local source of truth, Supabase Auth/Postgres for optional manual sync, and static HTTPS hosting.

## Users

A single person using the tracker primarily on iPhone and also on a laptop.

## Product Purpose

Help the owner record how consistently they follow habits across areas of life, then inspect those records over time. Logging should be quick, private, and useful without AI.

## Positioning

A quiet, flexible habit tracker organized around the user's areas of life. It shows what was logged and how measurements changed without turning missed days into failure or combining unlike habits into a score.

## Operating Context

The owner uses dedicated tools such as Hevy for detailed workout tracking. Cadence may record a simple habit such as “Workout” or “Mobility” and its optional duration or note, but it does not replace Hevy's exercise, set, and performance tracking. Hevy informs functional organization and useful history views, not Cadence's visual style.

## Product Model

- **Areas** group habits, for example Fitness, Study, and Personal. Users choose suggested areas or create their own; setup does not silently create habits.
- A **habit** is a reusable definition with one tracking mode: done/not done or a numeric value with a unit. It may have an optional target (minimum or range), schedule, and note.
- Once a habit has a log, its tracking mode and unit stay fixed so its history remains comparable. Create a new habit to start a history with a different measure; renaming keeps the existing history.
- A **tracking task** is a dated item linked to a habit. Its custom name is optional; without one it uses the habit name. A habit may have multiple tasks on one day, and the same habit may also be logged directly. Tasks structure the day's list; they are not general reminders.
- Today shows areas without scheduled habit placeholders. A habit appears for a date when a task is added for it or it is logged directly. Completed tasks remain visible by name when revisiting that day, as a record of what the user did.
- Completing a check task records it as done. Completing a task linked to a numeric habit asks for its amount and optional note. A task is displayed as one flat checklist row in its area, with its habit shown only as secondary context. Tasks contribute to habit-level daily history; metrics present the habit's daily result rather than separate task series.
- A **direct log** is a habit-level entry made without creating a task. There can be one direct log per habit per date. For numeric habits, the daily total is the direct value plus completed task values; target attainment applies to this daily total. Partial values remain valid even when below target.
- Logging consistency counts distinct dates, not the number of tasks completed. Multiple tasks under one habit on one day count as one logged habit day.

## Capabilities and Constraints

- Setup lets the user select suggested areas or create custom areas, then optionally add habits. Habit setup can be skipped. No habits are prefilled.
- Habit schedules are: every day, selected days, a number of times per week, or no schedule. Daily and selected-day schedules create expected occurrences. A weekly frequency is a flexible quota (for example, 2 of 3), not a set of missed days. Unscheduled habits have no consistency denominator.
- Expected dates are derived from the habit's schedule and start date; no negative or “missed” log is stored. A logged value below target is still logged, while target attainment is reported separately.
- Users can inspect past dates and add, edit, or delete a habit log for that date. Renaming a habit or area updates its displayed historical context; archiving preserves records.
- Optional notes can be attached to a habit definition and to an individual log. Area-day notes remain available for date-specific context.
- Metrics are organized by area, then habit. They show habit-level dated values, target attainment, logging consistency, period trends, and record history. Multiple completed tasks on a date count as one logged habit day; numeric values combine into that day's total. Task names stay in the daily record and are not separate metrics. Area summaries list habits separately; unlike units are never collapsed into one score.
- Metrics support weekly, monthly, yearly, and longer-term inspection. A heatmap or period summary must identify which habit and measure it represents.
- Goals, milestones, AI reviews, and broad productivity assessment are outside the initial scope. Habit targets describe the measure being tracked; they are not a life-goal system.
- The app works offline and saves data locally. Optional sign-in and manual two-way sync merge data across the owner's devices when they choose **Sync now**. Device appearance preferences remain local.
- Light and dark themes are supported. Follow the device preference by default and allow an in-app override. Dark surfaces are neutral charcoal; blue is the default global accent, with a small pastel accent palette as a setting. Area colors remain independent of the global accent.
- Ordinary to-do reminders are outside Cadence's tracking flow. Every tracking task belongs to a habit; each completion is retained in the day view and contributes to that habit's daily metrics.

## Brand Commitments

The interface should feel like quiet utility: minimal, clear, and focused on daily records. Preserve neutral surfaces, restrained area colors, legible data, and direct controls. Borrow organizational clarity and per-item history from Hevy, not its visual style. Remove decorative or generic copy that does not help a user act or understand a record.

## Evidence on Hand

The product and learning blueprint is in `product_learning_blueprint.md`. The first app implementation is in `src/`, and its visual system is documented in `DESIGN.md`. No personal production data has been supplied.

## Product Principles

- Make end-of-day recording and review useful before adding AI.
- Keep the habit definition, named task, and dated task completion distinct. Direct logs remain a separate habit-level action.
- Allow multiple task records per habit/day. Numeric daily totals sum direct and task values; compare targets against that daily total.
- Show schedule, recorded value, and target attainment as separate facts.
- Do not label an unlogged day a failure or calculate an overall life score.
- Preserve user control through local data, exportability, and explicit sync.
- Introduce features in stages and explain significant engineering decisions.

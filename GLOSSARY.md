# Cadence glossary

Use these terms consistently in product copy, code, and design discussions.

## Core records

**Area**  
A broad part of life used to group habits, such as Fitness, Study, or Personal.

**Habit**  
A reusable tracker definition in an area. A habit has one tracking mode, an optional schedule, an optional target, and a history of dated logs. Its measure stays fixed after the first log; create a new habit for a different measure. Examples include Water, Sleep, and Mobility.

**Tracking mode**  
How a habit is recorded: **done/not done**, or a **numeric value with a unit** such as litres, hours, minutes, or pages. Each habit uses one mode so its history has a clear meaning.

**Target**  
An optional reference value for a numeric habit. The initial supported forms are a minimum or a range. A target is not a life goal or milestone.

**Schedule**  
When a habit is expected: every day, selected days, a weekly frequency, or no schedule. A weekly frequency is a flexible quota rather than a set of expected weekdays.

**Habit log**  
A habit-level direct entry for a date, with an optional note. Numeric habits allow one direct entry per date. Completed task values are stored separately and added to the direct value to calculate that day's total.

**Tracking task**  
A dated item that may be linked to a habit. A plain task is allowed and stays out of Metrics. A habit can have multiple linked tasks on the same date. Completing a linked task records its done state or numeric value and optional note. Its name remains in that day's record.

**Plain task**
A dated task with no habit link. It appears in Today and never affects habit metrics.

**Reminder**
An optional daily local notification in the native iPhone app. It is separate from tasks and habit logs. The browser version cannot reliably schedule it.

**Vault**
The local records stored in IndexedDB on one device, identified by a stable vault ID. An encrypted `.cadence` file is a manual backup or transfer snapshot, not live sync.

**Sample workspace**
An opt-in, clearly labeled example dataset available during first-run setup. It can only be created in an empty vault; leaving it discards the sample records and returns to blank setup.

**Direct log**  
A habit-level way to record a habit without creating a tracking task.

**Logging consistency**  
Whether a habit has at least one direct log or completed task on expected dates, or progress toward a flexible weekly frequency. Multiple entries for one habit on one date count as one logged day. Unscheduled habits have no expected-date denominator. Metrics show habit-level results, not separate task series.

**Target attainment**  
Whether a numeric day's combined total meets the habit's optional minimum or range. This is distinct from whether the user logged a value.

**Habit note**  
Optional reference text attached to a habit definition.

**Log note**  
Optional context attached to one dated habit log.

**Area-day note**  
Reflection or context attached to one area on one date.

## Language to avoid

- Use **habit log** or **log** instead of the ambiguous “activity entry.”
- Use **tracking task** for dated Today items, whether or not they link to a habit. Do not call a task a reminder.
- Use **Not logged** for a scheduled date without a record. Do not store or label it as a failure.
- Keep **logging consistency** and **target attainment** separate.
- Use **area** and **habit** in the product model; “activity” may describe what happened in plain language, but is not a separate reusable record type.

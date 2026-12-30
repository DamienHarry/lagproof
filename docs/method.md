# How LagProof finds a contradiction

[Project](../README.md) · [中文](../README.zh-CN.md) · [Run the checks](automation.md) · [Reference join](replay.sql)

## Fix the decision, move the cutoff

An event has an entity and a decision instant `t`. Each version has an effective time `e` and an availability time `a`. At delay `d`, admit the same entity when `e ≤ t` and `a ≤ t + d`. Choose the greatest pair `(e, a)` in that order. If nothing qualifies, the result is a missing match. Equal pairs for an entity are an input error.

The model assumes durable versions and no retractions, expiry, forward fill beyond the available history or tolerance window. The chosen delay is relative to each event, so an overnight batch with one shared wall-clock cutoff is a different question. A source can describe when a correction was effective and when it was recorded without establishing when a downstream service received it. Use the actual downstream availability column when that is the question.

## Derive the windows

For one event, restrict to versions effective by that decision. A saved revision starts winning when it is available, unless it has already been superseded. It stops winning at the earliest release of any version with greater priority. Therefore its only possible delay interval has these edges.

- The start is the larger of zero and the revision's availability minus the decision time.
- The exclusive end is the earliest availability among higher-priority versions minus the decision time. With no such version, the interval is unbounded.
- If the end is no later than the start, there is no feasible delay. An ID absent from the entity or effective only in the future is also impossible.

A missing match starts at zero and ends with the first release. The interval may be empty or unbounded. For saved values, merge adjacent equal results and retain all disjoint runs of the requested value. This is why a two-row explanation can fail for prices that later return to a previous value.

The input grid specifies which delays are allowed. For a half-open interval, round both edges **up** to the next grid point or leave an aligned edge unchanged. Discard empty intervals and merge touching ones. This transformation preserves membership at every allowed delay, including a release exactly at a cutoff. Switching the browser unit rounds the selected delay down to an allowed tick. The CLI rejects off-grid selections.

## Index the history once

The [replay code](../src/replay.js) sorts each entity's history by priority and processes decisions in time order. Insert every newly effective version into a stack of winners, ordered by availability. A new version outranks every previous version in this sweep. It removes the suffix with availability greater than or equal to its own. Those versions can never win for a subsequent decision at any cutoff. The remaining prefix wins before the new release. Append the new version as its last winner.

Each version enters once and can be removed once. The order of incoming file rows is irrelevant. A version links to its surviving predecessor, with additional links doubling the jump length. An event keeps a pointer to its own last eligible version, so later changes cannot alter that earlier snapshot. Binary lifting recovers the winner at a requested cutoff.

In value mode a second stack groups adjacent versions of equal amount. A per-value index locates the first relevant group by binary search. Repeated equal versions therefore require one run. The cost of reporting distinct matching runs is proportional to their number.

## Find every best delay

All membership changes occur at interval edges. Combine starts and ends at the same delay, sweep the sorted edges and record the number of active rows at each resulting interval. Because each row's windows are disjoint, a row contributes at most once.

The highest count is the maximum number of saved matches. If it equals the event count, all best windows are valid shared delays. Two neighbouring intervals with the same maximum can be merged even if the identities of the matching rows change. For example, all delays match exactly two rows in the [invoice example](../examples/values.csv).

## Construct a checkable conflict

A row with no windows is sufficient by itself. Otherwise, if each row has just one interval, pick the row with the latest start and the one with the earliest end. A conflict requires the former to start at or after the latter's end. These two rows are disjoint, including when the boundaries touch.

For a union of intervals, the [solver](../src/windows.js) builds a range-add tree over the sweep depths. It tentatively removes one row at a time in reverse file order.

1. If the remaining maximum is still below the remaining row count, discard that row. The rest are already inconsistent.
2. Otherwise restore the row and record a delay at which all the others match. The restored row must disagree there because the set with that row included was inconsistent.
3. Later deletions cannot invalidate that witness. The completed set is still inconsistent, and dropping any one member makes it consistent.

This gives an **inclusion-minimal** set. Different orders can give different sets. There may be a smaller conflict elsewhere. The exported SQL recomputes maximum depth and checks the witness for each removal. It assumes that each exported row has sorted, disjoint windows as produced by the solver. It does not authenticate edits to those windows.

## How much variation would be needed?

If every row can match on its own, allow different delays for different rows and seek the smallest inclusive band `[L, R]` touching at least one interval of every row. A best right endpoint can be chosen among window starts. Any later endpoint could be moved down until one chosen interval is first reached.

Sweep these candidate right endpoints. Add intervals as their starts pass the candidate. Count how many intervals of each row still intersect the band. While every row is covered, move the left endpoint rightward to the last allowed tick before the next excluded end. Record this width, then discard all windows ending there and continue. If the first end lies beyond the right endpoint, width zero is attainable. Both sweeps move forward. The earliest right endpoint breaks equal-width ties.

In the shipping example the last acceptable minute for the old quote is 119. The correction for the other quote appears at minute 180. Every other row has a match between those endpoints. This proves the 61-minute minimum on that grid. With millisecond steps the minimum is **3,600,001 ms**.

## Limits and costs

For `N` events, `M` versions and `K` reported input windows, indexing and solving take `O((N + M + K) log(N + M + K + 2))` time. Storage is `O(N + M log(M + 2) + K)`. A replay queries each event's revision chain and its own window list. No event-by-version Cartesian product is materialized.

- Each table allows 12 MiB, 100,000 data rows, 256 columns and one million cells including headers. Workbook expansion and XML have additional checks. Ordinary visible sheets must contain rectangular data starting at A1. Avoid workbooks using the 1904 calendar. See [notices](../THIRD_PARTY.md).
- IDs use at most 128 UTF-16 code units. Values use at most 256. Leading and trailing whitespace, control characters and direction overrides are rejected. IDs are compared exactly. There is no locale or Unicode normalization.
- ISO dates accept years 0001 through 9999, seconds, one to three optional fractional digits and an explicit zone within ±14 hours. Unknown `-00:00` offsets and leap seconds are rejected. Delays are nonnegative integer milliseconds. The largest selectable delay is 316,000,000,000,000 ms, beyond the span of all supported input dates.
- Decimal mode accepts an optional sign, 1–30 integer digits and an optional decimal point followed by 1–12 digits. Sums use scaled integers. A missing match never contributes a zero amount.
- Each audit permits at most 350,000 raw matching windows. SQL export permits 10,000 conflict rows and 10,000 conflict windows. Dense plots can combine subpixel runs for display. Open the event or export JSON for the exact windows.
- Hindsight uses only supplied revisions. Check the time policy and source completeness before drawing conclusions from an apparent discrepancy.

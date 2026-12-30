-- Reference join for SQLite 3.25+ and DuckDB.
-- Use integer UTC milliseconds. Choose events.number as a unique integer.
-- events(number, entity, decision_ms)
-- history(entity, effective_ms, available_ms, revision, amount)
-- ticks(delay_ms) with distinct nonnegative delays
-- Enforce unique (entity, effective_ms, available_ms) before this query.
-- The row number ranks versions per event and delay. Keep filters in ON
-- so an unmatched decision still has one result row with NULL fields.
-- This straightforward oracle is intended for small comparisons.
WITH candidates AS (
    SELECT e.number, t.delay_ms, h.revision, h.amount,
           ROW_NUMBER() OVER (
               PARTITION BY e.number, t.delay_ms
               ORDER BY h.effective_ms DESC, h.available_ms DESC
           ) AS preference
    FROM events e CROSS JOIN ticks t
    LEFT JOIN history h
      ON e.entity = h.entity
     AND h.effective_ms <= e.decision_ms
     AND h.available_ms <= e.decision_ms + t.delay_ms
)
SELECT delay_ms, number, revision, amount FROM candidates
WHERE preference = 1 ORDER BY delay_ms, number;

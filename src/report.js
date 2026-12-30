/* LagProof • MIT. Counts by default. Detail and SQL never interpolate IDs. */
"use strict";
const LagReport = (() => {
  const W = typeof module !== "undefined" && module.exports ? require("./windows.js") : LagWindows;
  const messages = {
    noLog: [
      "The selected check needs a saved revision or value column.",
      "这项检查需要已保存的版本或数值列。",
    ],
    noProof: ["Choose a conflicting replay before exporting its SQL.", "请选择有冲突的记录后再导出 SQL。"],
    large: [
      "The conflict exceeds 10,000 rows or windows. Use the JSON report.",
      "冲突超过 1 万行或区间。请使用 JSON 报告。",
    ],
  };
  class ReportError extends Error {
    constructor(code) {
      super(messages[code][0]);
      this.code = code;
    }
    local(zh) {
      return messages[this.code][Number(zh)];
    }
  }
  function check(model, state, requirement) {
    const p = model.solution;
    switch (requirement) {
      case "stable":
        return state.changed === 0 && state.sameValue === 0 && state.missing === state.never;
      case "common":
      case "current":
        if (!p) throw new ReportError("noLog");
        return requirement === "common" ? p.fits : state.matched === model.data.rows.length;
      default:
        throw new RangeError("Unknown check");
    }
  }
  function counts(model, state) {
    const { data, solution: p, step } = model;
    return {
      schema: "lagproof.counts.v1",
      mode: data.mode,
      decimal: data.numeric,
      gridMs: step,
      delayMs: state.lag,
      events: data.rows.length,
      revisions: data.history,
      saved: p
        ? {
            matched: state.matched,
            individuallyPossible: p.possible,
            maximumMatched: p.peak,
            bestWindows: p.best.length,
            common: p.fits,
            conflictRows: p.proof.length,
          }
        : null,
      hindsight: {
        missingAtReplay: state.missing,
        missingAtBoth: state.never,
        lateFirstMatch: state.missing - state.never,
        valueChanged: state.changed,
        revisionOnly: state.sameValue,
        stable: check(model, state, "stable"),
      },
    };
  }
  const windows = (list) => list.map(([a, b]) => [a, b === Infinity ? null : b]);
  function detail(model, state) {
    const { data, solution: p } = model;
    return {
      schema: "lagproof.report.v1",
      counts: counts(model, state),
      windowsUse: "milliseconds [start, end), null end means unbounded",
      bestWindows: p ? windows(p.best) : null,
      narrowestInclusiveBandMs: p?.band ?? null,
      conflict: p
        ? p.proof.map((c) => ({ eventRecord: data.rows[c.index].record, othersMatchAtMs: c.omitAt }))
        : null,
      pairedAmounts: state.amounts,
      records: data.rows.map((r, i) => ({
        eventRecord: r.record,
        atDelayHistoryRecord: state.selected[i]?.record ?? null,
        hindsightHistoryRecord: r.top?.record ?? null,
        ...(p
          ? {
              windows: windows(p.sets[i]),
              matched: W.contains(p.sets[i], state.lag),
              reason: r.reason ?? (!p.sets[i].length ? "offGrid" : null),
              inBandMs: p.band ? W.pick(p.sets[i], p.band.from, p.band.to) : null,
            }
          : {}),
      })),
    };
  }
  function proofSQL(model) {
    const { solution: p, step } = model;
    if (!p?.proof.length) throw new ReportError("noProof");
    if (p.proof.length > 10000 || p.proof.reduce((n, c) => n + p.sets[c.index].length, 0) > 10000)
      throw new ReportError("large");
    const rows = [],
      ranges = ["(0, 0, 0)"];
    for (const [i, c] of p.proof.entries()) {
      // All times are nonnegative integers produced by our interval solver.
      W.checkLag(c.omitAt, step);
      rows.push("(" + (i + 1) + ", " + c.omitAt + ")");
      for (const [a, b] of p.sets[c.index]) {
        W.checkLag(a, step);
        if (b !== Infinity) W.checkLag(b, step);
        ranges.push("(" + (i + 1) + ", " + a + ", " + (b === Infinity ? "NULL" : b) + ")");
      }
    }
    return [
      "-- LagProof 1   |   SQLite 3.25+ or DuckDB",
      "-- Anonymous aliases and relative times only. Durations can still be sensitive.",
      "-- This checks the window contradiction, not the source records or clocks.",
      "-- Delay grid in milliseconds = " + step + ". Windows include start and exclude stop.",
      "-- Each alias has disjoint windows. A NULL stop is open-ended.",
      "-- Alias zero is an ignored placeholder for an empty input.",
      "-- Expect impossible = 1 and necessary = 1 on every output row.",
      "WITH omissions(alias_id, omit_ms) AS (VALUES",
      "  " + rows.join(",\n  "),
      "), intervals_in(alias_id, lo, hi) AS (VALUES",
      "  " + ranges.join(",\n  "),
      "), edges(tick, delta) AS (",
      "  SELECT 0, 0",
      "  UNION ALL SELECT omit_ms, 0 FROM omissions",
      "  UNION ALL SELECT lo, 1 FROM intervals_in WHERE alias_id > 0",
      "  UNION ALL SELECT hi, -1 FROM intervals_in WHERE alias_id > 0 AND hi IS NOT NULL",
      "), at_tick AS (",
      "  SELECT tick, SUM(delta) AS net FROM edges GROUP BY tick",
      "), depths AS (",
      "  SELECT tick, SUM(net) OVER (ORDER BY tick ROWS UNBOUNDED PRECEDING) AS hits",
      "  FROM at_tick",
      "), totals AS (",
      "  SELECT (SELECT COUNT(*) FROM omissions) AS n, MAX(hits) AS peak FROM depths",
      ")",
      "SELECT o.alias_id, o.omit_ms AS replay_others_ms, t.n AS required, t.peak AS best,",
      "       CASE WHEN t.peak < t.n THEN 1 ELSE 0 END AS impossible,",
      "       CASE WHEN d.hits = t.n - 1 AND NOT EXISTS (",
      "         SELECT 1 FROM intervals_in i WHERE i.alias_id = o.alias_id",
      "           AND i.lo <= o.omit_ms AND (i.hi IS NULL OR o.omit_ms < i.hi)",
      "       ) THEN 1 ELSE 0 END AS necessary",
      "FROM omissions o JOIN depths d ON o.omit_ms = d.tick CROSS JOIN totals t",
      "ORDER BY o.alias_id;",
      "",
    ].join("\n");
  }
  return Object.freeze({ counts, detail, check, proofSQL, ReportError });
})();
if (typeof module !== "undefined" && module.exports) module.exports = LagReport;

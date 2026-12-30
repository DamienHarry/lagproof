/* LagProof • MIT. Half-open intervals in integer milliseconds. */
"use strict";
const LagWindows = (() => {
  const steps = Object.freeze([1, 1000, 60000, 3600000]);
  const maxLag = 316000000000000; // longer than the full supported input calendar

  function checkedStep(step) {
    if (!steps.includes(step)) throw new RangeError("Unsupported delay grid");
  }
  function checkLag(lag, step = 1) {
    checkedStep(step);
    if (!Number.isSafeInteger(lag) || lag < 0 || lag > maxLag || lag % step) {
      throw new RangeError("Delay must be a nonnegative multiple of the selected unit");
    }
  }
  function project(windows, step) {
    checkedStep(step);
    if (step === 1) return windows;
    const out = [];
    for (const [start, end] of windows) {
      // On a regular grid, x < end iff x < ceil_grid(end), even at a tie.
      const a = Math.ceil(start / step) * step,
        b = Math.ceil(end / step) * step;
      if (a >= b) continue;
      if (out.length && out.at(-1)[1] >= a) out.at(-1)[1] = b;
      else out.push([a, b]);
    }
    return out;
  }
  function find(windows, x) {
    let i = 0,
      j = windows.length;
    while (i < j) {
      const k = (i + j) >>> 1;
      if (windows[k][1] <= x) i = k + 1;
      else j = k;
    }
    return i;
  }
  function contains(windows, x) {
    const i = find(windows, x);
    return i < windows.length && windows[i][0] <= x;
  }
  // Given an inclusive interval which touches a row's feasible set, return
  // that row's earliest attainable delay in it.
  function pick(windows, from, to) {
    const i = find(windows, from);
    return i < windows.length && windows[i][0] <= to ? Math.max(windows[i][0], from) : null;
  }
  // Sweep all right endpoints of the candidate band, which can be chosen
  // among window starts. Track how far right the left edge can move before a
  // color (row) disappears. Both pointers advance monotonically.
  function narrowest(sets, step) {
    const byStart = [],
      n = sets.length;
    for (let i = 0; i < n; i++) for (const [a, b] of sets[i]) byStart.push({ a, b, i });
    const byEnd = byStart.slice().sort((x, y) => (x.b < y.b ? -1 : x.b > y.b ? 1 : 0));
    byStart.sort((x, y) => x.a - y.a);
    const counts = new Int32Array(n);
    let covered = 0,
      p = 0,
      q = 0,
      best = null;
    while (p < byStart.length) {
      const to = byStart[p].a;
      do {
        if (counts[byStart[p++].i]++ === 0) covered++;
      } while (p < byStart.length && byStart[p].a === to);
      while (covered === n) {
        const end = byEnd[q].b;
        if (end > to) return { from: to, to, width: 0 };
        const from = end - step,
          width = to - from;
        if (!best || width < best.width) best = { from, to, width };
        do {
          if (--counts[byEnd[q++].i] === 0) covered--;
        } while (q < byEnd.length && byEnd[q].b === end);
      }
    }
    return best;
  }

  // Range addition and maximum depth. Node maxima include the node's own
  // offset and exclude all ancestor offsets, so a descent never mutates state.
  function coverageTree(depths) {
    let size = 1;
    while (size < depths.length) size *= 2;
    const peak = new Int32Array(size * 2),
      lazy = new Int32Array(size);
    peak.fill(-1, size);
    peak.set(depths, size);
    for (let i = size - 1; i > 0; i--) peak[i] = Math.max(peak[i * 2], peak[i * 2 + 1]);
    function add(left, right, amount, node = 1, a = 0, b = size) {
      if (left <= a && b <= right) {
        peak[node] += amount;
        if (node < size) lazy[node] += amount;
        return;
      }
      const mid = (a + b) >>> 1;
      if (left < mid) add(left, right, amount, node * 2, a, mid);
      if (right > mid) add(left, right, amount, node * 2 + 1, mid, b);
      peak[node] = lazy[node] + Math.max(peak[node * 2], peak[node * 2 + 1]);
    }
    function firstMax() {
      let i = 1;
      while (i < size) i = peak[i * 2] >= peak[i * 2 + 1] ? i * 2 : i * 2 + 1;
      return i - size;
    }
    return { add, firstMax, max: () => peak[1] };
  }

  // A single empty set is conclusive. For intervals, latest start versus
  // earliest end gives a pair. Repeated values can instead require 3+ rows.
  function contradiction(sets, points, depths, index) {
    const empty = sets.findIndex((s) => !s.length);
    if (empty >= 0) return [{ index: empty, omitAt: 0 }];
    if (sets.every((s) => s.length === 1)) {
      let first = 0,
        last = 0;
      for (let i = 1; i < sets.length; i++) {
        if (sets[i][0][1] < sets[first][0][1]) first = i;
        if (sets[i][0][0] > sets[last][0][0]) last = i;
      }
      return [
        { index: first, omitAt: sets[last][0][0] },
        { index: last, omitAt: sets[first][0][0] },
      ];
    }
    const tree = coverageTree(depths);
    function change(row, sign) {
      for (const [a, b] of row) tree.add(index.get(a), b === Infinity ? points.length : index.get(b), sign);
    }
    // Delete a row if the others are still inconsistent. Otherwise its
    // removal exposes a delay that fits every remaining row. That witness
    // stays valid as more rows are removed. This proves inclusion minimality.
    let included = sets.length;
    const proof = [];
    for (let i = sets.length - 1; i >= 0; i--) {
      change(sets[i], -1);
      if (tree.max() === included - 1) {
        proof.push({ index: i, omitAt: points[tree.firstMax()] });
        change(sets[i], 1);
      } else included--;
    }
    return proof.reverse();
  }

  function solve(raw, step = 1) {
    checkedStep(step);
    if (!raw.length) throw new RangeError("No event rows");
    const sets = raw.map((row) => project(row, step));
    const change = new Map([[0, 0]]);
    let possible = 0,
      intervals = 0;
    function increment(t, delta) {
      change.set(t, (change.get(t) || 0) + delta);
    }
    for (const row of sets) {
      if (row.length) possible++;
      intervals += row.length;
      for (const [a, b] of row) {
        increment(a, 1);
        if (b !== Infinity) increment(b, -1);
      }
    }
    const points = Array.from(change.keys()).sort((a, b) => a - b);
    const depths = new Int32Array(points.length);
    let peak = 0,
      depth = 0;
    for (let i = 0; i < points.length; i++) {
      depth += change.get(points[i]);
      change.set(points[i], i);
      depths[i] = depth;
      if (depth > peak) peak = depth;
    }
    const best = [];
    for (let i = 0; i < points.length; i++)
      if (depths[i] === peak) {
        const to = points[i + 1] ?? Infinity;
        if (best.length && best.at(-1)[1] === points[i]) best.at(-1)[1] = to;
        else best.push([points[i], to]);
      }
    const fits = peak === sets.length;
    const proof = fits ? [] : contradiction(sets, points, depths, change);
    const band = fits
      ? { from: best[0][0], to: best[0][0], width: 0 }
      : possible === sets.length
        ? narrowest(sets, step)
        : null;
    return { sets, step, possible, peak, intervals, best, proof, band, fits, points, depths };
  }
  return Object.freeze({ steps, maxLag, checkLag, contains, pick, project, solve });
})();
if (typeof module !== "undefined" && module.exports) module.exports = LagWindows;

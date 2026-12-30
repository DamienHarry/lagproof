/* LagProof • MIT. Decision time limits effective dates. Delay moves only
   the knowledge cutoff. Each decision keeps a persistent revision stack. */
"use strict";
const LagReplay = (() => {
  const W = typeof module !== "undefined" && module.exports ? require("./windows.js") : LagWindows;
  const windowLimit = 350000;
  const fields = Object.freeze({
    events: ["event_id", "entity", "decision_at", "used_revision", "used_value"],
    history: ["entity", "effective_at", "available_at", "revision", "value"],
  });
  const messages = {
    events: ["Events", "事件表"],
    history: ["History", "历史表"],
    mapping: [
      "Check the column mapping. Assign a different column to each field.",
      "请检查字段映射。每个字段需要分配不同的列。",
    ],
    missing: ["Missing column", "缺少列"],
    both: [
      "Both saved columns are present. Choose revision or value explicitly.",
      "同时含有版本和数值两列，请指定按哪一列核对。",
    ],
    none: ["Add at least one event.", "请至少提供一条事件记录。"],
    timestamp: [
      "Use a real ISO date and time with Z or an offset, e.g. 2026-03-02T09:00:00Z. Store Excel times as text.",
      "时间须带时区，例如 2026-03-02T09:00:00Z。请将 Excel 时间保存为文本。",
    ],
    identifier: [
      "Use nonempty IDs up to 128 characters without outer spaces or control characters.",
      "标识须非空，不能有首尾空格或控制字符，最多 128 个字符。",
    ],
    value: [
      "Use nonempty values up to 256 characters without outer spaces or control characters.",
      "值须非空，不能有首尾空格或控制字符，最多 256 个字符。",
    ],
    decimal: [
      "Use a signed decimal with up to 30 integer and 12 fractional digits, or switch to text.",
      "请用最多 30 位整数和 12 位小数的十进制数，或切换为文本比较。",
    ],
    duplicate: ["Repeated event ID.", "事件编号重复。"],
    revision: ["Repeated revision for this entity.", "该对象的版本编号重复。"],
    tie: [
      "Two revisions for this entity share both timestamps. Resolve the tie upstream.",
      "该对象存在生效时间和可用时间都相同的版本。请在源数据中消除歧义。",
    ],
    limit: [
      "More than 350,000 match windows. Filter the events or use revision IDs.",
      "匹配区间超过 35 万个。请筛选事件，或按版本号核对。",
    ],
    options: ["Invalid comparison options.", "比较设置无效。"],
  };
  class ReplayError extends Error {
    constructor(code, side, record, field) {
      super(messages[code][0]);
      this.code = code;
      this.side = side;
      this.record = record;
      this.field = field;
      this.message = this.local(false);
    }
    local(zh) {
      const t = (key) => messages[key][Number(zh)];
      return [
        this.side && t(this.side),
        this.record && (zh ? "记录 " : "record ") + this.record,
        this.field,
        t(this.code),
      ]
        .filter(Boolean)
        .join(" · ");
    }
  }
  function fail(code, side, record, field) {
    throw new ReplayError(code, side, record, field);
  }
  function timestamp(source, side, record, field) {
    // Reject local times, calendar rollover, leap seconds, unknown -00:00
    // offsets, and precision loss. Compare instants, never timestamp text.
    const m =
      typeof source === "string" &&
      source.length <= 29 &&
      /^(\d{4})-(\d\d)-(\d\d)[T ]([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.(\d{1,3}))?(Z|[+-](?:0\d|1[0-3]):[0-5]\d|[+-]14:00)$/.exec(
        source,
      );
    if (!m || m[1] === "0000" || m[8] === "-00:00") fail("timestamp", side, record, field);
    const raw = source.slice(0, 10) + "T" + source.slice(11, 19) + "." + (m[7] || "").padEnd(3, "0") + "Z";
    const base = Date.parse(raw);
    if (!Number.isFinite(base) || new Date(base).toISOString() !== raw)
      fail("timestamp", side, record, field);
    const zone = m[8];
    const diff =
      zone === "Z"
        ? 0
        : (zone[0] === "+" ? 1 : -1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(4)));
    return base - diff * 60000;
  }
  function token(s, side, record, field, value = false) {
    if (
      typeof s !== "string" ||
      !s ||
      s.length > (value ? 256 : 128) ||
      s.trim() !== s ||
      /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(s)
    )
      fail(value ? "value" : "identifier", side, record, field);
    return s;
  }
  const scale = 1000000000000n;
  function decimal(s, side, record, field) {
    const m = typeof s === "string" && s.length <= 44 && /^([+-]?)(\d{1,30})(?:\.(\d{1,12}))?$/.exec(s);
    if (!m) fail("decimal", side, record, field);
    return (m[1] === "-" ? -1n : 1n) * (BigInt(m[2]) * scale + BigInt((m[3] || "").padEnd(12, "0")));
  }
  function format(n) {
    const sign = n < 0n ? "-" : "",
      x = n < 0n ? -n : n;
    const fraction = String(x % scale)
      .padStart(12, "0")
      .replace(/0+$/, "");
    return sign + String(x / scale) + (fraction ? "." + fraction : "");
  }
  function valueKey(s, numeric, side, record, field) {
    token(s, side, record, field, true);
    return numeric ? decimal(s, side, record, field) : s;
  }
  function object(x) {
    return !!x && typeof x === "object" && !Array.isArray(x);
  }
  function columns(events, history, { map = {}, mode = "auto", numeric = false } = {}) {
    if (!object(map) || Object.keys(map).some((key) => !Object.hasOwn(fields, key))) fail("mapping");
    if (!["auto", "revision", "value", "none"].includes(mode) || typeof numeric !== "boolean")
      fail("options");
    function mapped(side) {
      const item = Object.hasOwn(map, side) ? map[side] : {};
      if (
        !object(item) ||
        Object.keys(item).some((k) => !fields[side].includes(k) || typeof item[k] !== "string" || !item[k])
      )
        fail("mapping", side);
      return (k) => (Object.hasOwn(item, k) ? item[k] : k);
    }
    const getEvent = mapped("events"),
      getHistory = mapped("history");
    if (mode === "auto") {
      const rev = events.index.has(getEvent("used_revision"));
      const val = events.index.has(getEvent("used_value"));
      if (rev && val) fail("both", "events");
      mode = rev ? "revision" : val ? "value" : "none";
      // A misspelled explicit mapping must not silently turn off checking.
      for (const key of ["used_revision", "used_value"])
        if (map.events && Object.hasOwn(map.events, key) && !events.index.has(getEvent(key)))
          fail("missing", "events", 1, key);
    }
    const saved = mode === "none" ? null : "used_" + mode;
    function assign(side, table, resolve) {
      const idx = {},
        taken = new Set();
      for (const role of fields[side]) {
        if (role.startsWith("used_") && role !== saved) continue;
        const col = table.index.get(resolve(role));
        if (col === undefined) fail("missing", side, 1, role);
        if (taken.has(col)) fail("mapping", side, 1, role);
        taken.add(col);
        idx[role] = col;
      }
      return idx;
    }
    return {
      events: assign("events", events, getEvent),
      history: assign("history", history, getHistory),
      numeric,
      mode,
      saved,
    };
  }

  // A higher-priority revision supersedes all lower ones from its release.
  // Pop the old suffix it eclipses. The remaining stack has strictly
  // increasing release times. Parent jumps preserve earlier event snapshots.
  function insert(v, active, runs, byValue) {
    while (active.length && active.at(-1).available >= v.available) {
      const old = active.pop();
      if (runs && runs.at(-1).first === old) {
        byValue.get(old.key).pop();
        runs.pop();
      }
    }
    const prev = active.at(-1);
    const links = [];
    if (prev) {
      links.push(prev);
      for (let k = 0; links[k].up[k]; k++) links.push(links[k].up[k]);
    }
    Object.defineProperty(v, "up", { value: links });
    v.position = active.length;
    active.push(v);
    if (runs && (!prev || prev.key !== v.key)) {
      const run = { first: v, pos: runs.length };
      runs.push(run);
      if (!byValue.has(v.key)) byValue.set(v.key, []);
      byValue.get(v.key).push(run);
    }
  }
  // Return the selected revision and its immediate successor, if any.
  function locate(row, lag) {
    const cutoff = row.time + lag;
    let v = row.top;
    if (!v || v.available <= cutoff) return { now: v, next: null };
    for (let k = v.up.length - 1; k >= 0; k--) {
      const other = v.up[k];
      if (other && other.available > cutoff) v = other;
    }
    return { now: v.up[0] || null, next: v };
  }
  function winner(row, lag) {
    W.checkLag(lag);
    return locate(row, lag).now;
  }

  // Consecutive versions with the same value form one run. Only look up
  // runs of the saved value which intersect the nonnegative delay domain.
  function valueWindows(row, runs, byValue, room) {
    const list = byValue.get(row.key) || [];
    const until = (r) => runs[r.pos + 1]?.first.available ?? Infinity;
    let i = 0,
      j = list.length;
    while (i < j) {
      const mid = (i + j) >>> 1;
      if (until(list[mid]) <= row.time) i = mid + 1;
      else j = mid;
    }
    if (list.length - i > room) fail("limit", "events", row.record);
    const out = [];
    for (; i < list.length; i++) {
      const run = list[i];
      out.push([Math.max(0, run.first.available - row.time), until(run) - row.time]);
    }
    if (!out.length) row.reason = "absentValue";
    return out;
  }
  function windows(row, group, mode, active, runs, byValue, room) {
    const reject = (reason) => {
      row.reason = reason;
      return [];
    };
    if (mode === "none") return [];
    if (row.key === null) {
      const end = active.length ? active[0].available - row.time : Infinity;
      return end > 0 ? [[0, end]] : reject("neverBlank");
    }
    if (mode === "value") return valueWindows(row, runs, byValue, room);
    const saved = group.ids.get(row.key);
    if (!saved) return reject("unknown");
    row.requested = saved;
    if (saved.effective > row.time) return reject("future");
    if (active[saved.position] !== saved) {
      row.blocker = locate(row, Math.max(0, saved.available - row.time)).now;
      return reject("shadowed");
    }
    const end = (active[saved.position + 1]?.available ?? Infinity) - row.time;
    if (end <= 0) {
      row.blocker = locate(row, 0).now;
      return reject("expired");
    }
    return [[Math.max(0, saved.available - row.time), end]];
  }
  function prepare(events, history, options = {}) {
    const c = columns(events, history, options),
      e = c.events,
      h = c.history;
    if (!events.rows.length) fail("none", "events");
    const groups = new Map();
    function get(entity) {
      if (!groups.has(entity)) groups.set(entity, { history: [], events: [], ids: new Map() });
      return groups.get(entity);
    }
    for (const [i, r] of history.rows.entries()) {
      const record = i + 2;
      const entity = token(r[h.entity], "history", record, "entity");
      const id = token(r[h.revision], "history", record, "revision");
      const group = get(entity);
      if (group.ids.has(id)) fail("revision", "history", record, "revision");
      const effective = timestamp(r[h.effective_at], "history", record, "effective_at");
      const available = timestamp(r[h.available_at], "history", record, "available_at");
      const value = r[h.value];
      const key = valueKey(value, c.numeric, "history", record, "value");
      const version = { record, id, effective, available, value, key };
      group.ids.set(id, version);
      group.history.push(version);
    }
    const seen = new Set();
    const rows = events.rows.map((r, i) => {
      const record = i + 2;
      const id = token(r[e.event_id], "events", record, "event_id");
      if (seen.has(id)) fail("duplicate", "events", record, "event_id");
      seen.add(id);
      const entity = token(r[e.entity], "events", record, "entity");
      const time = timestamp(r[e.decision_at], "events", record, "decision_at");
      const saved = c.saved ? r[e[c.saved]] : "";
      const key =
        saved === ""
          ? null
          : c.mode === "revision"
            ? token(saved, "events", record, c.saved)
            : valueKey(saved, c.numeric, "events", record, c.saved);
      const item = { id, entity, time, record, saved, key };
      get(entity).events.push(item);
      return item;
    });
    let count = 0;
    for (const group of groups.values()) {
      const history = group.history;
      history.sort((a, b) => a.effective - b.effective || a.available - b.available);
      for (let i = 1; i < history.length; i++) {
        if (
          history[i - 1].effective === history[i].effective &&
          history[i - 1].available === history[i].available
        )
          fail("tie", "history", history[i].record);
      }
      const active = [],
        runs = c.mode === "value" ? [] : null,
        byValue = new Map();
      let pos = 0;
      for (const row of group.events.sort((a, b) => a.time - b.time)) {
        while (pos < history.length && history[pos].effective <= row.time)
          insert(history[pos++], active, runs, byValue);
        row.top = active.at(-1) || null;
        row.windows = windows(row, group, c.mode, active, runs, byValue, windowLimit - count);
        count += row.windows.length;
        if (count > windowLimit) fail("limit", "events", row.record);
      }
    }
    return { rows, history: history.rows.length, mode: c.mode, numeric: c.numeric };
  }
  function plan(data, step = 1) {
    W.checkLag(0, step);
    const solution =
      data.mode === "none"
        ? null
        : W.solve(
            data.rows.map((r) => r.windows),
            step,
          );
    return { data, step, solution };
  }
  function snapshot(model, lag = 0) {
    const { data, step, solution } = model;
    W.checkLag(lag, step);
    let matched = solution ? 0 : null,
      missing = 0,
      never = 0,
      changed = 0,
      sameValue = 0;
    let replay = 0n,
      latest = 0n,
      gross = 0n;
    let previous = null,
      next = null;
    const selected = data.rows.map((r, i) => {
      const { now, next: after } = locate(r, lag);
      if (solution && W.contains(solution.sets[i], lag)) matched++;
      if (after) {
        const at = Math.ceil((after.available - r.time) / step) * step;
        if (next === null || at < next) next = at;
      }
      if (!now) {
        missing++;
        if (!r.top) never++;
      } else {
        if (now.available > r.time) {
          const at = (Math.ceil((now.available - r.time) / step) - 1) * step;
          if (previous === null || at > previous) previous = at;
        }
        if (now.key !== r.top.key) changed++;
        else if (now !== r.top) sameValue++;
        if (data.numeric) {
          replay += now.key;
          latest += r.top.key;
          const delta = r.top.key - now.key;
          gross += delta < 0n ? -delta : delta;
        }
      }
      return now;
    });
    const paired = selected.length - missing;
    const amounts =
      data.numeric && paired
        ? {
            paired,
            replay: format(replay),
            latest: format(latest),
            net: format(latest - replay),
            gross: format(gross),
          }
        : null;
    return { selected, lag, matched, previous, next, missing, never, changed, sameValue, amounts };
  }
  // Descending chronology for one selected decision. No event-by-version join.
  function trail(row, limit = 100, skip = 0) {
    let current = row.top;
    const list = [];
    while (current && skip-- > 0) current = current.up[0];
    while (current && list.length < limit) {
      list.push(current);
      if (current.available <= row.time) return { list, more: false };
      current = current.up[0];
    }
    return { list, more: !!current };
  }
  return Object.freeze({
    ReplayError,
    fields,
    timestamp,
    decimal,
    format,
    columns,
    prepare,
    plan,
    snapshot,
    winner,
    trail,
    windowLimit,
  });
})();
if (typeof module !== "undefined" && module.exports) module.exports = LagReplay;

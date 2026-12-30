/* LagProof • Browser UI. All untrusted cells are inserted as text. */
"use strict";
const LagUI = (() => {
  const R = LagReplay,
    W = LagWindows,
    O = LagReport;
  const $ = (id) => document.getElementById(id);
  const route = location.hash.slice(1);
  let zh = route === "zh" || route.endsWith("-zh");
  let sample = route.startsWith("values") ? "values" : route.startsWith("aligned") ? "aligned" : "shipping";
  let openImport,
    model,
    state,
    active = null,
    domain = 0,
    shown = [],
    plotPage = 0,
    ledgerPage = 0,
    frame = 0;
  const plotSize = 8,
    tableSize = 10,
    controls = [],
    caseButtons = [];
  const t = (en, cn) => (zh ? cn : en);
  const fmt = (n) => n.toLocaleString(zh ? "zh-CN" : "en-US");
  const units = () => (zh ? ["毫秒", "秒", "分钟", "小时"] : ["ms", "sec", "min", "hr"]);
  const unitLabel = (step) => units()[W.steps.indexOf(step)];
  const clock = (ms) => new Date(ms).toISOString().replace("T", " ").replace(".000Z", "Z");
  function el(tag, cls, ...content) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    e.append(...content);
    return e;
  }
  const ico = (name) => {
    const ns = "http://www.w3.org/2000/svg",
      svg = document.createElementNS(ns, "svg"),
      use = document.createElementNS(ns, "use");
    svg.setAttribute("class", "icon");
    svg.setAttribute("aria-hidden", "true");
    use.setAttribute("href", "#icon-" + name);
    svg.append(use);
    return svg;
  };
  function label(node, title) {
    node.setAttribute("aria-label", title);
    node.title = title;
    return node;
  }
  function button(title, fn, cls = "", icon = "") {
    const b = el("button", cls);
    b.type = "button";
    if (icon) b.append(ico(icon));
    if (title) b.append(title);
    b.addEventListener("click", fn);
    return b;
  }
  function select(items, current) {
    const input = el("select");
    options(input, items, current);
    return input;
  }
  function options(input, items, current) {
    input.replaceChildren(
      ...items.map(([val, name]) => {
        const out = el("option", "", name);
        out.value = val;
        out.selected = String(val) === String(current);
        return out;
      }),
    );
  }
  function duration(ms, short = false) {
    if (ms === 0) return "0";
    if (ms === Infinity) return "∞";
    const answer = [];
    const symbols = zh ? ["天", "小时", "分钟", "秒", "毫秒"] : ["d", "h", "m", "s", "ms"];
    const factors = [86400000, 3600000, 60000, 1000, 1];
    for (let i = 0; i < factors.length; i++) {
      const n = Math.floor(ms / factors[i]);
      ms -= n * factors[i];
      if (n) answer.push(n + symbols[i]);
    }
    return answer.join(short ? "" : " ");
  }
  const range = ([a, b]) =>
    b === Infinity
      ? a === 0
        ? t("Any delay", "任意延迟")
        : "≥ " + duration(a)
      : "[" + duration(a) + ", " + duration(b) + ")";
  const num = (s, cls = "") => el("strong", cls, s);
  function short(s, n = 28) {
    const letters = Array.from(s);
    return letters.length > n ? letters.slice(0, n - 7).join("") + "…" + letters.slice(-6).join("") : s;
  }
  function say(text) {
    $("announce").textContent = text;
  }
  const pressed = (node, on) => node.setAttribute("aria-pressed", String(on));
  function dialog(title, wide = false) {
    const m = $("modal");
    m.classList.toggle("wide", wide);
    $("dialog-title").textContent = title;
    const body = $("dialog-body");
    body.replaceChildren();
    if (!m.open) m.showModal();
    body.scrollTop = 0;
    $("dismiss").focus();
    return body;
  }
  function download(name, body, type = "text/plain;charset=utf-8") {
    const url = URL.createObjectURL(new Blob([body], { type }));
    const a = el("a");
    a.href = url;
    a.download = "lagproof-" + name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  function readable(e) {
    return typeof e?.local === "function"
      ? e.local(zh)
      : t("Check the input format and size.", "请核对文件格式和大小。");
  }
  function action(title, subtitle, fn, icon = "download") {
    return button(el("span", "", title, el("small", "", subtitle)), fn, "dialog-action", icon);
  }
  function issue(reason) {
    const copy = {
      unknown: t("This entity has no revision with that ID.", "这个对象的历史中没有该版本号。"),
      neverBlank: t(
        "The saved cell says no match, but a version was already available.",
        "保存的是未匹配，但事件发生时已有可选版本。",
      ),
      future: t(
        "This revision takes effect after the event. Waiting cannot move the decision date.",
        "版本生效晚于事件。等待不会改变事件发生时间。",
      ),
      expired: t(
        "A higher-priority revision had already taken over by the time of the event.",
        "事件发生时已有优先级更高的版本取代了它。",
      ),
      shadowed: t(
        "A higher-priority revision was already available when this one arrived.",
        "该版本发布时已有优先级更高的版本可用。",
      ),
      absentValue: t("No reachable revision has this saved value.", "事件发生后可选的版本中没有这个值。"),
      offGrid: t(
        "The saved match exists between allowed ticks. Try a finer delay unit.",
        "匹配只发生在允许的两个时刻之间。请改用更小的延迟单位。",
      ),
    };
    return copy[reason] || "";
  }

  function nav() {
    document.documentElement.lang = t("en", "zh-CN");
    document.title = t("LagProof · Replay a historical join", "LagProof · 回放历史数据匹配");
    document.querySelectorAll("[data-en]").forEach((n) => (n.textContent = t(n.dataset.en, n.dataset.zh)));
    function item(name, fn, text, id, cls = "") {
      const b = button(el("span", cls ? "" : "label", text), fn, cls, name);
      b.id = id;
      return label(b, text);
    }
    $("actions").replaceChildren(
      item("question", guide, t("Guide", "指南"), "guide"),
      item(
        "globe",
        () => {
          zh = !zh;
          saveRoute();
          renderAll();
          $("language").focus();
        },
        t("中文", "English"),
        "language",
        "language",
      ),
      item("download", exportDialog, t("Export", "导出"), "export"),
      item("upload", openImport, t("Import", "导入"), "import", "primary"),
    );
    label($("dismiss"), t("Close", "关闭"));
    label($("back"), t("Last tick before the previous change", "上一次变化前的最后一个时刻"));
    label($("forward"), t("Next change", "下一个发生变化的时刻"));
    label($("delay"), t("Delay in whole units", "延迟量，须为整数"));
    label($("grid"), t("Allowed unit of delay", "允许的延迟单位"));
    label($("scrub"), t("Drag to replay", "拖动回放"));
    label($("filter"), t("Filter events", "筛选事件"));
    $("search").placeholder = t("Event or entity", "事件或对象");
    $("search").setAttribute("aria-label", t("Search event IDs or entities", "搜索事件编号或对象"));
    const examples = $("examples");
    examples.setAttribute("aria-label", t("Examples", "示例"));
    examples.replaceChildren();
    for (const [key, name] of [
      ["shipping", t("Shipping quotes", "运费报价")],
      ["values", t("Three invoices", "三张发票")],
      ["aligned", t("Corrected log", "修正记录")],
    ]) {
      const b = button(name, () => {
        if (sample === key) return;
        loadSample(key);
        $("demo-" + key).focus();
      });
      b.id = "demo-" + key;
      pressed(b, sample === key);
      examples.append(b);
    }
    $("foot").replaceChildren(
      el("span", "", "LagProof · DamienHarry · MIT"),
      button(t("Local processing and limits", "本地处理与限制"), guide, "link", "lock"),
    );
  }
  function saveRoute() {
    const page = sample === "shipping" || !sample ? "" : sample;
    const newHash = page + (zh ? (page ? "-zh" : "zh") : "");
    try {
      history.replaceState(null, "", location.href.split("#")[0] + (newHash ? "#" + newHash : ""));
    } catch {
      /* Some local file viewers disallow route updates. */
    }
  }
  function loadSample(name) {
    const a = name === "aligned" ? "compatible" : name === "values" ? "values" : "events";
    const b = name === "values" ? "changes" : "history";
    const data = R.prepare(Tables.parse(fixtures[a]), Tables.parse(fixtures[b]), { numeric: true });
    replace(data, name, 60000);
  }
  function replace(data, name = "", step = 1) {
    cancelAnimationFrame(frame);
    sample = name;
    model = R.plan(data, step);
    state = R.snapshot(model, 0);
    $("search").value = "";
    $("filter").value = "all";
    ledgerPage = 0;
    plotPage = 0;
    active = null;
    saveRoute();
    renderAll();
    say($("headline").textContent);
  }
  function intro() {
    const { data, solution: p } = model,
      n = data.rows.length;
    const noun =
      sample === "values" ? t("invoices", "张发票") : sample ? t("quotes", "笔报价") : t("rows", "条记录");
    $("source").textContent = [
      sample ? t("Sample", "示例") : t("Imported", "已导入"),
      fmt(n) + t(" events", " 个事件"),
      fmt(data.history) + t(" revisions", " 个版本"),
      data.mode === "revision"
        ? t("Saved IDs", "按版本号")
        : data.mode === "value"
          ? t("Saved values", "按值匹配")
          : t("No saved log", "无保存记录"),
    ].join(" · ");
    const heading = $("headline"),
      verdict = $("verdict"),
      summary = $("summary");
    summary.replaceChildren();
    verdict.className = "lead" + (p ? (p.fits ? " success" : " blocked") : "");
    if (!p) {
      verdict.textContent = t("Point-in-time replay", "按当时可见数据回放");
      heading.textContent = t("What changed after the decision?", "做决定以后，哪些记录变了？");
      summary.textContent = t(
        "No saved result column. Compare the version visible at each delay with the last eligible revision in this file.",
        "没有保存结果列。可比较每个延迟下可见的版本，与文件中最后一个符合生效条件的版本。",
      );
    } else if (p.fits) {
      verdict.textContent = t("Compatible log", "存在共同延迟");
      heading.textContent = t("One delay can explain every saved row.", "所有记录都能用同一个延迟复现。");
      summary.textContent =
        t("Try ", "试试 ") +
        duration(p.best[0][0]) +
        t(
          " on this grid. A match is possible, but it does not establish how the log was produced.",
          " 的延迟。能复现只代表这种解释可行，实际生成过程仍需核查。",
        );
    } else if (p.possible < n) {
      verdict.textContent = t("Unreachable matches", "有记录无法复现");
      heading.textContent = t("Some saved rows never match.", "有些记录在任何允许的延迟下都无法匹配。");
      const row = data.rows[p.proof[0].index];
      summary.append(num(short(row.id)), " · ", issue(row.reason || "offGrid"));
    } else {
      verdict.textContent = t("Conflicting delays", "延迟条件冲突");
      heading.textContent = t(
        "No single delay fits all " + fmt(n) + " " + noun + ".",
        fmt(n) + " " + noun + "无法用同一延迟复现。",
      );
      if (p.proof.length === 2 && p.proof.every((c) => p.sets[c.index].length === 1)) {
        const [a, b] = p.proof.map((c) => c.index).sort((i, j) => p.sets[i][0][0] - p.sets[j][0][0]);
        const left = duration(p.sets[a][0][1]),
          right = duration(p.sets[b][0][0]);
        summary.append(
          num(short(data.rows[a].id)),
          t(" needs less than ", " 要求延迟小于 "),
          num(left),
          t(". ", "，"),
          num(short(data.rows[b].id)),
          t(" needs at least ", " 要求至少延迟 "),
          num(right),
          t(".", "。"),
        );
      } else if (sample === "values") {
        summary.textContent = t(
          "Every pair works. The first price changes and comes back, so the three invoices never agree at once.",
          "任意两张都能对上。第一笔的价格改过又恢复了，三张却从未同时吻合。",
        );
      } else {
        summary.textContent = t(
          "Each row works on its own. A set of " +
            fmt(p.proof.length) +
            " rows rules out every shared delay on this grid.",
          "每条记录单独看都能复现。其中 " +
            fmt(p.proof.length) +
            " 条合在一起就能排除这个步长下的所有共同延迟。",
        );
      }
    }
    $("method").textContent = t(
      "Only the knowledge cutoff moves. A rate must take effect by the decision and be available by the decision plus delay. The latest effective time wins, then the latest release. All results depend on the supplied history and timestamps.",
      "延迟只移动可见时间的截止点。版本必须在事件发生时已生效，并在事件时间加上延迟后可用。优先选择生效时间最晚的版本，生效时间相同再选可用时间最晚的。结论取决于导入的历史和时间戳。",
    );
  }

  function matches(i) {
    return model.solution
      ? W.contains(model.solution.sets[i], state.lag)
      : model.data.rows[i].top === state.selected[i];
  }
  function windowsAt(i) {
    if (model.solution) return model.solution.sets[i];
    const row = model.data.rows[i];
    return row.top
      ? W.project([[Math.max(0, row.top.available - row.time), Infinity]], model.step)
      : [[0, Infinity]];
  }
  function pager(id, page, total, size, go) {
    const root = $(id),
      pages = Math.ceil(total / size);
    root.replaceChildren();
    if (pages <= 1) return;
    const prev = button("", () => go(page - 1, -1), "", "prev"),
      next = button("", () => go(page + 1, 1), "", "next");
    label(prev, t("Previous page", "上一页"));
    label(next, t("Next page", "下一页"));
    prev.disabled = page <= 0;
    next.disabled = page >= pages - 1;
    root.append(el("div", "pager", prev, fmt(page + 1) + " / " + fmt(pages), next));
  }
  function refocus(id, dir) {
    const group = $(id).querySelectorAll("button");
    const btn = group[dir < 0 ? 0 : 1];
    (btn?.disabled ? group[dir < 0 ? 1 : 0] : btn)?.focus({ preventScroll: true });
  }
  function scale() {
    const { data, step, solution: p } = model;
    let max = p?.points.at(-1) ?? 0;
    for (const r of data.rows) if (r.top) max = Math.max(max, r.top.available - r.time);
    const nice = [
      1,
      2,
      5,
      10,
      20,
      50,
      100,
      200,
      500,
      1000,
      2000,
      5000,
      10000,
      15000,
      30000,
      60000,
      120000,
      300000,
      600000,
      900000,
      1800000,
      3600000,
      7200000,
      10800000,
      21600000,
      43200000,
      86400000,
      2 * 86400000,
      5 * 86400000,
      10 * 86400000,
      30 * 86400000,
      90 * 86400000,
      180 * 86400000,
      365 * 86400000,
    ];
    const wanted = Math.max(step, max / 4, state.lag / 5);
    const tick = nice.find((x) => x >= wanted && x % step === 0) || Math.ceil(wanted / 86400000) * 86400000;
    domain = Math.min(Math.floor(W.maxLag / step) * step, tick * 5);
    $("scrub").max = Math.min(1000000, domain / step);
    $("plot").style.setProperty("--slice", "20%");
    const ticks = $("ticks");
    ticks.replaceChildren();
    const narrow = $("scrub").clientWidth < 265;
    for (let i = 0; i <= 5; i++) {
      const v = Math.round(((domain / step) * i) / 5) * step;
      if (narrow && i !== 0 && i !== 2 && i !== 5) continue;
      const mark = el("span", "", duration(v, true));
      if (mark.textContent.length > 7 && i !== 0 && i !== 5) continue;
      mark.style.left = 20 * i + "%";
      ticks.append(mark);
    }
  }
  function plot() {
    scale();
    const root = $("bars"),
      { data, solution: p } = model;
    shown = [];
    root.replaceChildren();
    const flagged = new Set(p?.proof.map((c) => c.index));
    const order = [...flagged, ...data.rows.map((r, i) => i).filter((i) => !flagged.has(i))];
    let compressed = false;
    for (const i of order.slice(plotPage * plotSize, (plotPage + 1) * plotSize)) {
      const row = data.rows[i],
        windows = windowsAt(i);
      const title = button(el("span", "truncate", row.id), () => inspect(i), "bar-label");
      if (flagged.has(i)) title.prepend(el("i", "flag"));
      const description = !windows.length
        ? t("No window", "无可行区间")
        : windows.slice(0, 3).map(range).join(" · ") + (windows.length > 3 ? " …" : "");
      const lane = el("div", "lane");
      lane.setAttribute("aria-hidden", "true");
      if (!windows.length) lane.append(el("span", "unavailable", description));
      // On dense traces, coalesce only overlapping screen pixels. The
      // underlying windows, selection and exports stay exact.
      let previous = -2,
        bar = null,
        left = 0;
      for (const [a, b] of windows) {
        const from = a / domain,
          to = Math.min(1, b / domain);
        if (windows.length > 500 && from - previous < 0.001) {
          compressed = true;
        } else {
          bar = el("span", "span");
          left = from;
          bar.style.setProperty("--a", left * 100 + "%");
          lane.append(bar);
        }
        bar.style.setProperty("--b", (to - left) * 100 + "%");
        bar.classList.add(b === Infinity ? "infinite" : "closed-end");
        if (b === Infinity) bar.classList.remove("closed-end");
        previous = to;
      }
      const status = el("span", "bar-status");
      status.setAttribute("aria-hidden", "true");
      const line = el("div", "bar-row", title, lane, status);
      root.append(line);
      shown.push({ i, line, title, description, status, flagged: flagged.has(i) });
    }
    const legend = $("legend");
    legend.replaceChildren();
    const key = (name, text) => legend.append(el("span", "key", el("i", name), text));
    key("match", p ? t("Saved match", "可复现区间") : t("Final version", "与最终版本一致"));
    key("cursor", t("Selected delay", "当前延迟"));
    if (flagged.size) key("flag", t("Conflict", "冲突记录"));
    if (compressed)
      key(
        "",
        t("Dense ranges grouped. Open a row for exact times.", "密集区间已合并显示。点行查看精确时间。"),
      );
    pager("plot-page", plotPage, order.length, plotSize, (page, dir) => {
      plotPage = page;
      plot();
      updatePlot();
      refocus("plot-page", dir);
    });
  }
  function updatePlot() {
    const { step, data, solution: p } = model,
      n = data.rows.length;
    const x = state.lag;
    $("plot").style.setProperty("--position", (100 * x) / domain + "%");
    $("delay").setCustomValidity("");
    $("delay").value = x / step;
    $("delay").style.width = Math.max(6, String(x / step).length + 3) + "ch";
    const slider = $("scrub");
    slider.value = Math.round((x / domain) * Number(slider.max));
    slider.setAttribute("aria-valuetext", duration(x));
    $("grid").value = String(step);
    $("back").disabled = state.previous === null;
    $("forward").disabled = state.next === null;
    $("reset").disabled = state.lag === 0;
    const count = p ? state.matched : n - state.changed - state.sameValue - state.missing + state.never;
    $("live").replaceChildren(
      num(fmt(count) + " / " + fmt(n)),
      p ? t("match", "吻合") : t("stable", "无变化"),
    );
    for (const { i, line, title, description, status, flagged } of shown) {
      const ok = matches(i);
      status.classList.toggle("miss", !ok);
      status.replaceChildren(ico(ok ? "tick" : "close"));
      line.classList.toggle("dim", !!active && (!flagged || active.index === i));
      label(
        title,
        data.rows[i].id +
          " · " +
          description +
          " · " +
          (ok ? t("matches", "吻合") : t("differs", "不符")) +
          " · " +
          t("Inspect history", "查看历史"),
      );
    }
    for (const { el: control, scope } of controls)
      control.classList.toggle("current", x >= scope[0] && x < scope[1]);
    for (const { btn, index } of caseButtons) pressed(btn, active?.index === index);
    $("evidence-note").hidden = !active;
    if (active) {
      const others = p.proof.length - 1;
      const who = data.rows[active.index].id;
      const desc = t(
        "At " +
          duration(x) +
          ", " +
          fmt(others) +
          " of " +
          fmt(others) +
          " other rows in the conflict match. " +
          who +
          " does not. The main count still covers the entire file.",
        "延迟 " +
          duration(x) +
          " 时，这组冲突里其余 " +
          fmt(others) +
          " 条全部吻合，只有 " +
          who +
          " 不符。时间轴上方仍显示完整文件的统计。",
      );
      $("evidence-note").replaceChildren(
        el(
          "div",
          "row",
          el("span", "", desc),
          button(
            t("End test", "结束验证"),
            () => {
              active = null;
              updatePlot();
              caseButtons[0]?.btn.focus();
            },
            "link",
            "close",
          ),
        ),
      );
      say(desc);
    } else say(duration(x) + " · " + $("live").innerText);
  }
  function refresh(lag, experiment = null) {
    active = experiment;
    cancelAnimationFrame(frame);
    state = R.snapshot(model, lag);
    if (lag > domain) plot();
    ledgerPage = 0;
    updatePlot();
    money();
    ledger();
  }

  function proof() {
    const area = $("proof"),
      { solution: p, data, step } = model;
    area.replaceChildren();
    controls.length = 0;
    caseButtons.length = 0;
    const head = el("h2", "", p ? t("Best fixed delay", "最佳统一延迟") : t("Replay mode", "回放模式"));
    head.id = "proof-label";
    const section = (...nodes) => el("div", "proof-section", ...nodes);
    const note = (en, cn) => el("p", "explain", t(en, cn));
    if (!p) {
      area.append(
        section(
          head,
          note(
            "Move the clock to see what each decision could use. Open any row to inspect its publication history.",
            "拖动指针，查看每次决策时可用的版本。点任意一行可查看发布时间线。",
          ),
        ),
        section(
          el("h3", "", t("Test a saved join", "检查已保存的结果")),
          note(
            "Include a used_revision or used_value column in the event file to find matching delays and isolate conflicting events.",
            "在事件表加入 used_revision 或 used_value 列，即可查找吻合的延迟并定位冲突记录。",
          ),
          button(t("Import two tables", "导入两张表"), openImport, "link gap", "upload"),
        ),
      );
      return;
    }
    const title = el(
      "div",
      "row",
      head,
      el("div", "large", fmt(p.peak), el("small", "", " / " + fmt(data.rows.length))),
    );
    const stats = section(
      title,
      note(
        fmt(p.possible) +
          " of " +
          fmt(data.rows.length) +
          " rows work individually." +
          (p.peak ? " Choose a window to replay its first possible delay." : ""),
        "按" + unitLabel(step) + "回放，" + fmt(p.possible) + " 条可单独复现。区间含起点，不含终点。",
      ),
    );
    const choices = el("div", "choices");
    if (!p.peak)
      choices.append(
        el("span", "badge no", t("No delay reproduces even one row", "没有任何记录可在当前步长下复现")),
      );
    for (const scope of p.peak ? p.best.slice(0, 3) : []) {
      const control = button(range(scope), () => refresh(scope[0]), "", "clock");
      label(control, range(scope) + " · " + t("Jump to ", "跳至 ") + duration(scope[0]));
      controls.push({ el: control, scope });
      choices.append(control);
    }
    if (p.best.length > 3)
      choices.append(
        button("+" + fmt(p.best.length - 3), () =>
          showWindows(p.best, t("Best delay windows", "最佳延迟区间")),
        ),
      );
    stats.append(choices);
    area.append(stats);
    if (p.fits) {
      area.append(
        section(
          el("h3", "", t("A reproducible join", "可复现的匹配")),
          note(
            "All saved entries match in the highlighted ranges. An interval ends just before its upper limit.",
            "在所列区间内，所有保存的结果都吻合。每个区间的右端点均不包含在内。",
          ),
          button(
            t("Replay the earliest match", "回放最早吻合时刻"),
            () => refresh(p.best[0][0]),
            "link gap",
            "arrow",
          ),
        ),
      );
    } else if (p.proof.length === 1) {
      const i = p.proof[0].index,
        r = data.rows[i];
      area.append(
        section(
          el("h3", "", t("One unreachable row is enough", "单条记录已能排除所有延迟")),
          el("p", "explain", issue(r.reason || "offGrid")),
          button(t("Inspect ", "查看 ") + short(r.id), () => inspect(i), "link gap", "search"),
        ),
      );
    } else {
      const part = section(
        el("h3", "", t("Test the conflict", "验证冲突")),
        note(
          "Skip one of these " + fmt(p.proof.length) + " rows. The others in this set can then agree.",
          "在这 " + fmt(p.proof.length) + " 条冲突记录中去掉任意一条，剩下的就能同时吻合。",
        ),
      );
      const cases = el("div", "cases");
      for (const c of p.proof.slice(0, 3)) {
        const r = data.rows[c.index],
          btn = button("", () => refresh(c.omitAt, c), "case-row");
        const skip = t("Skip ", "略去 ") + r.id;
        btn.append(
          el("span", "truncate", skip),
          el("span", "case-right", t("Try ", "试 ") + duration(c.omitAt), ico("arrow")),
        );
        btn.title = skip + " · " + duration(c.omitAt);
        caseButtons.push({ btn, index: c.index });
        cases.append(btn);
      }
      if (p.proof.length > 3)
        cases.append(button(t("All conflict rows", "所有冲突记录"), () => listProof(), "link"));
      part.append(cases);
      area.append(part);
    }
    if (p.band) {
      const copy = t("Minimum spread", "最小延迟跨度");
      const block = section(
        el("div", "row", button(copy, showBand, "link", "band"), num(duration(p.band.width))),
      );
      block.classList.add("band");
      if (p.band.width > 0)
        block.append(
          note(
            "Different delays from " +
              duration(p.band.from) +
              " through " +
              duration(p.band.to) +
              " can explain every row.",
            "允许逐行使用不同延迟时，" +
              duration(p.band.from) +
              " 到 " +
              duration(p.band.to) +
              " 可覆盖所有记录。",
          ),
        );
      else
        block.append(
          note("There is no need to vary the delay between rows.", "无需为不同行设置不同延迟。"),
        );
      area.append(block);
    }
  }

  function money() {
    const totals = state.amounts,
      container = $("money");
    const n = state.changed,
      extra = state.missing - state.never;
    const details = t(
      fmt(n) +
        " values changed · " +
        fmt(state.sameValue) +
        " revision-only · " +
        fmt(extra) +
        " late arrivals",
      fmt(n) + " 笔改值 · " + fmt(state.sameValue) + " 笔只换版本 · " + fmt(extra) + " 笔后来补齐",
    );
    container.replaceChildren(
      el(
        "div",
        "money-title",
        num(t("Replay vs. latest eligible version", "回放与最终有效版本")),
        el("small", "", details),
      ),
    );
    const list = el("div", "balances");
    function add(title, value, accent = false) {
      list.append(
        el("dl", "balance" + (accent ? " accent" : ""), el("dt", "", title), el("dd", "", value)),
      );
    }
    if (totals) {
      add(t("Replay total", "回放合计"), totals.replay);
      add(t("Latest total", "最终合计"), totals.latest);
      add(t("Net change", "净变化"), totals.net);
      add(t("Absolute changes", "绝对变化合计"), totals.gross, true);
      if (totals.paired < model.data.rows.length)
        container.firstChild.append(
          el(
            "small",
            "",
            t(
              "Only " + fmt(totals.paired) + " rows with both values enter the sums.",
              "仅汇总两侧都有值的 " + fmt(totals.paired) + " 条记录。",
            ),
          ),
        );
    } else {
      add(t("Never found", "均无匹配"), fmt(state.never));
      add(t("Missing at replay", "回放时缺失"), fmt(state.missing));
      add(t("Both present", "两侧皆有"), fmt(model.data.rows.length - state.missing), true);
    }
    container.append(list);
  }
  function variant(item) {
    if (!item) return [el("span", "muted", t("No match", "未匹配"))];
    return [el("span", "amount", short(item.value, 32)), el("small", "", short(item.id, 24))];
  }
  function filterMenu() {
    const optionsList = [["all", t("All events", "所有记录")]];
    if (model.solution)
      optionsList.push(
        ["miss", t("Saved mismatch", "与保存记录不符")],
        ["proof", t("Conflict set", "冲突组")],
        ["impossible", t("Unreachable", "无法复现")],
      );
    optionsList.push(
      ["changed", t("Values changed", "值有变化")],
      ["revision", t("Revision only", "仅版本变化")],
      ["missing", t("Missing at replay", "回放时缺失")],
    );
    options($("filter"), optionsList, $("filter").value || "all");
  }
  function ledger() {
    const { solution: p, data } = model,
      sel = $("filter").value;
    const term = $("search").value.trim().toLowerCase();
    const target = $("table");
    const focus = sel === "proof" ? new Set(p.proof.map((c) => c.index)) : null;
    const hits = [];
    data.rows.forEach((r, i) => {
      if (term && !r.id.toLowerCase().includes(term) && !r.entity.toLowerCase().includes(term)) return;
      const a = state.selected[i];
      if (sel === "miss" && matches(i)) return;
      if (sel === "proof" && !focus.has(i)) return;
      if (sel === "impossible" && p.sets[i].length) return;
      if (sel === "missing" && a) return;
      if (sel === "changed" && (!a || a.key === r.top.key)) return;
      if (sel === "revision" && (!a || a === r.top || a.key !== r.top.key)) return;
      hits.push(i);
    });
    target.replaceChildren();
    const headings = [
      t("Event", "事件"),
      data.mode === "value" ? t("Saved value", "保存值") : t("Saved ID", "保存版本"),
      t("At delay", "当前延迟"),
      t("Latest", "最终版本"),
      p ? t("Saved match", "与记录吻合") : t("Stable", "无变化"),
      p ? t("Matching delay", "可复现延迟") : t("Stable after", "稳定延迟"),
    ];
    const table = el("table"),
      tbody = el("tbody");
    table.setAttribute("aria-labelledby", "ledger-title");
    const tr = el("tr");
    for (const name of headings) {
      const th = el("th", "", name);
      th.scope = "col";
      tr.append(th);
    }
    table.append(el("thead", "", tr), tbody);
    const start = ledgerPage * tableSize;
    const current = hits.slice(start, start + tableSize);
    for (const i of current) {
      const r = data.rows[i],
        ok = matches(i),
        windows = windowsAt(i);
      const row = el("tr");
      function cell(...nodes) {
        const item = el("td", "", ...nodes);
        item.dataset.label = headings[row.children.length];
        row.append(item);
      }
      const inspectButton = button(short(r.id, 23), () => inspect(i), "link");
      label(inspectButton, t("Inspect ", "查看 ") + r.id);
      cell(inspectButton, el("small", "", short(r.entity, 28)));
      cell(p ? (r.saved ? short(r.saved, 27) : t("No match", "未匹配")) : "—");
      cell(...variant(state.selected[i]));
      cell(...variant(r.top));
      cell(
        el(
          "span",
          "badge" + (ok ? "" : " no"),
          ico(ok ? "tick" : "close"),
          ok ? t("Yes", "是") : t("No", "否"),
        ),
      );
      if (!windows.length) cell(el("span", "muted", t("Never", "无可行延迟")));
      else if (windows.length === 1) cell(range(windows[0]));
      else
        cell(
          button(
            t(fmt(windows.length) + " windows", fmt(windows.length) + " 个区间"),
            () => showWindows(windows, r.id),
            "link",
          ),
        );
      tbody.append(row);
    }
    if (!hits.length)
      target.append(el("p", "empty", t("No events match these filters.", "没有符合筛选条件的事件。")));
    else target.append(table);
    $("showing").textContent =
      (hits.length ? fmt(start + 1) + "–" + fmt(start + current.length) : "0") + " / " + fmt(hits.length);
    pager("ledger-page", ledgerPage, hits.length, tableSize, (page, dir) => {
      ledgerPage = page;
      ledger();
      refocus("ledger-page", dir);
    });
  }

  function pages(body, count, render) {
    const row = el("div"),
      nav = el("div", "group gap");
    const pageSize = 20;
    function update(start) {
      row.replaceChildren();
      for (let k = start; k < Math.min(count, start + pageSize); k++) row.append(render(k));
      nav.replaceChildren();
      if (count > pageSize) {
        const prev = button(t("Back", "上一页"), () => update(start - pageSize), "outline", "prev");
        const next = button(t("Next", "下一页"), () => update(start + pageSize), "outline", "next");
        prev.disabled = start <= 0;
        next.disabled = start + pageSize >= count;
        nav.append(
          prev,
          fmt(start + 1) + "–" + fmt(Math.min(count, start + pageSize)) + " / " + fmt(count),
          next,
        );
        if (body.contains(nav)) {
          (!next.disabled ? next : prev).focus({ preventScroll: true });
          row.scrollIntoView({ block: "start" });
        }
      }
    }
    update(0);
    body.append(row, nav);
  }
  function showWindows(list, name) {
    const body = dialog(name);
    body.append(
      el(
        "p",
        "muted",
        t(
          "Starts are included. Ends are excluded. Select a range to replay its first tick.",
          "区间包含起点，不含终点。点击区间可回放其第一个时刻。",
        ),
      ),
    );
    pages(body, list.length, (i) =>
      button(
        range(list[i]),
        () => {
          $("modal").close();
          refresh(list[i][0]);
        },
        "dialog-action",
        "clock",
      ),
    );
  }
  function showBand() {
    const body = dialog(t("Minimum delay spread", "最小延迟跨度"));
    const { data, solution: p, step } = model,
      { from, to, width } = p.band;
    body.append(
      el("p", "notice", num(duration(width)), " · ", duration(from), " → ", duration(to)),
      el(
        "p",
        "",
        t(
          "If each event can have its own delay, this is the narrowest inclusive band that can explain every saved entry. The list shows one feasible assignment. Delay unit" +
            " = " +
            unitLabel(step) +
            ".",
          "若每个事件可以有不同的延迟，这是能复现所有记录的最窄区间，两端都包含。下方列出一种可行分配。当前延迟单位为" +
            unitLabel(step) +
            "。",
        ),
      ),
      el(
        "p",
        "muted",
        t(
          "This is a lower bound on variation under this model. It does not estimate the real clock error.",
          "这是当前假设下所需的最小差异，不能据此推断真实时钟误差。",
        ),
      ),
    );
    pages(body, data.rows.length, (i) => {
      const lag = W.pick(p.sets[i], from, to);
      return el(
        "div",
        "row info-line",
        num(data.rows[i].id),
        button(
          duration(lag),
          () => {
            $("modal").close();
            refresh(lag);
          },
          "link",
          "clock",
        ),
      );
    });
  }
  function listProof() {
    const body = dialog(t("Conflicting rows", "冲突记录"));
    const { proof } = model.solution;
    body.append(
      el(
        "p",
        "",
        t(
          "Choose one row to skip. The selected delay then matches every other row in this conflict set.",
          "点一行暂时略过它。对应延迟能复现冲突组内所有其余记录。",
        ),
      ),
    );
    pages(body, proof.length, (i) => {
      const c = proof[i];
      return button(
        model.data.rows[c.index].id + " · " + duration(c.omitAt),
        () => {
          $("modal").close();
          refresh(c.omitAt, c);
        },
        "dialog-action",
        "clock",
      );
    });
  }
  function inspect(i) {
    const row = model.data.rows[i],
      list = windowsAt(i),
      current = state.selected[i];
    const body = dialog(row.id);
    const group = el("dl", "info-list");
    function line(name, value) {
      group.append(el("div", "", el("dt", "", name), el("dd", "", value)));
    }
    line(t("Entity", "对象"), row.entity);
    line(t("Decision (UTC)", "事件时间（UTC）"), clock(row.time));
    if (model.solution)
      line(
        model.data.mode === "revision" ? t("Saved revision", "保存版本") : t("Saved value", "保存值"),
        row.saved || t("No match", "未匹配"),
      );
    line(t("Events record", "事件表记录号"), String(row.record));
    body.append(group);
    if (!list.length) {
      body.append(el("p", "notice problem", issue(row.reason || "offGrid")));
      if (row.requested)
        body.append(
          el(
            "p",
            "",
            t("Requested revision ", "指定版本 ") +
              row.requested.id +
              t(" takes effect at ", " 生效于 ") +
              clock(row.requested.effective) +
              t(" and is available at ", "，可用于 ") +
              clock(row.requested.available),
          ),
        );
      if (row.blocker)
        body.append(
          el(
            "p",
            "",
            t("Winning revision ", "优先版本 ") +
              row.blocker.id +
              " · " +
              t("History record ", "历史表记录 ") +
              row.blocker.record,
          ),
        );
    } else {
      const controls = el("div", "choices");
      for (const scope of list.slice(0, 5))
        controls.append(
          button(
            range(scope),
            () => {
              $("modal").close();
              refresh(scope[0]);
            },
            "",
            "clock",
          ),
        );
      if (list.length > 5)
        controls.append(button(t("All windows", "全部区间"), () => showWindows(list, row.id), "outline"));
      body.append(
        el(
          "h3",
          "",
          model.solution ? t("Matching delays", "可复现的延迟") : t("Stable delays", "无变化的延迟"),
        ),
        controls,
      );
    }
    body.append(
      el("h3", "", t("Selected revisions, newest first", "各时段选中的版本，由新到旧")),
      el(
        "p",
        "muted",
        t(
          "Each time below is relative to the decision. Versions which can never win at any nonnegative delay are omitted.",
          "以下延迟均相对于事件发生时间。所有非负延迟下都无法选中的版本不会显示。",
        ),
      ),
    );
    if (!row.top)
      body.append(
        el(
          "p",
          "notice",
          t("No effective revision in the supplied history.", "当前历史中没有已生效的版本。"),
        ),
      );
    else {
      const trail = R.trail(row, 100000).list;
      pages(body, trail.length, (k) => {
        const v = trail[k],
          lag = Math.max(0, v.available - row.time);
        const name = v.id + " · " + v.value;
        const line = el("div", "info-line" + (v === current ? " active" : ""));
        const when = duration(lag) + (v === current ? t(" · selected", " · 已选中") : "");
        line.append(
          el("div", "row", num(name), el("span", "", when)),
          el(
            "small",
            "",
            t("Effective ", "生效 ") +
              clock(v.effective) +
              t(" · Available ", " · 可用 ") +
              clock(v.available),
          ),
          el("small", "", t("History record ", "历史表记录号 ") + v.record),
        );
        return line;
      });
    }
  }

  function guide() {
    const body = dialog(t("How to read LagProof", "使用 LagProof"));
    function part(name, text) {
      body.append(el("section", "", el("h3", "", name), el("p", "", text)));
    }
    part(
      t("One clock per event", "从每条事件开始计时"),
      t(
        "Ask whether one fixed delay after each decision could have produced all saved matches. This does not model a single wall-clock snapshot, nearest-time matching, corrections that retract facts or a rolling time-to-live.",
        "检查每条事件都延迟同样时长后，是否能得到所有保存结果。模型不适用于同一自然时刻的批量快照、最近邻匹配、撤销记录或带失效期的版本。",
      ),
    );
    part(
      t("Read the timeline", "读懂时间轴"),
      t(
        "Mint bars show delays that match each saved entry. The gold line marks the delay in use. A closed bar starts at its left edge and stops just before the right edge. An arrow continues forever. Change the unit for a different grid. Arrow buttons jump to revision changes.",
        "绿色区间表示可复现该条记录的延迟，金线表示当前选择。区间含左端点，不含右端点。向右箭头表示一直有效。切换单位会改变允许的步长，两侧按钮跳到版本变化的位置。",
      ),
    );
    part(
      t("Check the evidence", "复核证据"),
      t(
        "A conflict set cannot be explained at any shared delay. Every member is necessary for this specific set. Other conflicts may exist. A gap between saved IDs always has a witness of at most two rows. A repeated value can need more.",
        "冲突组不能由统一延迟解释。组内每一行都不可少，整份文件还可能有别的冲突组。按版本号核对时最多两行就能证明冲突，重复出现的值则可能需要更多行。",
      ),
    );
    part(
      t("Blanks and revisions", "空值与版本"),
      t(
        "An empty saved cell means an explicit no-match. Omit the saved column to compare replay with hindsight only. Revisions must be unique within an entity. Effective time breaks ties first, then availability. Identical pairs of times for one entity are rejected.",
        "保存列的空单元格表示明确未匹配。省略整列时仅比较回放与事后结果。各对象内的版本号须唯一。优先看生效时间，再看可用时间。同一对象两个时间完全相同的版本会被拒绝。",
      ),
    );
    part(
      t("Exact amounts, when appropriate", "何时可以汇总金额"),
      t(
        "Use decimal mode only when amounts share a unit and can be added. Aggregates include only rows available on both sides. Gross change adds absolute differences. Times and amounts in an imported file are declarations, not verified facts.",
        "仅在单位相同、各项可相加时选择十进制汇总。只统计两侧均有值的记录，绝对变化合计逐笔累加差额的绝对值。导入的时间和金额来自文件，工具不会验证其真实性。",
      ),
    );
    part(
      t("Private by default", "本机处理"),
      t(
        "No upload, account, analytics or persistent storage. Refresh to clear imported data. Raw IDs and values appear on your screen. Exported counts, row positions and relative times can still reveal patterns. Review before sharing.",
        "无需上传或登录，不含埋点，不持久保存。刷新可清除导入数据。界面会显示原始标识和值。导出的数量、行号和相对时间仍可能透露规律，分享前请检查。",
      ),
    );
    part(
      t("Input limits", "输入限制"),
      t(
        "Each input allows 12 MiB, 100,000 rows, 256 columns and one million cells. Limit 350,000 match windows. Use ISO times with Z or an offset, up to millisecond precision. Use an ordinary XLSX with text timestamps, no formulas or merged cells. XML parsing uses saxes 6.0.0 and xmlchars 2.2.0. License texts are embedded.",
        "每份文件上限为 12 MiB、10 万行、256 列、100 万个单元格。最多 35 万个匹配区间。ISO 时间须带 Z 或偏移量，最细到毫秒。普通 XLSX 的时间须为文本，不能有公式或合并单元格。XML 由 saxes 6.0.0 和 xmlchars 2.2.0 解析，许可证已内嵌。",
      ),
    );
    body.append(button(t("Download example workbook", "下载示例工作簿"), workbook, "outline", "download"));
  }
  const fixtureBytes = () => Uint8Array.from(atob(fixtures.workbook), (c) => c.charCodeAt(0));
  function workbook() {
    download(
      "shipping.xlsx",
      fixtureBytes(),
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
  }
  function exportDialog() {
    const body = dialog(t("Export review", "导出核对结果"));
    body.append(
      el(
        "p",
        "notice",
        t(
          "No source identifiers, raw values or calendar dates are exported. Review relative times, counts and aggregate amounts before sharing.",
          "报告省略原始标识、单笔数值和日历日期。相对时间、数量和金额汇总仍可能透露信息，请检查后再分享。",
        ),
      ),
    );
    const save = (name, data) =>
      download(name + ".json", JSON.stringify(data, null, 2) + "\n", "application/json");
    body.append(
      action(
        t("Counts JSON", "计数 JSON"),
        t(
          "Summary and replay settings. No totals or row positions.",
          "检查结果和回放设置，不含金额和行号。",
        ),
        () => save("counts", O.counts(model, state)),
      ),
    );
    body.append(
      action(
        t("Detailed JSON", "详细 JSON"),
        t(
          "Record numbers, delays and paired totals when enabled.",
          "包含记录号、延迟和启用后的成对金额统计。",
        ),
        () => save("report", O.detail(model, state)),
      ),
    );
    const err = el("div", "error");
    err.role = "alert";
    if (model.solution?.proof.length) {
      body.append(
        action(
          t("Conflict check SQL", "冲突复核 SQL"),
          t(
            "Runs in SQLite and DuckDB. Uses aliases and relative delay windows. Verifies the conflict, not how the windows were derived.",
            "可在 SQLite 和 DuckDB 运行。仅含代号和相对延迟。核对区间是否冲突，不能验证区间来源。",
          ),
          () => {
            try {
              download("conflict.sql", O.proofSQL(model));
            } catch (e) {
              err.textContent = readable(e);
            }
          },
        ),
      );
    }
    body.append(err);
    if (sample) {
      const en = sample === "aligned" ? "compatible" : sample === "values" ? "values" : "events";
      const hn = sample === "values" ? "changes" : "history";
      body.append(
        el("h3", "gap", t("Synthetic example files", "虚构的示例文件")),
        el(
          "div",
          "group gap",
          ...[en, hn].map((name) =>
            button(
              name + ".csv",
              () => download(name + ".csv", fixtures[name] + "\n", "text/csv;charset=utf-8"),
              "outline",
              "download",
            ),
          ),
        ),
      );
      if (sample === "shipping") body.append(button("shipping.xlsx", workbook, "outline gap", "download"));
    }
  }
  function renderAll() {
    nav();
    intro();
    options(
      $("grid"),
      W.steps.map((step, i) => [step, units()[i]]),
      model.step,
    );
    filterMenu();
    plot();
    proof();
    updatePlot();
    money();
    ledger();
  }
  function start(importData) {
    openImport = importData;
    $("dismiss").onclick = () => $("modal").close();
    $("modal").addEventListener("close", () => {
      if (!$("modal").open) $("dialog-body").replaceChildren();
    });
    $("reset").onclick = () => refresh(0);
    $("back").onclick = () => {
      if (state.previous !== null) refresh(state.previous);
    };
    $("forward").onclick = () => {
      if (state.next !== null) refresh(state.next);
    };
    $("scrub").oninput = () => {
      const val = Number($("scrub").value) / Number($("scrub").max);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => refresh(Math.round(val * (domain / model.step)) * model.step));
    };
    $("grid").onchange = () => {
      const step = Number($("grid").value),
        lag = Math.floor(state.lag / step) * step;
      cancelAnimationFrame(frame);
      model = R.plan(model.data, step);
      state = R.snapshot(model, lag);
      active = null;
      ledgerPage = 0;
      plotPage = 0;
      renderAll();
    };
    const input = $("delay");
    function validate() {
      const lag = Number(input.value) * model.step;
      input.setCustomValidity(
        /^\d{1,15}$/.test(input.value) && lag <= W.maxLag
          ? ""
          : t("Enter whole units in range.", "请填写范围内的非负整数。"),
      );
      return lag;
    }
    input.oninput = validate;
    input.onchange = () => {
      const lag = validate();
      if (input.reportValidity()) refresh(lag);
    };
    input.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        input.onchange();
        input.select();
      }
      if (e.key === "Escape") {
        input.value = String(state.lag / model.step);
        validate();
      }
    };
    $("search").oninput = $("filter").onchange = () => {
      ledgerPage = 0;
      ledger();
    };
    let narrow = false;
    window.addEventListener("resize", () => {
      const width = $("scrub").clientWidth < 265;
      if (width !== narrow) {
        narrow = width;
        scale();
        updatePlot();
      }
    });
    loadSample(sample);
    narrow = $("scrub").clientWidth < 265;
  }
  return {
    start,
    $,
    el,
    t,
    label,
    button,
    select,
    options,
    dialog,
    action,
    readable,
    fixtureBytes,
    workbook,
    replace,
  };
})();

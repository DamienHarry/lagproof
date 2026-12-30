/* Import into a staging dialog. The active audit survives a cancel or failure. */
"use strict";
(() => {
  const { $, el, t, label, button, select, action, dialog, workbook, fixtureBytes, replace, readable } =
    LagUI;
  const textTitle = (side) => (side === "events" ? t("Events", "事件表") : t("History", "历史表"));
  const field = (title, control) => el("label", "field", el("span", "", title), control);
  function open() {
    const root = dialog(t("Import two tables", "导入两张表"), true);
    const outer = el("div"),
      error = el("div", "error"),
      footer = el("div", "buttons");
    error.setAttribute("role", "alert");
    root.append(outer, error, footer);
    const alive = () => $("modal").open && outer.isConnected;
    const warn = (msg) => {
      error.textContent = msg;
      if (msg) error.scrollIntoView({ block: "nearest" });
    };
    const dismiss = button(t("Cancel", "取消"), () => $("modal").close(), "outline");
    function stage(nodes, buttons, focus = true) {
      warn("");
      outer.replaceChildren(...nodes);
      footer.replaceChildren(...buttons);
      root.scrollTop = 0;
      if (focus) {
        const head = outer.querySelector("h3");
        if (head) {
          head.tabIndex = -1;
          head.focus({ preventScroll: true });
        }
      }
    }
    let busy = false;
    async function guard(fn) {
      if (busy) return;
      busy = true;
      warn("");
      const widgets = Array.from(root.querySelectorAll("input,textarea,button,select")).filter(
        (n) => !n.disabled && n !== dismiss,
      );
      for (const n of widgets) n.disabled = true;
      root.setAttribute("aria-busy", "true");
      try {
        await fn();
      } catch (e) {
        if (alive()) warn(readable(e));
      } finally {
        busy = false;
        root.removeAttribute("aria-busy");
        for (const n of widgets) n.disabled = false;
      }
    }
    const help = el(
      "p",
      "muted",
      t(
        "Choose two files, paste two tables, or put a workbook with two sheets on the left. Your data stays in this tab.",
        "可选两份文件、粘贴两张表，或在左侧选择含两张表的工作簿。数据只在当前标签页内处理。",
      ),
    );
    const sample = el(
      "div",
      "group gap",
      button(
        t("Try a sample workbook", "试用示例工作簿"),
        () =>
          guard(async () => {
            const book = await SheetBook.open(fixtureBytes());
            if (alive()) pick([{ book }, { book }], true, true);
          }),
        "outline",
        "list",
      ),
      button(t("Download sample", "下载示例"), workbook, "link", "download"),
    );
    const separator = select(
      [
        ["auto", t("Detect from header", "从表头识别")],
        ["comma", t("Comma", "逗号")],
        ["tab", t("Tab", "制表符")],
        ["semicolon", t("Semicolon", "分号")],
        ["pipe", t("Vertical bar", "竖线")],
      ],
      "auto",
    );
    const separatorLine = field(t("Text separator", "文本分隔符"), separator);
    const limits = el(
      "small",
      "excel-note",
      t(
        "Use UTF-8 text or plain XLSX up to 12 MiB each. Keep timestamps as ISO text with Z or an offset. Use stored values without formulas or merged cells.",
        "每份 UTF-8 文本或普通 XLSX 最多 12 MiB。时间须为带 Z 或时区偏移的 ISO 文本。请使用纯值，去除公式和合并单元格。",
      ),
    );
    const specs = el(
      "details",
      "gap",
      el("summary", "", t("Expected columns", "列名示例")),
      el("p", "", el("code", "", "event_id, entity, decision_at, used_revision")),
      el("p", "", el("code", "", "entity, effective_at, available_at, revision, value")),
      el(
        "p",
        "",
        t(
          "Headers can be mapped. Replace used_revision with used_value for a price-only log. Omit the saved column for a hindsight comparison.",
          "可在后面映射自定义列名。只存价格时可用 used_value 替换 used_revision。省略保存列时仅比较回放与事后结果。",
        ),
      ),
    );
    const panes = ["events", "history"].map((side, i) => {
      const box = el("div", "drop");
      const file = el("input"),
        paste = el("textarea");
      file.type = "file";
      file.accept = ".csv,.tsv,.txt,.xlsx,.psv";
      file.id = "file-" + side;
      paste.id = "paste-" + side;
      paste.autocomplete = "off";
      paste.spellcheck = false;
      paste.placeholder = i
        ? t("Paste history with a header…", "粘贴含表头的历史表…")
        : t("Paste events with a header…", "粘贴含表头的事件表…");
      label(file, textTitle(side) + t(" file", "文件"));
      label(paste, paste.placeholder);
      const selected = el("small");
      let source = null;
      function set(value) {
        source = value || null;
        selected.textContent = source ? source.name : "";
        if (source) paste.value = "";
        warn("");
      }
      file.onchange = () => set(file.files[0]);
      paste.oninput = () => {
        file.value = "";
        set(null);
      };
      box.ondragover = (e) => {
        e.preventDefault();
        if (!busy) box.classList.add("hover");
      };
      box.ondragleave = () => box.classList.remove("hover");
      box.ondrop = (e) => {
        e.preventDefault();
        box.classList.remove("hover");
        if (busy) return;
        if (e.dataTransfer.files.length !== 1) {
          warn(t("Drop one file in each area.", "每个区域请放一个文件。"));
          return;
        }
        file.value = "";
        set(e.dataTransfer.files[0]);
      };
      box.append(
        el("h3", "", textTitle(side)),
        file,
        selected,
        el("small", "", t("or paste below", "或在下方粘贴")),
        paste,
      );
      return { box, source: () => source, paste };
    });
    const sources = el("div", "load-columns gap", ...panes.map((p) => p.box));
    async function read(pane) {
      const input = pane.source();
      if (!input) {
        const raw = pane.paste.value;
        if (!raw.trim()) return null;
        if (raw.length > Tables.limits.bytes || new TextEncoder().encode(raw).length > Tables.limits.bytes)
          throw new Tables.DataError("large");
        return { table: Tables.parse(raw, separator.value) };
      }
      if (input.size > Tables.limits.bytes) throw new Tables.DataError("large");
      const data = new Uint8Array(await input.arrayBuffer());
      if (/\.xlsx$/i.test(input.name)) return { book: await SheetBook.open(data) };
      return { table: Tables.parse(Tables.decode(data), separator.value) };
    }
    const back = () => button(t("Change inputs", "更换输入"), () => initial(), "outline", "prev");
    function initial(focus = true) {
      const next = button(
        t("Review inputs", "检查输入"),
        () =>
          guard(async () => {
            const data = [];
            for (const [i, pane] of panes.entries()) {
              try {
                data.push(await read(pane));
              } catch (e) {
                if (alive()) warn(textTitle(i ? "history" : "events") + " · " + readable(e));
                return;
              }
              if (!alive()) return;
            }
            if (!data[0] || (!data[1] && !data[0].book)) {
              warn(
                t(
                  "Provide both tables or use one workbook in Events.",
                  "请提供两张表，或在事件表区域选择一个工作簿。",
                ),
              );
              return;
            }
            const shared = !data[1];
            if (shared) data[1] = data[0];
            if (data.some((r) => r.book)) pick(data, shared, false);
            else
              mapping(
                data.map((r) => r.table),
                [],
                false,
                initial,
              );
          }),
        "primary",
        "arrow",
      );
      next.id = "review-input";
      stage([help, sample, sources, separatorLine, limits, specs], [dismiss, next], focus);
    }

    function pick(data, shared, demo) {
      const blocks = el("div", "load-columns gap");
      const choices = data.map((src, i) => {
        const panel = el("div", "drop", el("h3", "", textTitle(i ? "history" : "events")));
        blocks.append(panel);
        if (!src.book) {
          panel.append(el("p", "muted", src.table.rows.length + t(" rows", " 行")));
          return null;
        }
        const sheets = src.book.sheets,
          preferred = i ? "History" : "Events";
        const selected = sheets.includes(preferred)
          ? preferred
          : !shared && sheets.length === 1
            ? sheets[0]
            : "";
        const menu = select([["", t("Choose…", "请选择…")], ...sheets.map((n) => [n, n])], selected);
        menu.id = i ? "sheet-history" : "sheet-events";
        panel.append(field(t("Sheet", "工作表"), menu));
        if (src.book.hiddenSheets)
          panel.append(el("small", "", t("Hidden sheets are excluded.", "隐藏工作表不参与。")));
        return menu;
      });
      const submit = button(
        t("Map columns", "映射列"),
        () =>
          guard(async () => {
            if (choices.some((n) => n && !n.value)) {
              warn(t("Select a visible sheet in both panels.", "请为两张表各选一个可见工作表。"));
              return;
            }
            if (shared && choices[0].value === choices[1].value) {
              warn(t("Select two different sheets.", "请选两张不同的工作表。"));
              return;
            }
            const tables = [],
              notes = [];
            for (const [i, s] of data.entries()) {
              if (!s.book) {
                tables.push(s.table);
                continue;
              }
              try {
                const result = await s.book.read(choices[i].value);
                if (!alive()) return;
                tables.push(result.table);
                if (result.hidden)
                  notes.push(
                    textTitle(i ? "history" : "events") +
                      t(" includes hidden rows or columns.", "包含隐藏行或列。"),
                  );
              } catch (e) {
                if (alive()) warn(textTitle(i ? "history" : "events") + " · " + readable(e));
                return;
              }
            }
            mapping(tables, notes, demo, () => pick(data, shared, demo));
          }),
        "primary",
        "arrow",
      );
      submit.id = "read-sheets";
      stage([el("h3", "", t("Choose sheets", "选择工作表")), blocks, limits], [back(), submit]);
    }

    function mapping(tables, notes, demo, previous) {
      const blocks = el("div", "load-columns gap");
      const modeSelect = select(
        [
          ["", t("Choose a field…", "选择保存字段…")],
          ["revision", t("Saved revision", "已保存版本号")],
          ["value", t("Saved value", "已保存值")],
          ["none", t("No saved result", "没有保存结果")],
        ],
        "",
      );
      modeSelect.id = "input-mode";
      const inputs = { events: {}, history: {} };
      const [a, b] = tables;
      const revision = a.index.has("used_revision"),
        value = a.index.has("used_value");
      modeSelect.value = revision && value ? "" : revision ? "revision" : value ? "value" : "none";
      const savedLine = field(t("Match against", "核对依据"), modeSelect);
      const savedFields = {};
      for (const [i, side] of ["events", "history"].entries()) {
        const src = tables[i];
        const box = el(
          "div",
          "drop",
          el("h3", "", textTitle(side) + " · " + src.rows.length + t(" rows", " 行")),
        );
        for (const key of LagReplay.fields[side]) {
          const input = select(
            [["", t("Choose…", "请选择…")], ...src.header.map((h) => [h, h])],
            src.index.has(key) ? key : "",
          );
          input.id = "map-" + side + "-" + key;
          const f = field(key, input);
          box.append(f);
          inputs[side][key] = input;
          if (key.startsWith("used_")) savedFields[key] = f;
        }
        blocks.append(box);
      }
      const setVisibility = () => {
        for (const [key, node] of Object.entries(savedFields))
          node.hidden = key !== "used_" + modeSelect.value;
      };
      setVisibility();
      modeSelect.onchange = setVisibility;
      const numeric = el("input");
      numeric.type = "checkbox";
      numeric.id = "decimal";
      numeric.checked = demo;
      const decimals = el(
        "label",
        "check",
        numeric,
        el(
          "span",
          "",
          t(
            "Compare exact decimals and sum paired amounts in one unit.",
            "按精确十进制比较，并汇总同单位的成对金额。",
          ),
          el(
            "small",
            "under",
            t(
              "Otherwise 13.00 and 13 are different text values. A blank saved cell always means no match.",
              "未勾选时 13.00 和 13 是不同的文本。保存列留空始终表示未匹配。",
            ),
          ),
        ),
      );
      const apply = button(
        t("Replay", "开始回放"),
        () =>
          guard(async () => {
            const mode = modeSelect.value;
            if (!mode) {
              warn(t("Choose which saved field to check.", "请指定用哪一个保存字段核对。"));
              return;
            }
            const map = { events: {}, history: {} };
            for (const [side, fields] of Object.entries(inputs))
              for (const [key, menu] of Object.entries(fields)) {
                if (key.startsWith("used_") && key !== "used_" + mode) continue;
                if (!menu.value) {
                  warn(textTitle(side) + " · " + key + t(" needs a column.", " 需要选择对应列。"));
                  return;
                }
                map[side][key] = menu.value;
              }
            const data = LagReplay.prepare(a, b, { mode, map, numeric: numeric.checked });
            if (!alive()) return;
            replace(data, "", demo ? 60000 : 1);
            $("modal").close();
            $("headline").focus();
          }),
        "primary",
        "clock",
      );
      apply.id = "apply-input";
      stage(
        [
          el("h3", "", t("Map your columns", "映射输入列")),
          el(
            "p",
            "muted",
            t(
              "Match exact fields. Extra columns are ignored. No saved result compares replay with hindsight only.",
              "逐项选择对应列，额外列将被忽略。没有保存结果时仅比较回放和事后结果。",
            ),
          ),
          ...notes.map((msg) => el("p", "notice", msg)),
          savedLine,
          blocks,
          decimals,
        ],
        [button(t("Back", "返回"), () => previous(), "outline", "prev"), apply],
      );
    }
    initial(false);
  }
  LagUI.start(open);
})();

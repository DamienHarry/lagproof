# LagProof

**一张报价表，能用同样的刷新延迟重现吗？** 导入订单和费率历史，查看哪段延迟能复现最多记录，以及哪几行足以排除统一延迟。

[试试六笔运费](https://damienharry.github.io/DamienHarry/demos/lagproof/#zh) · [三张发票](https://damienharry.github.io/DamienHarry/demos/lagproof/#values-zh) · [English](README.md) · [命令行与 CI](docs/automation.md) · [算法与假设](docs/method.md)

[![六笔报价中，一笔要求延迟小于两小时，另一笔至少需要三小时。统一延迟最多只能复现五笔。](docs/zh.png)](https://damienharry.github.io/DamienHarry/demos/lagproof/#zh)

下单时能看到的六笔运费合计 **108**。用事后修订的价格重算，合计还是 **108**。逐笔检查后才发现，一笔涨了 8，一笔降了 8，另有两笔只改了版本号。

- `Q-104` 保存的是原价，报价后不到 **2 小时**才能选到它。
- `Q-218` 保存的是补录价，报价后至少 **3 小时**才可用。
- 六笔单独都能复现。统一延迟最多只能复现 **5 笔**。试试「1 小时」和「3 小时」，看看哪笔对不上。

允许不同订单有不同的延迟时，按整分钟计，最窄范围是 **1 小时 59 分钟至 3 小时**，相差 61 分钟。[只改一个保存的版本号](https://damienharry.github.io/DamienHarry/demos/lagproof/#aligned-zh)，六笔就可以在延迟 1 小时至不足 2 小时时同时复现。

## 两种用法

**浏览器**　打开 [index.html](index.html)，用 GitHub 的「Download raw file」保存。在本机用浏览器打开，切换至「中文」。选择「导入 → 试用示例工作簿」，或者打开 [shipping.xlsx](examples/shipping.xlsx)。无需服务器、注册或安装依赖。

**命令行**　用 Node.js 22.12 或更高版本，在项目目录运行下列命令。

```sh
node lagproof.cjs examples/shipping.xlsx --step m --lag 90m --decimal
node lagproof.cjs examples/events.csv examples/history.csv --step m --format report
node lagproof.cjs examples/compatible.csv examples/history.csv --lag 90m --require current
```

第一条命令显示 5 条吻合、2 段最佳区间和 2 条冲突记录。第二条输出每行的精确时间区间及来源记录号。第三条检查修正后的报价，退出码为 0。

**与构建报告一起审查**　在「导出 → 计数 JSON」保存报告，交给 [BuildSlip](https://damienharry.github.io/DamienHarry/demos/buildslip/#lag-zh) 和其他检查一起审阅。六笔报价逐笔都能复现，统一延迟下至少一笔无法复现。用 `maxUnreproducibleRows` 限制这个数量。要检查所选延迟本身，请用 LagProof 的 `--require current`。

## 只保存了金额怎么办

价格改过又恢复，就可能出现多个可行区间。在[三张发票示例](https://damienharry.github.io/DamienHarry/demos/lagproof/#values-zh)中，任意两张都能同时吻合，三张却不能。

| 发票 | 可以复现保存金额的延迟 |
| --- | --- |
| INV-01 | 小于 1 小时，或至少 2 小时 |
| INV-02 | 小于 2 小时 |
| INV-03 | 至少 1 小时 |

依次点「略去」按钮，试试 0、1、2 小时的延迟。每次都有不同的两张发票对上，时间轴上方仍统计整个文件。

「导出 → 冲突复核 SQL」会生成一条只读查询。用 SQLite 或 DuckDB 运行，每行的 `impossible` 和 `necessary` 都应为 1，表示整个冲突组无法复现，且组内每一条都不可少。文件用代号替换标识，省略日期和原始价格。相对时间和数量仍可能敏感，分享前请检查。

```sh
node lagproof.cjs examples/values.csv examples/changes.csv --format proof > conflict.sql
```

这条查询只复核导出的时间区间。要从原始数据核对每笔选择，请使用[参考查询](docs/replay.sql)。

## 输入格式

| 表格 | 必填列 |
| --- | --- |
| [事件表](examples/events.csv) | `event_id`、`entity`、`decision_at` |
| [历史表](examples/history.csv) | `entity`、`effective_at`、`available_at`、`revision`、`value` |

检查已保存的结果时，在事件表加入 `used_revision` 或 `used_value`。其他列会被忽略。

事件发生在 `t` 时，只考虑在 `t` 时已经生效、并且在 `t + 延迟` 时已可用的版本。先选生效时间最晚的，再选可用时间最晚的。延迟再长也不能选到事件之后才生效的价格。事后结果使用输入历史中所有已经生效的版本，允许晚录入的修订参与。

- ISO 时间必须带秒和时区，例如 `2026-03-02T11:00:00+02:00`，精确到毫秒。事件编号全表唯一，版本号在同一对象内唯一。同一对象出现两个时间都相同的版本时会报错。
- 保存列的空单元格代表当时明确没有匹配结果。省略整列时只比较回放与事后版本。当前模型不处理撤销、删除和有效期。
- 默认按文本精确匹配。金额单位一致且可相加时启用 `--decimal`，只汇总两侧都有值的记录。没有匹配的行不会被当作零。
- 支持 UTF-8 文本，分隔符可用逗号、制表符、竖线或分号。普通 XLSX 中的时间要存为文本。不能有公式或合并单元格，隐藏行列仍参与。支持网页列名映射和命令行 `--map`。[输入限制](docs/method.md) · [读取器来源及许可](THIRD_PARTY.md)

能复现说明这种解释可行。出现冲突时，请进一步检查延迟是否分批变化、历史是否完整、时间戳是否准确，以及实际匹配规则是否相同。工具无法独立证明生产系统当时拿到了什么数据。

## 自行复核

```sh
node build.cjs --check
node --test *.test.cjs
python3 -B tools/crosscheck.py
node tools/benchmark.cjs
```

默认 SQL 对照只需 Python 3.10+、SQLite 和 Node。程序核对 59,520 次匹配和 200 份冲突查询。[扩大验证规模](CONTRIBUTING.md)后，SQLite 和 DuckDB 各核对 744,000 次匹配。压力测试让 10 万个事件共用 10 万条历史版本。

[GitHub Action 用法](docs/automation.md) · [提交可复现样例](CONTRIBUTING.md) · [MIT 许可](LICENSE)

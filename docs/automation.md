# Check a saved join in CI

[Home](../README.md) · [中文](../README.zh-CN.md) · [Delay model](method.md)

A decision log can pass one test and fail another. Choose the question that belongs in your pipeline.

| Requirement | Meaning | Example |
| --- | --- | --- |
| `common` | One allowed delay exists that fits every saved entry. | Check whether a documented rule could explain the export. |
| `current` | The specific delay given by `--lag` fits every saved entry. | Verify the promised 90-minute refresh. |
| `stable` | The selected revision equals hindsight on every row. | Check whether later data in this file could change any selected revision. |

When a row has no revision in either view, it passes `stable`. A late first match fails it. A revision change that preserves the amount also fails it. Without saved evidence only `stable` is available.

## CLI

Run from the project folder with Node.js 22.12 or later. There are no npm packages to install.

```sh
node lagproof.cjs examples/events.csv examples/history.csv --lag 90m --step m
node lagproof.cjs examples/compatible.csv examples/history.csv --lag 90m --step m --require current
node lagproof.cjs examples/shipping.xlsx --decimal --format report
node lagproof.cjs examples/values.csv examples/changes.csv --format proof > conflict.sql
```

The CLI emits counts by default. The exit code is **0** on a valid review, **1** if the requested test fails and **2** for invalid data, options or incompatible exports. A failed requirement still prints the requested report. A conflict-free review has no proof to export.

| Option | Contract |
| --- | --- |
| `--mode auto` | Detect `used_revision` or `used_value`. With both columns, choose `revision` or `value` explicitly. Choose `none` to ignore both. |
| `--lag 90m` | Nonnegative whole units of `ms`, `s`, `m`, `h` or `d`. Default 0. A day is exactly 86,400 seconds. |
| `--step m` | Allowed delay unit of `ms`, `s`, `m` or `h`. Default `ms`. The selected delay must already lie on the grid. |
| `--decimal` | Parse amounts and saved values as exact base-ten numbers. IDs always stay text. |
| `--events-sheet`, `--history-sheet` | Visible sheet names. When using just one workbook the defaults are `Events` and `History`. For separate files with several visible sheets, supply the name. |
| `--separator` | For text inputs. Use `auto`, `comma`, `tab`, `semicolon` or `pipe`. Auto reads each header independently. |
| `--map file.json` | A UTF-8 JSON object up to 64 KiB. Unspecified fields keep their canonical headers. |
| `--format` | `counts`, `report` or `proof`. Only `proof` emits SQL. |
| `--require` | `common`, `current` or `stable`. Omit it for a diagnostic run. |

Save a map like this to use custom headers. Each role needs its own input column.

```json
{
  "events": {
    "event_id": "quote_number",
    "entity": "service",
    "decision_at": "quoted_at",
    "used_revision": "selected_rate"
  },
  "history": {
    "entity": "service_code",
    "available_at": "loaded_at",
    "value": "fee"
  }
}
```

## GitHub Action

The included [action](../action.yml) runs on Node 24. This example checks a current replay. Use a reviewed full commit SHA when adopting an action in another repository.

```yaml
name: Verify rates
on: [pull_request]
permissions:
  contents: read
jobs:
  audit:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1
        with:
          persist-credentials: false
      - uses: DamienHarry/lagproof@79463d2ad95f8f19f619531aebe2059976a2eaa7
        id: replay
        with:
          events: data/quotes.csv
          history: data/rates.csv
          mode: revision
          step: m
          lag: 90m
          require: current
          enforce: "true"
```

Give the action paths relative to the workspace. It requires regular files and rejects symlinks and parent components. Use a stable checkout. For a single workbook, pass its path as `events` and omit `history`. Select sheets with `events_sheet` and `history_sheet`. Optional inputs include `map`, `decimal` and `language` (`en` or `zh-CN`).

The default rule is `common`. With `enforce: "false"`, a failed condition produces a warning and `pass=false`. Malformed inputs always fail the step. Outputs include `events`, `current_misses`, `minimum_misses`, `unreachable` and `revised`. The three saved-match counts are empty without evidence. Summary and outputs omit source text, amounts, paths and filenames. Run locally if a count alone could disclose information.

## Report fields

The `lagproof.counts.v1` object includes the selected grid and delay, total rows, saved evidence counts and a comparison against hindsight. A missing saved column yields `saved: null`. A failed `common` check implies that at least `events - saved.maximumMatched` recorded entries must disagree at every fixed delay.

The `lagproof.report.v1` object embeds those counts. Event and history record numbers start at 2 because the header is record 1. Each interval is `[start, stop)` in milliseconds. A null stop continues forever. `bestWindows` includes every optimal range, even when the rows achieving the optimum vary within it. A score of zero means all delays are equally bad. The field `narrowestInclusiveBandMs` instead includes both endpoints and allows different delays per row. It is null when at least one entry is unreachable.

The SQL export replaces conflict members with sequential aliases and includes relative windows and omission delays. Run it with SQLite 3.25+ or DuckDB. It checks a self-contained interval claim. Validate the underlying time and identity data separately. Review all exports before sharing.

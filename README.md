# LagProof

**Can one refresh delay explain every saved price?** Drop in the order log and the rate history. LagProof finds the best delays and gives you the rows that rule out a perfect replay.

[Try six shipping quotes](https://damienharry.github.io/DamienHarry/demos/lagproof/) · [Three invoices](https://damienharry.github.io/DamienHarry/demos/lagproof/#values) · [中文](README.zh-CN.md) · [CLI and CI](docs/automation.md) · [How it works](docs/method.md)

[![Six shipping quotes. One needs a delay below two hours and another needs three hours or more. Five can agree at once.](docs/en.png)](https://damienharry.github.io/DamienHarry/demos/lagproof/)

The quotes total **108** at decision time. The latest corrections also total **108**. Two prices moved by 8 in opposite directions and two other rates changed revision without changing price.

- `Q-104` needs the old rate, available for **less than two hours** after its quote.
- `Q-218` needs a correction released **three hours** after its quote.
- Every saved revision was possible in isolation. At most **five of six** agree at a fixed delay. Try the first hour, then the third. A different quote disagrees each time.

With whole-minute delays, the narrowest band covering all six is **1 h 59 min through 3 h**. Allowing a different delay per quote would require at least 61 minutes of variation. [Change just one saved ID](https://damienharry.github.io/DamienHarry/demos/lagproof/#aligned) and the entire log fits from one hour up to, but excluding, two.

## Run it locally

Save [index.html](index.html) with GitHub's **Download raw file** button. Open the file in a recent browser. Choose **Import → Try a sample workbook** or use [shipping.xlsx](examples/shipping.xlsx). No server, account or package install is needed. Inputs stay in the tab.

For the command line, use Node.js 22.12 or later from the project folder.

```sh
node lagproof.cjs examples/shipping.xlsx --step m --lag 90m --decimal
node lagproof.cjs examples/events.csv examples/history.csv --step m --format report
node lagproof.cjs examples/compatible.csv examples/history.csv --lag 90m --require current
```

The first run reports five matches, two optimal delay windows and two rows in the conflict. The second prints exact windows and record numbers. The third returns success.

**Review it alongside a build.** Save **Export → Counts JSON** or redirect the default CLI output. [BuildSlip](https://damienharry.github.io/DamienHarry/demos/buildslip/#lag) can compare the minimum misses at one shared delay with `maxUnreproducibleRows`. The six quotes give one miss even though all six are possible individually. Use `--require current` in LagProof to check the selected delay itself.

## Only have prices?

A price can change and then come back. [Three invoices](https://damienharry.github.io/DamienHarry/demos/lagproof/#values) demonstrate why testing every pair can miss a conflict.

| Invoice | When the saved amount matches |
| --- | --- |
| INV-01 | Before 1 h, then again from 2 h onward |
| INV-02 | Before 2 h |
| INV-03 | From 1 h onward |

At **0 h**, **1 h** and **2 h**, a different pair agrees. No delay fits all three. Click **Skip** on each invoice to try the other two. The full-file counter stays visible.

[![The first saved amount briefly disappears. At the one-hour mark only invoices 2 and 3 match.](docs/three.png)](https://damienharry.github.io/DamienHarry/demos/lagproof/#values)

Share a smaller question with a teammate. **Export → Conflict check SQL** gives them a read-only query for SQLite or DuckDB. It verifies the exported intervals, including a witness for every omitted row. The query omits names, source timestamps and prices. Relative timings and group size can still be sensitive.

```sh
node lagproof.cjs examples/values.csv examples/changes.csv --format proof > conflict.sql
sqlite3 :memory: < conflict.sql
```

Expect `impossible = 1` and `necessary = 1` on every line. The query checks the conflict in the intervals. To validate the join against source records, use the separate [reference join](docs/replay.sql).

## Inputs

| Table | Required columns |
| --- | --- |
| [Events](examples/events.csv) | `event_id`, `entity`, `decision_at` |
| [History](examples/history.csv) | `entity`, `effective_at`, `available_at`, `revision`, `value` |

Add `used_revision` or `used_value` to the event table to test a saved result. Extra columns are ignored.

**At a decision time** `t`, use only revisions effective by `t` and available by `t + delay`. Choose the latest effective time, then the latest availability. A later delay cannot admit a future-effective rate. Hindsight means the highest-priority effective revision in the supplied history, including late releases.

- Show timestamps as ISO text with seconds and a zone, for example `2026-03-02T11:00:00+02:00`. Precision up to milliseconds. Use unique event IDs and unique revision IDs per entity. Equal time pairs on one entity are rejected.
- A blank saved cell means the join returned no row. Omit the whole saved column for a hindsight-only comparison. Missing input values, deleted records and retractions have different meanings. This model does not implement retractions or expiry.
- Match text exactly by default. Use `--decimal` when the amounts can be added in one unit. Paired totals omit rows missing on either side. The examples use exact decimals for display.
- Use UTF-8 CSV, TSV, pipe or semicolon text or ordinary XLSX. Map custom headers in the browser or use `--map`. Workbook times must be text. Formulas and merged cells are rejected. Hidden rows and columns participate. [Limits and assumptions](docs/method.md) · [Reader notices](THIRD_PARTY.md)

A compatible log is one possible explanation under this rule. A conflict can mean different delays, incomplete history, a different join policy or incorrect timestamps. It cannot by itself establish what a production system knew.

## Reproduce the checks

```sh
node build.cjs --check
node --test *.test.cjs
python3 -B tools/crosscheck.py
node tools/benchmark.cjs
```

The SQL comparison uses only Python 3.10+, SQLite and Node. It checks 59,520 individual lookups and 200 exported conflict sets. A larger [reproducible run](CONTRIBUTING.md) compared 744,000 lookups with both SQLite and DuckDB. The stress case gives 100,000 events the same long history of 100,000 revisions.

[Use the GitHub Action](docs/automation.md) · [Contribute a case](CONTRIBUTING.md) · [MIT license](LICENSE)

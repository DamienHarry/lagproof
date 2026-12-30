# Contributing to LagProof

[Home](README.md) · [中文](README.zh-CN.md) · [Time model](docs/method.md)

## A useful bug report

A synthetic two-event example often suffices. Include the decision instants, effective dates, release times, saved evidence, delay grid and expected winning revision at one cutoff. If a renamed example still exposes business timing, shift the timestamps or make a new example. Avoid sharing production workbooks, identifiers, account information and private amounts.

The browser and CLI share [the replay index](src/replay.js), [interval solver](src/windows.js) and [report writers](src/report.js). Edit the source files and regenerate the page. The XML vendor bundle has its own [reviewed build](THIRD_PARTY.md).

```sh
node build.cjs
node build.cjs --check
node --test *.test.cjs
python3 -B tools/crosscheck.py
```

The core build needs Node 22.12 or later. The independent comparison needs Python 3.10+ with SQLite. CI uses Node 22 and 24. Tests include 2,400 generated interval families checked against every grid point and possible band, a conflict in which all 6,000 rows are essential, 170 out-of-order revision histories in both modes, and 150 generated sparse worksheets.

## Independent checks

The [reference SQL](docs/replay.sql) ranks eligible versions with `ROW_NUMBER` in an outer join. The [checker](tools/crosscheck.py) gives the SQL engines integer instants while the JavaScript implementation reads ISO strings in seven offsets. It compares every selected revision and both kinds of saved evidence, including missing matches and paired decimal totals. It also executes 200 exported conflict checks with one to 40 necessary rows.

The default fixture contains 960 events, 1,359 revisions and 62 cutoffs. For the larger comparison install DuckDB in a development environment and run these commands.

```sh
python3 -m pip install duckdb==1.5.6
python3 -B tools/crosscheck.py --duckdb --entities 1500 --seed 137
node tools/benchmark.cjs
```

The larger run with Python 3.12, SQLite 3.53.1 and DuckDB 1.5.6 checked 12,000 events against 15,926 revisions at 62 cutoffs. Both engines agreed with all **744,000** selections. The stress script checks a different workload. Every event sees the same history of 100,000 versions and observes a different revision. It prints separate parse and index, solve and replay timings. Compare results only on comparable systems.

## Browser checks

The optional Playwright suite serves the built HTML from memory and fails on any unexpected network request. It verifies both languages, keyboard replay, exports, Excel sheet selection, mappings, long IDs, filters, narrow viewports and import cancellation.

```sh
python3 -m pip install playwright
python3 -m playwright install chromium firefox webkit
python3 -B browser_test.py chromium firefox webkit
```

To target a local engine set `CHROMIUM_PATH`, `FIREFOX_PATH` or `WEBKIT_PATH`. For the workbook generator, use Python with XlsxWriter 3.2.9 and run `python3 -B tools/shipping.py` before rebuilding the page.

## Useful next contributions

- Add a short case where a real data pipeline's time contract differs from the current one.
- Test a workbook written by a new application using only synthetic values.
- Challenge the sample join with a smaller independent reference implementation and a fixed seed.

Keep a new time policy explicit. Changing the priority order, allowing retractions or introducing an expiry window changes the answer and requires new tests and documentation.

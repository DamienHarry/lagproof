"""Compare the JS audit with independently ordered temporal joins on integers.

Python 3.10+ and Node 22+ suffice. Add --duckdb to repeat with DuckDB.
All data are generated in memory. No source files or service accounts needed.
"""

from __future__ import annotations

import argparse
import json
import random
import sqlite3
import subprocess
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
QUERY = (ROOT / "docs" / "replay.sql").read_text(encoding="utf-8")


def fixtures(seed: int, entities: int):
    rng = random.Random(seed)
    start = datetime(2026, 4, 15, 20, 45, tzinfo=timezone.utc)
    step = 15 * 60 * 1000

    def stamp(k: int) -> str:
        zone = timezone(
            timedelta(minutes=rng.choice([-720, -210, 0, 330, 345, 570, 840]))
        )
        return (
            (start + timedelta(milliseconds=k))
            .astimezone(zone)
            .isoformat(timespec="milliseconds")
        )

    history = []
    events = []
    for i in range(entities):
        keys = set()
        revisions = ["", "missing"]
        amounts = ["", "-777"]
        for j in range(rng.randrange(23)):
            eff = step * rng.randrange(-5, 11)
            known = step * rng.randrange(-4, 16)
            if (eff, known) in keys:
                continue
            keys.add((eff, known))
            value = str(rng.randrange(-3, 7))
            rev = "r" + str(j)
            history.append((str(i), eff, known, rev, value))
            revisions.append(rev)
            amounts.append(value + ".000")
        for _ in range(8):
            events.append(
                (
                    str(i),
                    step * rng.randrange(-4, 10),
                    rng.choice(revisions),
                    rng.choice(amounts),
                )
            )
    rng.shuffle(history)
    rng.shuffle(events)
    ticks = sorted({max(0, step * i + j) for i in range(21) for j in (-1, 0, 1)})
    h = [["entity", "effective_at", "available_at", "revision", "value"]]
    h.extend([[k, stamp(t), stamp(a), r, v] for k, t, a, r, v in history])
    e = [["event_id", "entity", "decision_at", "used_revision", "used_value"]]
    e.extend([[str(i), k, stamp(t), r, v] for i, (k, t, r, v) in enumerate(events)])
    raw = {"events": e, "history": h, "ticks": ticks}
    return events, history, ticks, raw


def compare(db, events, history, ticks, result):
    db.execute("CREATE TABLE events (number INT, entity TEXT, decision_ms BIGINT)")
    db.execute("CREATE TABLE ticks (delay_ms BIGINT)")
    db.execute("""CREATE TABLE history (entity TEXT, effective_ms BIGINT, available_ms BIGINT,
                revision TEXT, amount TEXT)""")
    db.executemany(
        "INSERT INTO events VALUES (?, ?, ?)",
        [(i, row[0], row[1]) for i, row in enumerate(events)],
    )
    db.executemany("INSERT INTO ticks VALUES (?)", [(ms,) for ms in ticks])
    db.executemany("INSERT INTO history VALUES (?, ?, ?, ?, ?)", history)
    ordered = iter(db.execute(QUERY).fetchall())
    snapshots = []
    for ms in ticks:
        snapshot = []
        for i, (_, _, saved_rev, saved_val) in enumerate(events):
            delay, number, rev, val = next(ordered)
            assert (ms, i) == (delay, number)
            match_rev = int((rev or "") == saved_rev)
            match_val = int(
                (val is None and not saved_val)
                or (
                    val is not None
                    and bool(saved_val)
                    and Decimal(val) == Decimal(saved_val)
                )
            )
            snapshot.append((rev or "", match_rev, match_val, val))
        snapshots.append(snapshot)
    assert next(ordered, None) is None
    for ms, rows, actual in zip(ticks, snapshots, result, strict=True):
        assert len(rows) == len(actual["rows"])
        for i, row in enumerate(rows):
            assert list(row[:3]) == actual["rows"][i], (ms, i, row, actual["rows"][i])
        assert actual["revision"] == sum(row[1] for row in rows)
        assert actual["value"] == sum(row[2] for row in rows)
        paired = [
            (Decimal(a[3]), Decimal(b[3]))
            for a, b in zip(rows, snapshots[-1])
            if a[3] is not None
        ]
        if not paired:
            assert actual["amounts"] is None
            continue
        initial = sum(a for a, _ in paired)
        final = sum(b for _, b in paired)
        assert actual["amounts"] == {
            "paired": len(paired),
            "replay": str(initial),
            "latest": str(final),
            "net": str(final - initial),
            "gross": str(sum(abs(a - b) for a, b in paired)),
        }
    return len(ticks) * len(events)


def verify_proofs(db, proofs):
    for sql, omissions in proofs:
        expected = [
            (i, lag, len(omissions), len(omissions) - 1, 1, 1)
            for i, lag in enumerate(omissions, 1)
        ]
        assert db.execute(sql).fetchall() == expected


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--duckdb", action="store_true")
    parser.add_argument("--entities", type=int, default=120)
    parser.add_argument("--seed", type=int, default=57721)
    args = parser.parse_args()
    if not 2 <= args.entities <= 1500:
        parser.error("Choose between 2 and 1500 entities.")
    events, history, ticks, raw = fixtures(args.seed, args.entities)
    check = subprocess.run(
        ["node", str(ROOT / "test/matrix.cjs")],
        input=json.dumps(raw),
        text=True,
        encoding="utf-8",
        capture_output=True,
        check=True,
        timeout=120,
    )
    actual = json.loads(check.stdout)
    proofs = json.loads(
        subprocess.check_output(["node", str(ROOT / "test/proofs.cjs")])
    )
    print(f"Checking {len(proofs)} exported SQL conflict sets")
    print(f"{len(events):,} events, {len(history):,} revisions, {len(ticks)} cutoffs")
    db = sqlite3.connect(":memory:")
    try:
        n = compare(db, events, history, ticks, actual)
        verify_proofs(db, proofs)
        print(
            f"SQLite {sqlite3.sqlite_version} verified {n:,} joins, both match modes and totals"
        )
    finally:
        db.close()
    if args.duckdb:
        import duckdb

        with duckdb.connect(":memory:", config={"threads": 2}) as other:
            n = compare(other, events, history, ticks, actual)
            verify_proofs(other, proofs)
            print(
                f"DuckDB {duckdb.__version__} verified {n:,} joins, both match modes and totals"
            )


if __name__ == "__main__":
    main()

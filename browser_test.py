"""Optional end-to-end checks with local data and no live page dependencies."""

from __future__ import annotations

import json
import os
import sqlite3
import subprocess
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parent
URL = "https://lagproof.test/"
RAW = (ROOT / "index.html").read_bytes()
EXAMPLES = ROOT / "examples"


def cli(*args):
    return json.loads(
        subprocess.check_output(["node", "lagproof.cjs", *args], cwd=ROOT)
    )


def run(browser, engine: str, chinese: bool):
    errors = []
    ctx = browser.new_context(
        viewport={"width": 1360, "height": 940},
        locale="zh-CN" if chinese else "en-US",
        color_scheme="dark" if chinese else "light",
        offline=engine == "chromium",
        accept_downloads=True,
    )

    def local(route):
        if route.request.url.split("#")[0] == URL:
            return route.fulfill(content_type="text/html; charset=utf-8", body=RAW)
        errors.append(("request", route.request.url))
        route.abort()

    ctx.route("**/*", local)
    p = ctx.new_page()
    p.set_default_timeout(6500)
    p.on("pageerror", lambda e: errors.append(("script", str(e)[:120])))
    p.on(
        "console",
        lambda e: (
            errors.append(("console", e.text[:180])) if e.type == "error" else None
        ),
    )
    loc = p.locator

    def close():
        p.keyboard.press("Escape")
        expect(loc("#modal")).not_to_be_visible()

    def download(index):
        with p.expect_download() as result:
            loc(".dialog-action").nth(index).click()
        item = result.value
        return Path(item.path()).read_bytes()

    def layout(width):
        p.set_viewport_size({"width": width, "height": 860})
        p.evaluate(
            "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))"
        )
        dims = p.evaluate("""()=>{
            const dialog=document.querySelector('dialog[open] .dialog-body');
            return [innerWidth,document.documentElement.scrollWidth,dialog?dialog.scrollWidth-dialog.clientWidth:0]
        }""")
        assert dims[0] >= dims[1] and dims[2] <= 1, dims
        assert p.evaluate("""()=>{const ids=Array.from(document.querySelectorAll('[id]'),n=>n.id);
          return new Set(ids).size===ids.length;}""")

    def apply():
        loc("#apply-input").click()
        expect(loc("#modal")).not_to_be_visible()

    def paste(a, b):
        loc("#import").click()
        loc("#paste-events").fill(a)
        loc("#paste-history").fill(b)
        loc("#review-input").click()

    def set_delay(amount):
        loc("#delay").fill(str(amount))
        loc("#delay").press("Enter")

    p.goto(URL + ("#zh" if chinese else ""))
    expect(loc("html")).to_have_attribute("lang", "zh-CN" if chinese else "en")
    expect(loc("#bars .bar-row")).to_have_count(6)
    expect(loc("#live strong")).to_have_text("4 / 6")
    expect(loc("#proof .large")).to_contain_text("5 / 6")
    assert loc(".balance dd").all_text_contents() == ["108", "108", "0", "16"]
    loc("#forward").click()
    expect(loc("#delay")).to_have_value("60")
    expect(loc("#live strong")).to_have_text("5 / 6")
    loc("#back").click()
    expect(loc("#delay")).to_have_value("59")
    set_delay(120)
    expect(loc("#live strong")).to_have_text("4 / 6")
    assert loc(".balance dd").all_text_contents() == ["116", "108", "-8", "8"]
    loc("#proof .choices button").last.click()
    expect(loc("#delay")).to_have_value("180")
    loc("#grid").select_option("3600000")
    expect(loc("#delay")).to_have_value("3")
    loc("#reset").click()
    loc("#scrub").press("ArrowRight")
    expect(loc("#delay")).to_have_value("1")
    loc("#grid").select_option("60000")
    loc(".case-row").first.click()
    expect(loc("#evidence-note")).to_be_visible()
    expect(loc("#delay")).to_have_value("180")
    loc("#evidence-note button").click()
    expect(loc("#evidence-note")).not_to_be_visible()
    loc("#search").fill("eXpRess")
    expect(loc("tbody tr")).to_have_count(1)
    expect(loc("tbody")).to_contain_text("Q-218")
    loc("#search").fill("")
    loc("#filter").select_option("proof")
    expect(loc("tbody tr")).to_have_count(2)
    loc(".bar-label").first.click()
    expect(loc("#dialog-body")).to_contain_text("S2")
    layout(320)
    close()
    loc(".band button").click()
    expect(loc("#dialog-body .info-line")).to_have_count(6)
    close()
    for width in [320, 360, 390, 520, 700, 775, 930, 940, 1080, 1280, 1600]:
        layout(width)
    loc("#demo-values").click()
    expect(loc("#live strong")).to_have_text("2 / 3")
    expect(loc(".case-row")).to_have_count(3)
    for i, tick in enumerate(["60", "120", "0"]):
        loc(".case-row").nth(i).click()
        expect(loc("#delay")).to_have_value(tick)
        expect(loc("#live strong")).to_have_text("2 / 3")
    loc("#export").click()
    counts = cli(
        "examples/values.csv", "examples/changes.csv", "--decimal", "--step", "m"
    )
    assert json.loads(download(0)) == counts
    details = json.loads(download(1))
    assert details["counts"] == counts and len(details["conflict"]) == 3
    sql = download(2).decode()
    assert "INV-" not in sql
    with sqlite3.connect(":memory:") as db:
        assert db.execute(sql).fetchall() == [
            (1, 3600000, 3, 2, 1, 1),
            (2, 7200000, 3, 2, 1, 1),
            (3, 0, 3, 2, 1, 1),
        ]
    close()
    loc("#demo-aligned").click()
    expect(loc("#proof .large")).to_contain_text("6 / 6")
    loc("#proof .choices button").first.click()
    expect(loc("#live strong")).to_have_text("6 / 6")
    loc("#language").click()
    expect(loc("html")).to_have_attribute("lang", "en" if chinese else "zh-CN")
    expect(loc("#delay")).to_have_value("60")
    loc("#language").click()
    loc("#import").click()
    loc("#review-input").click()
    expect(loc("#modal [role=alert]")).to_be_visible()
    layout(360)
    close()
    expect(loc("#live strong")).to_have_text("6 / 6")
    loc("#import").click()
    loc("#file-events").set_input_files(EXAMPLES / "shipping.xlsx")
    loc("#review-input").click()
    expect(loc("#sheet-events")).to_have_value("Events")
    expect(loc("#sheet-history")).to_have_value("History")
    loc("#sheet-history").select_option("Events")
    loc("#read-sheets").click()
    expect(loc("#modal [role=alert]")).to_be_visible()
    loc("#sheet-history").select_option("History")
    loc("#read-sheets").click()
    expect(loc("#decimal")).to_be_visible()
    layout(320)
    loc("#decimal").check()
    apply()
    expect(loc("#live strong")).to_have_text("4 / 6")
    expect(loc("#grid")).to_have_value("1")
    layout(1440)
    loc("#export").click()
    assert json.loads(download(0)) == cli("examples/shipping.xlsx", "--decimal")
    close()

    # A failed import cannot replace the previously reviewed data.
    h = (EXAMPLES / "history.csv").read_text()
    a = (EXAMPLES / "events.csv").read_text()
    paste(a.replace("09:00:00Z", "09:00:00"), h)
    loc("#apply-input").click()
    expect(loc("#modal [role=alert]")).to_contain_text("decision_at")
    close()
    expect(loc("#live strong")).to_have_text("4 / 6")
    paste(a.replace("event_id", "订单").replace("used_revision", "编号"), h)
    loc("#input-mode").select_option("revision")
    loc("#map-events-event_id").select_option("订单")
    loc("#map-events-used_revision").select_option("编号")
    apply()
    expect(loc("#proof .large")).to_contain_text("5 / 6")
    paste(a, h)
    loc("#input-mode").select_option("none")
    apply()
    expect(loc(".case-row")).to_have_count(0)
    expect(loc("#live strong")).to_have_text("2 / 6")
    events = "event_id,entity,decision_at,used_revision\n" + "\n".join(
        f"<b>row-{i}</b>,Standard,2026-03-02T09:00:00Z,S1" for i in range(23)
    )
    paste(events, h)
    apply()
    expect(loc("#plot-page .pager")).to_be_visible()
    expect(loc("#bars b,tbody b")).to_have_count(0)
    loc("#plot-page button").last.click()
    expect(loc("#bars")).to_contain_text("<b>row-8</b>")
    loc("#ledger-page button").last.click()
    expect(loc("tbody")).to_contain_text("<b>row-10</b>")
    loc("#search").fill("row-22")
    expect(loc("tbody tr")).to_have_count(1)
    layout(320)
    # Long input names, a century-scale cutoff and exact 30-digit amounts
    # must not push the clock controls off a narrow viewport.
    ident = "ABCDEFGHIJ" * 12
    high = "9" * 30 + "." + "8" * 12
    epoch = "2000-01-01T00:00:00.000Z"
    late = "2100-04-21T00:30:20.252Z"
    paste(
        f"event_id,entity,decision_at,used_revision\n{ident},A,{epoch},S1\n{ident}2,A,{epoch},S2",
        f"entity,effective_at,available_at,revision,value\nA,{epoch},{epoch},S1,{high}\nA,{epoch},{late},S2,-{high}",
    )
    loc("#decimal").check()
    apply()
    loc("#forward").click()
    expect(loc("#delay")).to_have_value("3165265820252")
    layout(320)
    assert loc("#forward").evaluate("e=>e.getBoundingClientRect().right<=innerWidth")
    assert p.evaluate("localStorage.length + sessionStorage.length") == 0
    assert not errors, errors
    ctx.close()
    print("Passed", engine, "Chinese" if chinese else "English", flush=True)


if __name__ == "__main__":
    with sync_playwright() as pw:
        for name in sys.argv[1:] or ["chromium"]:
            b = getattr(pw, name).launch(
                executable_path=os.getenv(name.upper() + "_PATH")
            )
            try:
                for lang in [False, True]:
                    run(b, name, lang)
            finally:
                b.close()

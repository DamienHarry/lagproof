"""Rebuild the sample with Python 3 and XlsxWriter 3.2.9. Cell text stays exact."""

import csv
from datetime import datetime
from pathlib import Path

import xlsxwriter

folder = Path(__file__).resolve().parents[1] / "examples"
with xlsxwriter.Workbook(
    folder / "shipping.xlsx", {"strings_to_urls": False, "strings_to_formulas": False}
) as book:
    book.set_properties(
        {
            "title": "LagProof · Shipping quotes",
            "author": "LagProof",
            "created": datetime(2026, 3, 3),
        }
    )
    for name in ("Events", "History"):
        color = "#35359C" if name == "Events" else "#096656"
        header = book.add_format(
            {"bold": True, "bg_color": color, "font_color": "#FFFFFF"}
        )
        sheet = book.add_worksheet(name)
        sheet.set_tab_color(color)
        with (folder / (name.lower() + ".csv")).open(
            encoding="utf-8", newline=""
        ) as src:
            for i, row in enumerate(csv.reader(src)):
                for j, cell in enumerate(row):
                    sheet.write_string(i, j, cell, header if i == 0 else None)
        widths = [15, 17, 34, 22] if name == "Events" else [17, 30, 30, 15, 14]
        for j, width in enumerate(widths):
            sheet.set_column(j, j, width)
        sheet.freeze_panes(1, 1)
        sheet.autofilter(0, 0, i, len(widths) - 1)
        sheet.set_row(0, 24)

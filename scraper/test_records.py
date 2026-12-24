"""Tests for scraper/build_records.py, on a made-up page shaped like Utah DWR's records page.

Every name here is invented (see the no-real-values rule): the tests check shapes, never DWR's data.
Run: python3 -m unittest scraper.test_records
"""
import json
from pathlib import Path
import tempfile
import unittest
from unittest import mock

from scraper import build_records as R

FULL = ["Species", "Date", "Weight", "Length", "Girth", "Angler", "Location", "Photo"]


def table(heading, columns, rows, note=True):
    head = "".join(f'<th scope="col">{c}</th>' for c in columns)
    body = ""
    for row in rows:
        body += "<tr>" + "".join(f'<td data-label="{c}">{row.get(c, "")}</td>' for c in columns) + "</tr>\n"
    foot = "<p>* No longer accepting catch records for this fish species.</p>" if note else ""
    return f"<h2>{heading}</h2>\n<table><thead><tr>{head}</tr></thead><tbody>\n{body}</tbody></table>\n{foot}\n"


def row(i, **over):
    r = {"Species": f"TROUT, Kind{i}", "Date": "1999", "Weight": "3 lbs. 4 oz.", "Length": "16 &frac14;\"", "Girth": "13\"",
         "Angler": f"Pat{i} Q. Example{i}", "Location": "Sample Reservoir",
         "Photo": f'<a href="/images/records/pat{i}-example{i}-record.jpg">photo</a>'}
    r.update(over)
    return r


def page(drop=None, columns=None, rows=None, extra=None):
    parts = ["<main><h1>Record fish caught in Utah</h1><p>Utah has some great fishing.</p>"]
    for cid, heading, cols in R.CATEGORIES:
        if cid == drop:
            continue
        if columns and cid == "catch-and-keep":
            cols = columns
        n = (rows or {}).get(cid, R.MIN_ROWS[cid] + 6)
        parts.append(table(heading, cols, [row(i) for i in range(n)], note=cid != "setline"))
    if extra:
        parts.append(table(extra, FULL, [row(0)]))
    parts.append('</main><footer><p>Follow us:</p></footer>')
    return "".join(parts)


class Parse(unittest.TestCase):
    def test_keeps_first_names_only_and_no_photo(self):
        cats = R.parse(page())
        self.assertEqual([c["id"] for c in cats], [c[0] for c in R.CATEGORIES])
        text = json.dumps(cats)
        self.assertNotIn("Example", text)
        self.assertNotIn("images/records", text)
        self.assertNotIn("Q.", text)
        for c in cats:
            for r in c["rows"]:
                self.assertRegex(r["first"], r"^Pat\d+$")
                self.assertEqual(set(r) - {"weight", "length", "girth"}, {"species", "date", "water", "first"})

    def test_decodes_dwr_entities_and_keeps_its_words(self):
        r = R.parse(page())[0]["rows"][0]
        self.assertEqual(r["length"], "16 ¼\"")
        self.assertEqual(r["species"], "TROUT, Kind0")

    def test_footnotes_are_only_dwr_star_lines(self):
        cats = {c["id"]: c for c in R.parse(page())}
        self.assertEqual(cats["catch-and-keep"]["notes"], ["* No longer accepting catch records for this fish species."])
        self.assertEqual(cats["setline"]["notes"], [])
        self.assertEqual(cats["archery"]["notes"], ["* No longer accepting catch records for this fish species."])

    def test_missing_category_changed_columns_or_too_few_rows_stop(self):
        with self.assertRaises(R.RecordsError):
            R.parse(page(drop="archery"))
        with self.assertRaises(R.RecordsError):
            R.parse(page(columns=["Species", "Date", "Weight", "Angler", "Location", "Photo"]))
        with self.assertRaises(R.RecordsError):
            R.parse(page(rows={"catch-and-keep": 3}))

    def test_sup_and_sub_fractions_read_as_dwr_prints_them(self):
        p = page().replace('<td data-label="Girth">13"</td>', '<td data-label="Girth">8 <sup>1</sup>&frasl;<sub>12</sub>"</td>', 1)
        self.assertEqual(R.parse(p)[0]["rows"][0]["girth"], "8 1⁄12\"")

    def test_a_title_is_skipped_and_a_title_with_one_word_keeps_no_name(self):
        self.assertEqual(R.first_name("Mrs. Pat Example"), "Pat")
        self.assertEqual(R.first_name("Dr Lee Q. Sample"), "Lee")
        self.assertEqual(R.first_name("Mrs. Example"), "")
        self.assertEqual(R.first_name("Pat Example"), "Pat")

    def test_a_last_name_first_cell_stops(self):
        for cell in ("Example, Pat", "Example,Pat", "Mrs. Example, Pat Q.", "Example , Pat", "Example Jr., Pat",
                     "Van Example, Pat", "Mr. Example (age 12)", "Mrs.Example Q.", "Pat\u200bExample Q."):
            with self.assertRaises(R.RecordsError):
                R.first_name(cell)
        with self.assertRaises(R.RecordsError):
            R.parse(page().replace("Pat0 Q. Example0", "Example0, Pat0", 1))

    def test_one_word_or_a_title_and_suffix_alone_keeps_no_name(self):
        for cell in ("Example", "Example Jr.", "Mrs. Example Jr.", "Mrs.Example", "P.Example"):
            self.assertEqual(R.first_name(cell), "")
        for cell, name in (("Pat Example Jr.", "Pat"), ("Pat Example, III", "Pat"), ("P. J. Example", "P."), ("P.J. Example", "P.J."),
                           ("D'Pat Example", "D'Pat"), ("Mary-Pat Example", "Mary-Pat"), ("Zoë Example", "Zoë")):
            self.assertEqual(R.first_name(cell), name)

    def test_a_word_the_page_tests_stop_on_keeps_the_old_file_instead(self):
        with self.assertRaises(R.RecordsError):
            R.parse(page().replace("* No longer accepting", "* Certified scale needed; no longer accepting", 1))
        with self.assertRaises(R.RecordsError):
            R.parse(page().replace("Sample Reservoir", "Officially Sample Reservoir", 1))

    def test_a_sixth_table_or_too_few_records_in_all_stop(self):
        with self.assertRaises(R.RecordsError):
            R.parse(page(extra="Bowfishing records"))
        with self.assertRaises(R.RecordsError):
            R.parse(page(rows={c[0]: R.MIN_ROWS[c[0]] for c in R.CATEGORIES}))

    def test_a_row_with_no_angler_or_water_stops(self):
        bad = page().replace('<td data-label="Location">Sample Reservoir</td>', '<td data-label="Location"></td>', 1)
        with self.assertRaises(R.RecordsError):
            R.parse(bad)
        bad = page().replace('<td data-label="Angler">Pat0 Q. Example0</td>', '<td data-label="Angler"> </td>', 1)
        with self.assertRaises(R.RecordsError):
            R.parse(bad)


class Build(unittest.TestCase):
    def test_changed_date_moves_only_when_records_change(self):
        first = R.build(page(), "2026-01-01")
        self.assertEqual((first["checked"], first["changed"]), ("2026-01-01", "2026-01-01"))
        same = R.build(page(), "2026-02-01", first)
        self.assertEqual((same["checked"], same["changed"]), ("2026-02-01", "2026-01-01"))
        moved = R.build(page(rows={"archery": 9}), "2026-03-01", same)
        self.assertEqual(moved["changed"], "2026-03-01")

    def test_a_failed_read_keeps_the_last_good_file(self):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d) / "records.json"
            out.write_text('{"kept": true}\n', encoding="utf-8")
            with mock.patch.object(R, "OUT", out), mock.patch.object(R, "fetch", side_effect=OSError("offline")):
                self.assertEqual(R.main(), 1)
            self.assertEqual(out.read_text(encoding="utf-8"), '{"kept": true}\n')
            with mock.patch.object(R, "OUT", out), mock.patch.object(R, "fetch", return_value=page(drop="setline")):
                self.assertEqual(R.main(), 1)
            self.assertEqual(out.read_text(encoding="utf-8"), '{"kept": true}\n')

    def test_a_good_read_writes_the_file(self):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d) / "records.json"
            with mock.patch.object(R, "OUT", out), mock.patch.object(R, "fetch", return_value=page()):
                self.assertEqual(R.main(), 0)
            data = json.loads(out.read_text(encoding="utf-8"))
            self.assertEqual(data["url"], R.URL)
            self.assertEqual(len(data["categories"]), 5)


if __name__ == "__main__":
    unittest.main()

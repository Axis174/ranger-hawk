"""Utah state fish records, read from Utah DWR's page "Record fish caught in Utah".

Writes docs/data/ut/records.json, which scraper/build_pages.js turns into /fishing/records/.

What it keeps, per record: the species, date, weight, length and girth as DWR writes them, the
water, and the angler's FIRST NAME ONLY (Pete, 2026-10-04: the repo is public and the anglers are
mostly private people; DWR's page has the full entry). Last names are never stored, not even for a
moment in the output, and DWR's photo links are dropped (their file names carry full names).

Keeps the last good file: a failed fetch, or a page that no longer has DWR's five record tables
with the columns below, exits 1 and leaves docs/data/ut/records.json as it was. The daily refresh
runs this with continue-on-error, so a bad day is a warning, not a red run.

"checked" is the Utah date of the last good read; "changed" is the Utah date the records last
differed from the file before. Standard library only.
"""
import datetime
import html
import json
from pathlib import Path
import re
import sys
import urllib.request
from zoneinfo import ZoneInfo

URL = "https://wildlife.utah.gov/fishing/records"
UA = {"User-Agent": "ranger-hawk/1.0 (rangerhawk.com)"}
OUT = Path(__file__).resolve().parent.parent / "docs" / "data" / "ut" / "records.json"

# DWR's own headings, in its order, with the columns each table must carry.
CATEGORIES = [
    ("catch-and-keep", "Catch-and-keep records", ["Species", "Date", "Weight", "Length", "Girth", "Angler", "Location", "Photo"]),
    ("catch-and-release", "Catch-and-release records", ["Species", "Date", "Length", "Angler", "Location", "Photo"]),
    ("spearfishing", "Spearfishing records", ["Species", "Date", "Weight", "Length", "Girth", "Angler", "Location", "Photo"]),
    ("setline", "Setline fishing records", ["Species", "Date", "Weight", "Length", "Girth", "Angler", "Location", "Photo"]),
    ("archery", "Archery fishing records", ["Species", "Date", "Weight", "Length", "Girth", "Angler", "Location", "Photo"]),
]
MIN_ROWS = {"catch-and-keep": 25, "catch-and-release": 25, "spearfishing": 10, "setline": 3, "archery": 1}
MIN_TOTAL = 90  # DWR listed 109 on 2026-12-23; test_pages.js holds the same floor
KEPT = {"Species": "species", "Date": "date", "Weight": "weight", "Length": "length", "Girth": "girth", "Location": "water"}


class RecordsError(Exception):
    pass


def text(fragment):
    """DWR's cell text: tags out, entities decoded, runs of white space made one space.
    <sup> and <sub> come out with no space, so DWR's 8 <sup>1</sup>&frasl;<sub>12</sub> reads 8 1⁄12."""
    fragment = re.sub(r"</?(?:sup|sub)\b[^>]*>", "", fragment)
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", fragment))).strip()


# Words the pages' wording sweep (scraper/test_pages.js, WORDS) stops the whole refresh on. If DWR ever
# prints one here, this builder refuses the page instead, so the last good file stays and the daily
# refresh, fishing notices included, still goes out. Keep the two lists the same.
SWEPT = re.compile(r"\b(official(?:ly)?|verified|licensed|endorsed|certified|guarantee[ds]?)\b", re.I)


# A plain first name or initials: one letter, initials with periods, or a word with an apostrophe or hyphen.
NAME = re.compile(r"[^\W_]\.?|(?:[^\W_]\.)+|[^\W_]+(?:['\u2019-][^\W_]+)*")
TITLES = {"mr", "mrs", "ms", "miss", "dr"}


def first_name(angler):
    """The first word of DWR's angler cell, and nothing after it. A leading title (Mr., Mrs.,
    Ms., Miss, Dr.) is skipped when two or more words follow it; with one word after it, that
    word is a last name, so the record keeps no name at all (""). So does a cell of one word. A
    comma, a bracket or a first word that is not a plain name stops the builder: it may be "Last, First"."""
    angler = re.sub(r",?\s+(?:jr|sr|ii|iii|iv)\.?$", "", angler.strip(), flags=re.I)
    if re.search(r"[,(]", angler):
        raise RecordsError("an angler cell has a comma or bracket, so its first word may be a last name")
    words = angler.split()
    if not words:
        raise RecordsError("a record has no angler")
    word = words[0]
    if word.rstrip(".").lower() in TITLES:
        word = words[1] if len(words) >= 3 else ""
    elif len(words) == 1:  # one word alone may be a last name
        word = ""
    if word and not NAME.fullmatch(word):
        raise RecordsError("an angler cell's first word is not a plain name or initials")
    return word


def section(page, heading):
    """The HTML from DWR's <h2> with this heading to the next <h2> or the end of the article.
    Notes are the <p> after the table that start with DWR's footnote mark "*"; nothing else."""
    m = re.search(r"<h2[^>]*>\s*" + re.escape(heading) + r"\s*</h2>", page)
    if not m:
        raise RecordsError(f'DWR\'s page has no "{heading}" heading')
    rest = page[m.end():]
    stop = [i for i in (rest.find(m) for m in ("<h2", '<dl class="article-info', "</main>", "<footer")) if i >= 0]
    return rest[:min(stop)] if stop else rest


def parse(page):
    known = {heading for _, heading, _ in CATEGORIES}
    heads = list(re.finditer(r"<h2[^>]*>(.*?)</h2>", page, re.S))
    for i, m in enumerate(heads):
        heading = text(m.group(1))
        upto = heads[i + 1].start() if i + 1 < len(heads) else len(page)
        if heading not in known and "<table" in page[m.end():upto]:
            raise RecordsError(f'DWR\'s page has a table under "{heading}", which this builder does not know')
    categories = []
    for cid, heading, columns in CATEGORIES:
        part = section(page, heading)
        t0, t1 = part.find("<table"), part.find("</table>")
        if t0 < 0 or t1 < 0:
            raise RecordsError(f'"{heading}" has no table')
        table, after = part[t0:t1], part[t1:]
        heads = [text(h) for h in re.findall(r"<th[^>]*>(.*?)</th>", table, re.S)]
        if heads != columns:
            raise RecordsError(f'"{heading}" has columns {heads}, not {columns}')
        rows = []
        for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", table, re.S):
            cells = re.findall(r'<td[^>]*data-label="([^"]*)"[^>]*>(.*?)</td>', tr, re.S)
            if not cells:
                continue
            got = {label: text(value) for label, value in cells}
            if sorted(got) != sorted(columns):
                raise RecordsError(f'a row of "{heading}" has cells {sorted(got)}')
            row = {key: got[label] for label, key in KEPT.items() if label in got}
            for need in ("species", "date", "water"):
                if not row.get(need):
                    raise RecordsError(f'a row of "{heading}" has no {need}')
            row["first"] = first_name(got["Angler"])
            rows.append(row)
        if len(rows) < MIN_ROWS[cid]:
            raise RecordsError(f'"{heading}" has {len(rows)} records, fewer than {MIN_ROWS[cid]}')
        notes = [text(p) for p in re.findall(r"<p[^>]*>(.*?)</p>", after, re.S)]
        for t in [n for n in notes if n.startswith("*")] + [v for r in rows for v in r.values()]:
            if SWEPT.search(t):
                raise RecordsError(f'"{heading}" has the word "{SWEPT.search(t).group(0)}", which the page tests stop on: a person reads it first')
        categories.append({"id": cid, "title": heading,
                           "columns": [KEPT[c] for c in columns if c in KEPT and c != "Location"],
                           "notes": [n for n in notes if n.startswith("*")], "rows": rows})
    total = sum(len(c["rows"]) for c in categories)
    if total < MIN_TOTAL:
        raise RecordsError(f"DWR's page has {total} records, fewer than {MIN_TOTAL}")
    return categories


def fetch():
    request = urllib.request.Request(URL, headers=UA)
    with urllib.request.urlopen(request, timeout=60) as r:
        if r.status != 200:
            raise RecordsError(f"DWR's records page answered {r.status}")
        return r.read().decode("utf-8")


def build(page, today, prior=None):
    categories = parse(page)
    changed = today
    if prior and prior.get("categories") == categories and prior.get("changed"):
        changed = prior["changed"]
    return {"_source": f"Utah DWR, Record fish caught in Utah, {URL}",
            "_note": "Written by scraper/build_records.py. Anglers by first name only; DWR's photo links are not kept. Not edited by hand.",
            "url": URL, "checked": today, "changed": changed, "categories": categories}


def main():
    today = datetime.datetime.now(ZoneInfo("America/Denver")).date().isoformat()
    try:
        prior = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else None
        data = build(fetch(), today, prior)
    except Exception as e:  # any failure keeps the last good file
        print(f"build_records: kept the last good file: {e}", file=sys.stderr)
        return 1
    OUT.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    n = sum(len(c["rows"]) for c in data["categories"])
    print(f"build_records: {n} records in {len(data['categories'])} categories; checked {data['checked']}, changed {data['changed']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

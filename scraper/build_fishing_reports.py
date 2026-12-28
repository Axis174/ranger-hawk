#!/usr/bin/env python3
"""Build docs/data/ut/fishing_reports.json: what DWR and anglers say about fishing each water.

Everything comes from DWR's Fish Utah map (https://dwrapps.utah.gov/fishing/), the same page
the places come from, read one request at a time:
  * fSetup            the name each water has in the map's own list, which its ?NA= link needs
  * GetRegionReports  DWR's current forecast for every water, with the date DWR last updated it
  * GetUniqueWSID     which waters carry a DWR "Special Alert" (only that there is one is kept)
  * GetPublicData     the reports anglers posted, for the waters that have any

What DWR's terms allow (utah.gov/support/disclaimer.html, the Terms of Use every DWR page links,
read 2026-12-28): anyone may copy the information "for personal or informational use ... if the
documents are not modified in any respect". So a forecast is kept WHOLE and word for word, or not
at all. Its bold, links and line breaks are kept; a picture is left out and the app says so.

What is never kept:
  * a forecast that prints a private phone number, an email address or a street address (this repo
    is public). The water then says that DWR has a forecast and links to it. A DWR office or hotline
    number inside DWR's own text stays, as in the rules.
  * from an angler's report: anything but the date fished, the catch, the bait or lure, shore or
    boat, the hours and the score. DWR's form has no name or free text; if one is ever added it is
    not read. A report with a value DWR's form does not offer is dropped.

Nothing here is a rule, and nothing here is Ranger Hawk's advice. Keeps the last good file: a list
that cannot be read, or that has shrunk, exits 1 and leaves the file as it was, so the date the app
prints beside the block stays true. The daily refresh runs this with continue-on-error.
Standard library only.

    python3 scraper/build_fishing_reports.py        (about a minute: one request a second)
"""
import datetime
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from html.parser import HTMLParser
from zoneinfo import ZoneInfo

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "docs", "data", "ut")
OUT = os.path.join(DATA, "fishing_reports.json")
MAP = "https://dwrapps.utah.gov/fishing/"
UA = {"User-Agent": "ranger-hawk/1.0 (rangerhawk.com; personal reference)"}   # as the other builders
PAUSE = 1.0
MIN_NAMES, MIN_WATERS, MIN_TEXTS = 200, 150, 100   # 296, 243 and 192 on 2026-12-28

# DWR's rating form, read 2026-12-28. The last number of each list means "or more", and the
# first length means "or less"; the app prints it that way.
METHODS = {"Shore", "Motorboat", "Non motorized", "Ice"}
MAX_CAUGHT, MIN_LEN, MAX_LEN, MAX_HOURS = 8, 4, 36, 8
WORDS = re.compile(r"[A-Za-z][A-Za-z /()'-]{1,40}")


class ReportsError(Exception):
    pass


def get(url, form=None, tries=3, timeout=60):
    data = urllib.parse.urlencode(form).encode() if form is not None else None
    last = None
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, data=data, headers=UA), timeout=timeout) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception as e:                # noqa: BLE001
            last = e
            if "SSL" in repr(e):              # Apple's Python: see get() in build_fishing_places.py
                import subprocess
                cmd = ["curl", "-sS", "-f", "-m", str(timeout), "-A", UA["User-Agent"]]
                r = subprocess.run(cmd + (["--data", data.decode()] if data is not None else []) + [url], capture_output=True)
                if r.returncode == 0:
                    try:
                        return json.loads(r.stdout.decode("utf-8"))
                    except ValueError as e2:
                        last = e2
            time.sleep(3 * (i + 1))
    raise ReportsError(f"{url} could not be read: {last!r}"[:300])


# ------------------------------------------------------------- dates ----
def iso(s):
    """'DEC 02, 2026' or 'Dec 2, 2026' as 2026-12-02, or None."""
    m = re.fullmatch(r"\s*([A-Za-z]{3})[a-z]*\.? (\d{1,2}), (20\d\d)\s*", s or "")
    try:
        mon = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].index(m.group(1).lower()) + 1
        return datetime.date(int(m.group(3)), mon, int(m.group(2))).isoformat()
    except (AttributeError, ValueError):
        return None


# ---------------------------------------------------------- the words ----
class Runs(HTMLParser):
    """DWR's HTML as a list the app can print without trusting any markup in it:
    [text], [text, style] or [text, style, link], and [] for a line break. style is any of the letters
    b (bold), i (italic), u (underlined). Text is never changed beyond evening out white space, which
    a browser does as well."""
    STYLE = {"b": "b", "strong": "b", "i": "i", "em": "i", "u": "u"}
    BREAK = {"p", "div", "ul", "ol", "h1", "h2", "h3", "h4", "h5", "h6"}
    PLAIN = {"span", "font", "sup", "sub", "small", "big", "center"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.runs, self.open, self.href, self.images, self.odd = [], [], None, 0, set()

    def brk(self, n=1):
        """n line breaks in a row, never more than one blank line and none at the start."""
        have = 0
        while have < len(self.runs) and self.runs[-1 - have] == []:
            have += 1
        if have < len(self.runs):
            self.runs += [[]] * max(0, min(2, max(n, have) if n > 1 else have + 1) - have)

    def handle_starttag(self, tag, attrs):
        if tag == "br":
            self.brk()
        elif tag in self.BREAK:
            self.brk(2)
        elif tag == "li":
            self.brk()
            self.add("\u2022 ")
        elif tag in self.STYLE:
            self.open.append(self.STYLE[tag])
        elif tag == "a":
            href = urllib.parse.urljoin(MAP, (dict(attrs).get("href") or "").strip())
            self.href = href if re.match(r"https?://[^\s\"'<>]+$", href) else None
        elif tag == "img":
            self.images += 1
        elif tag not in self.PLAIN:
            self.odd.add(tag)

    def handle_endtag(self, tag):
        if tag in self.STYLE and self.STYLE[tag] in self.open:
            self.open.remove(self.STYLE[tag])
        elif tag == "a":
            self.href = None
        elif tag in self.BREAK:
            self.brk(2)

    def handle_data(self, data):
        self.add(re.sub(r"\s+", " ", data))

    def add(self, text):
        if not self.runs or self.runs[-1] == [] or self.runs[-1][0].endswith(" "):
            text = text.lstrip(" ")
        if not text:
            return
        style = "".join(sorted(set(self.open)))
        run = [text, style, self.href] if self.href else [text, style] if style else [text]
        if self.runs and self.runs[-1] and self.runs[-1][1:] == run[1:]:
            self.runs[-1][0] += text
        else:
            self.runs.append(run)


def runs_of(markup):
    """(runs, number of pictures left out). Raises on a tag this reader does not know."""
    p = Runs()
    p.feed(markup)
    p.close()
    if p.odd:
        raise ReportsError("markup this reader does not know: " + ", ".join(sorted(p.odd)))
    while p.runs and (p.runs[-1] == [] or not p.runs[-1][0].strip()):
        p.runs.pop()
    # The words must be DWR's, all of them and nothing else (the list dot is the one thing added).
    want = re.sub(r"\s+", "", _strip(markup))
    have = re.sub(r"\s+", "", "".join(r[0] for r in p.runs if r))
    if have.replace("\u2022", "") != want.replace("\u2022", ""):
        raise ReportsError("the words read are not the words on the page")
    return p.runs, p.images


def _strip(markup):
    import html
    return html.unescape(re.sub(r"<[^>]*>", "", markup))


PHONE = re.compile(r"(?<!\d)(?:\+?1[-. ]?)?\(?\d{3}\)?[-. ]{1,2}\d{3}[-. ]\d{4}(?!\d)")
AGENCY = re.compile(r"\b(?:DWR|UDWR|Division of Wildlife|hotline|poach|State Parks?|Forest Service|sheriff)\b", re.I)
EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+")
STREET = re.compile(r"\b\d{1,5} (?:[NSEW]\.?|North|South|East|West) (?:\d{1,5}|[A-Z][a-z]+) ?(?:[NSEW]\b|North|South|East|West|St|Street|Ave|Avenue|Rd|Road|Dr|Drive|Ln|Lane)\b")


def private(text):
    """What in this text may not be copied into a public repo, or None. A phone number is an
    agency's when the hundred characters before it say so."""
    for m in PHONE.finditer(text):
        if not AGENCY.search(text[max(0, m.start() - 100):m.start()]):
            return "a phone number"
    if any(not m.group(0).lower().rstrip(".").endswith("utah.gov") for m in EMAIL.finditer(text)):
        return "an email address"
    if STREET.search(text):
        return "a street address"
    return None


# ------------------------------------------------------- anglers' reports ----
def whole(v, low, high):
    return v if isinstance(v, int) and not isinstance(v, bool) and low <= v <= high else None


def report_of(r, today):
    """One angler's report, or None when a value is not one DWR's form offers."""
    if r.get("status") != "P":
        return None
    day, score = iso(r.get("fishedDate")), whole(r.get("rateOverall"), 1, 5)
    if not day or day > today or not score:
        return None
    out = {"d": day, "o": score}
    if r.get("boat") in METHODS:
        out["m"] = r["boat"]
    hours = whole(r.get("hours"), 1, MAX_HOURS)
    if hours:
        out["h"] = hours
    catch = []
    for s in r.get("speciesArray") or []:
        name, n, length = s.get("speciesName"), whole(s.get("numberCaught"), 1, MAX_CAUGHT), whole(s.get("avgLength"), MIN_LEN, MAX_LEN)
        if not isinstance(name, str) or not WORDS.fullmatch(name) or not n:
            return None
        catch.append([name, n, length] if length else [name, n])
    used = [x.get("lureName") for x in r.get("lureArray") or []]
    if any(not isinstance(u, str) or not WORDS.fullmatch(u) for u in used):
        return None
    if catch:
        out["c"] = catch
    if used:
        out["l"] = used
    return out


# ---------------------------------------------------------------- links ----
def link_name(name):
    """What to put after ?NA= so that DWR's map opens at this water. The map's own list name works
    for every water but two kinds, tried in its page on 2026-12-28 for all 296: an apostrophe breaks
    the page's script, and so does markup inside a name. Those are cut before the odd character, back
    to a whole word and with no bracket left open. link_names() then proves each one still finds its water."""
    n = re.sub(r"\s+", " ", name).strip()
    cut = re.split(r"['\"<\\]", n)[0]
    if cut != n:
        while cut.count("(") > cut.count(")"):
            cut = cut[:cut.rindex("(")]
        cut = cut.strip()
    return cut


def link_names(names):
    """{water id: link name}. The map looks for the option that CONTAINS the name and takes the first,
    unless one matches it exactly, so a cut name is used only when the first option it finds is the right one."""
    clean = [(i, re.sub(r"\s+", " ", n).strip()) for i, n in names]
    out = {}
    for i, n in clean:
        cut = link_name(n)
        hits = [j for j, m in clean if m == cut] or [j for j, m in clean if cut and cut in m]
        if cut and hits and hits[0] == i:
            out[str(i)] = cut
    return out


# ----------------------------------------------------------------- build ----
def build(places, setup, region, alerts, public, prev, today):
    """The file, from what was read. `public` is {water id: list of raw reports, or None when it could not be read}."""
    names = list(zip(setup.get("nameListId") or [], setup.get("nameList") or [])) if isinstance(setup, dict) else []
    if len(names) < MIN_NAMES:
        raise ReportsError(f"DWR's list of waters has {len(names)} names, fewer than {MIN_NAMES}")
    if not isinstance(region, list) or len(region) < MIN_WATERS or sum(1 for x in region if x.get("reportData")) < MIN_TEXTS:
        raise ReportsError("DWR's forecast list is not the list this reader knows")
    na, now = link_names(names), {str(x.get("waterSgmId")): x for x in region}
    alerted = {str(x.get("Water_SGM_ID")) for x in alerts or [] if (x.get("specialMessage") or "").strip()}
    old, notes, waters = (prev or {}).get("waters") or {}, [], {}
    for p in places:
        if p.get("src") != "planner":
            continue
        wid = p["id"][1:]
        w, x = {}, now.get(wid) or {}
        if wid in na:
            w["na"] = na[wid]
        else:
            notes.append(f"{p['id']} {p['n']!r}: DWR's map cannot be opened at this water by name; no link")
        if wid in alerted:
            w["al"] = 1
        text, day = (x.get("reportData") or "").strip(), iso(x.get("updateDate"))
        if text and _strip(text).strip():
            w["f"] = {"d": day} if day and day <= today else {}
            try:
                why = private(re.sub(r"\s+", " ", _strip(text)))
                if why:
                    raise ReportsError("it prints " + why)
                w["f"]["t"], pictures = runs_of(text)
                if pictures:
                    w["f"]["p"] = pictures
            except ReportsError as e:
                w["f"]["no"] = 1              # the app says DWR has one and links to it
                notes.append(f"{p['id']} {p['n']!r}: forecast not kept, {e}")
        raw = public.get(wid, [])
        got = (old.get(wid) or {}).get("a", []) if raw is None else [r for r in (report_of(r, today) for r in raw) if r]
        if raw and len(got) < len(raw):
            notes.append(f"{p['id']} {p['n']!r}: {len(raw) - len(got)} angler report(s) not kept, a value DWR's form does not offer")
        if got:
            w["a"] = sorted(got, key=lambda r: (r["d"], json.dumps(r, sort_keys=True)), reverse=True)
        if w:
            waters[wid] = w
    out = {
        "_source": MAP,
        "_note": "DWR's forecasts are DWR's words, whole and unchanged, with the date DWR last updated each. The reports are what "
                 "anglers told DWR; nobody has checked them. None of it is a rule or Ranger Hawk's advice. Read by "
                 "scraper/build_fishing_reports.py.",
        "read": today,
        "waters": waters,
    }
    return out, notes


def main():
    today = datetime.datetime.now(ZoneInfo("America/Denver")).date().isoformat()
    places = json.load(open(os.path.join(DATA, "fishing_places.json"), encoding="utf-8"))["places"]
    prev = json.load(open(OUT, encoding="utf-8")) if os.path.exists(OUT) else None
    try:
        setup = get(MAP + "fSetup")
        time.sleep(PAUSE)
        region = get(MAP + "GetRegionReports")
        time.sleep(PAUSE)
        try:
            alerts = get(MAP + "GetUniqueWSID", form={})
        except ReportsError as e:             # yesterday's flags are better than none
            print("  WARN:", e)
            alerts = [{"Water_SGM_ID": k, "specialMessage": "kept"} for k, w in ((prev or {}).get("waters") or {}).items() if w.get("al")]
        ours, public = {p["id"][1:] for p in places if p.get("src") == "planner"}, {}
        for x in region if isinstance(region, list) else []:
            wid = str(x.get("waterSgmId"))
            if not x.get("publicCount") or wid not in ours:
                continue
            time.sleep(PAUSE)
            try:
                got = get(MAP + "GetPublicData", form={"wsid": wid, "startValue": 1, "endValue": 25}, tries=2)
                public[wid] = got if isinstance(got, list) else None
            except ReportsError as e:
                print("  WARN:", e)
                public[wid] = None
        out, notes = build(places, setup, region, alerts, public, prev, today)
    except ReportsError as e:
        print("FAIL:", e, "- the last good file is left as it is")
        return 1
    for n in notes:
        print("  note:", n)
    tmp = OUT + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        # One water a line, so a day's diff shows which waters changed.
        head = {k: v for k, v in out.items() if k != "waters"}
        f.write(json.dumps(head, ensure_ascii=False)[:-1] + ', "waters": {\n')
        f.write(",\n".join(json.dumps(k) + ": " + json.dumps(w, ensure_ascii=False, separators=(",", ":")) for k, w in out["waters"].items()))
        f.write("\n}}\n")
    json.load(open(tmp, encoding="utf-8"))
    os.replace(tmp, OUT)
    W = out["waters"].values()
    print(f"wrote {os.path.relpath(OUT, ROOT)}: {os.path.getsize(OUT) // 1024} KB, {len(out['waters'])} waters, "
          f"{sum(1 for w in W if (w.get('f') or {}).get('t'))} forecasts, {sum(len(w.get('a', [])) for w in W)} angler reports on "
          f"{sum(1 for w in W if w.get('a'))} waters, {sum(1 for w in W if w.get('al'))} alerts")
    return 0


if __name__ == "__main__":
    sys.exit(main())

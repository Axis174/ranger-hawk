"""Settle the picks game: read the agency's value once, after noon Utah time two days later.

docs/data/ut/picks_questions.json is hand-edited (see its _note). A question is settled
once 12:00 America/Denver, two calendar days after its date, has passed: the agency's own
daily value for that date is read then and written, once, to docs/data/ut/picks_results.json.
Nothing here overwrites a result, so a later agency correction never changes who was right.

  snow: USDA NRCS SNOTEL, AWDB REST API, daily SNWD for the station triplet and date
  lake: USGS Water Services daily values, parameter 62614, statCd 00003, for the site and date

No value from the agency means the question stays unsettled; one line is printed and the
script still exits 0, so a quiet day never turns the refresh red. Standard library only.
"""

import datetime
import json
from pathlib import Path
import sys
import urllib.error
import urllib.parse
import urllib.request
from zoneinfo import ZoneInfo

DATA_DIR = Path(__file__).resolve().parents[1] / "docs" / "data" / "ut"
QUESTIONS = DATA_DIR / "picks_questions.json"
RESULTS = DATA_DIR / "picks_results.json"
DENVER = ZoneInfo("America/Denver")
UTC = datetime.timezone.utc
UA = {"User-Agent": "ranger-hawk/1.0 (personal hunting reference; contact via repo)"}
AWDB = "https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data"
USGS_DV = "https://waterservices.usgs.gov/nwis/dv/"
USGS_QUALIFIER = {"P": "Provisional data subject to revision.", "A": "Approved for publication."}


def settle_instant(date_text):
    """12:00 America/Denver, two calendar days after date_text, as an aware UTC datetime.

    Two calendar days, not 48 hours: a clock change between the date and the settle day
    still lands on noon on the wall clock."""
    day = datetime.date.fromisoformat(date_text) + datetime.timedelta(days=2)
    return datetime.datetime(day.year, day.month, day.day, 12, 0, tzinfo=DENVER).astimezone(UTC)


def is_due(question, now):
    """True once the settle instant has passed. `now` is an aware datetime."""
    return now >= settle_instant(question["date"])


def band_for(question, value):
    """The id of the band a value falls in. lo is inclusive and hi exclusive, so a value
    on a cut point goes to the upper band. None if no band holds it."""
    for band in question["bands"]:
        lo, hi = band.get("lo"), band.get("hi")
        if (lo is None or value >= lo) and (hi is None or value < hi):
            return band["id"]
    return None


def _get_json(url, timeout=60):
    request = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return json.loads(response.read())


def snow_url(question):
    query = urllib.parse.urlencode({
        "stationTriplets": question["site"], "elements": "SNWD", "duration": "DAILY",
        "beginDate": question["date"], "endDate": question["date"], "returnFlags": "true"})
    return AWDB + "?" + query


def lake_url(question):
    query = urllib.parse.urlencode({
        "sites": question["site"], "parameterCd": "62614", "statCd": "00003",
        "startDT": question["date"], "endDT": question["date"], "format": "json"})
    return USGS_DV + "?" + query


def read_snow(question, fetch=_get_json):
    """(value, flag) from the AWDB answer for the question's date, or None."""
    for station in fetch(snow_url(question)) or []:
        for element in station.get("data", []):
            if element.get("stationElement", {}).get("elementCode") != "SNWD":
                continue
            for row in element.get("values", []):
                if row.get("date", "")[:10] == question["date"] and row.get("value") is not None:
                    flags = [f"{name} {row[key]}" for key, name in (("qcFlag", "qc"), ("qaFlag", "qa")) if row.get(key)]
                    return float(row["value"]), "; ".join(flags)
    return None


def read_lake(question, fetch=_get_json):
    """(value, flag) from the USGS daily-value answer for the question's date, or None."""
    answer = fetch(lake_url(question))
    for series in answer.get("value", {}).get("timeSeries", []):
        for block in series.get("values", []):
            described = {q.get("qualifierCode"): q.get("qualifierDescription") for q in block.get("qualifier", [])}
            for row in block.get("value", []):
                if row.get("dateTime", "")[:10] != question["date"]:
                    continue
                try:
                    value = float(row["value"])
                except (KeyError, TypeError, ValueError):
                    continue
                if value <= 0:       # USGS writes -999999 for no value
                    continue
                codes = row.get("qualifiers") or []
                return value, "; ".join(f"{c} ({described.get(c) or USGS_QUALIFIER.get(c, '')})".replace(" ()", "") for c in codes)
    return None


READERS = {"snow": read_snow, "lake": read_lake}


def settle(questions, results, now, readers=None):
    """Return (new_results, log_lines). `results` is never modified and an id already in it is
    never read again, so a result cannot be overwritten. A reader that fails or returns nothing
    leaves its question unsettled."""
    readers = readers or READERS
    out, log = dict(results), []
    for q in questions:
        if q["id"] in results:
            continue
        if not is_due(q, now):
            continue
        reader = readers.get(q["kind"])
        if reader is None:
            log.append(f"picks: {q['id']}: no reader for kind {q['kind']}, left unsettled")
            continue
        try:
            got = reader(q)
        except Exception as e:                # noqa: BLE001 - one bad answer must not stop the others
            log.append(f"picks: {q['id']}: read failed ({repr(e)[:120]}), left unsettled")
            continue
        if got is None:
            log.append(f"picks: {q['id']}: the agency returned no value for {q['date']}, left unsettled")
            continue
        value, flag = got
        value = int(value) if float(value).is_integer() else value
        out[q["id"]] = {"value": value, "unit": q["unit"], "date": q["date"],
                        "read_at": now.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
                        "flag": flag, "source_url": q["source_url"]}
        log.append(f"picks: {q['id']}: settled at {value} {q['unit']}")
    return out, log


def main():
    questions = json.loads(QUESTIONS.read_text())["questions"]
    results = json.loads(RESULTS.read_text()) if RESULTS.exists() else {}
    out, log = settle(questions, results, datetime.datetime.now(UTC))
    for line in log:
        print(line)
    if not log:
        print("picks: nothing to settle")
    if out != results:
        RESULTS.write_text(json.dumps(out, indent=2, sort_keys=True) + "\n")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:                    # noqa: BLE001 - a quiet failure, never a red refresh
        print("picks: could not run:", repr(e)[:200])
    sys.exit(0)

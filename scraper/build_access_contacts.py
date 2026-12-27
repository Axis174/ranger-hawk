"""Build the call-first list from UDWR's own words and nothing else.

Two inputs. docs/data/ut/raw_dwr_properties.json is UDWR's public-access property
layer as the daily job read it: what UDWR says today. The second is a dated record,
scraper/hunting/walk_in_access_listing_2026-10-28.json: what UDWR's older Walk-In
Access map service said about reaching a landowner when it was last readable. UDWR
closed that service to the public (403 on every run from 2026-10-29) and its newer
layer does not repeat most of that wording, so the old words are shown as old words,
with their date, and only for a property the live layer still lists as Walk In Access.
"""

import datetime
import json
import math
from pathlib import Path
import re
import sys


PHONE = re.compile(r"(?:\b1[\s.-]?)?\(?\b(\d{3})\)?[\s.-]?(\d{3})[\s.-](\d{4})\b")
ASK = re.compile(
    r"contact (?:the )?landowner|landowner (?:must|should) be contacted|call|by phone|written permission|permission from",
    re.IGNORECASE,
)
DATA_DIR = Path(__file__).resolve().parents[1] / "docs" / "data" / "ut"
ARCHIVE = Path(__file__).resolve().parent / "hunting" / "walk_in_access_listing_2026-10-28.json"
# type_ as UDWR's property layer spells it. It was "Walk In Access" on every row until
# 2026-12-16, when 113 of 115 became "Walk-In Access" and three properties silently left the
# call-first list, so the hyphen, the space and the case do not matter here or in docs/app.js.
WIA_TYPE = "Walk-In Access"
WIA_KIND = re.compile(r"walk[\s-]?in\b", re.IGNORECASE)


def is_walk_in(kind):
    return bool(WIA_KIND.match(clean(kind)))


EMPTY = {"type": "FeatureCollection", "features": []}
SOURCE = (
    "Utah Division of Wildlife Resources: its public-access property layer, as pulled "
    "by the daily job, and what its earlier Walk-In Access map service said when it was "
    "last readable (the date is on each entry that uses it). The wording is UDWR's own."
)
NOTE = (
    "Numbers are the ones UDWR publishes for the property. Nothing here comes "
    "from any other source. Not legal advice."
)


def clean(value):
    """Normalize the whitespace of a source field without changing its words."""
    return " ".join(str(value).split()) if value is not None else ""


def phone_numbers(text):
    """Return unique ten-digit numbers in their original order."""
    return list(dict.fromkeys("".join(match.groups()) for match in PHONE.finditer(text)))


def position(geometry):
    """Average the vertices in the first ring of the first polygon."""
    if not isinstance(geometry, dict):
        return {}
    coordinates = geometry.get("coordinates")
    try:
        if geometry.get("type") == "Polygon":
            ring = coordinates[0]
        elif geometry.get("type") == "MultiPolygon":
            ring = coordinates[0][0]
        else:
            return {}
        lon = sum(float(vertex[0]) for vertex in ring) / len(ring)
        lat = sum(float(vertex[1]) for vertex in ring) / len(ring)
    except (TypeError, ValueError, IndexError, KeyError, ZeroDivisionError, OverflowError):
        return {}
    if not math.isfinite(lat) or not math.isfinite(lon):
        return {}
    if not (36.9 <= lat <= 42.1 and -114.1 <= lon <= -109.0):
        return {}
    return {"lat": round(lat, 5), "lon": round(lon, 5)}


def property_key(entry):
    name = "".join(character for character in entry["name"].lower() if character.isalnum())
    return name, entry["county"].lower()


def _merged(wia, dwr):
    """Merge matching layer records, retaining the Walk-In Access wording first.
    Returns every property, redacted, with a private _keep flag."""
    merged = {}
    for layer, is_wia in ((wia, True), (dwr, False)):
        for feature in layer["features"]:
            fields = {key.rsplit(".", 1)[-1]: clean(value)
                      for key, value in feature["properties"].items()}
            if is_wia:
                property_id = "wia:" + fields.get("PropertyID", "").replace("{", "").replace("}", "").lower()
                name = fields.get("Name", "") or fields.get("PropName", "")
                county = fields.get("County", "")
                program = "Walk-In Access"
                asks = fields.get("SpecialRestrict", "")
                contact = fields.get("ContactInfo", "")
            else:
                property_id = "dwr:" + fields.get("id", "")
                name = fields.get("name", "")
                county = fields.get("county", "")
                program = fields.get("type_", "")
                asks = fields.get("restrictions", "")
                contact = ""
            entry = {
                "ids": [property_id], "name": name, "county": county,
                "program": program, **position(feature.get("geometry")),
                "asks": asks, "contact": contact,
            }
            key = property_key(entry)
            if key not in merged:
                merged[key] = entry
                continue
            existing = merged[key]
            if property_id not in existing["ids"]:
                existing["ids"].append(property_id)
            for field in ("asks", "contact"):
                if entry[field] and entry[field] != existing[field]:
                    existing[field] = clean(existing[field] + " " + entry[field])
            if "lat" not in existing and "lat" in entry:
                existing.update(lat=entry["lat"], lon=entry["lon"])

    for entry in merged.values():
        wording = entry["contact"] + " " + entry["asks"]
        # refresh.py takes the numbers out of the live layer before it is saved
        # (strip_layer), so what is read here holds the mark left in a number's place.
        # The mark counts as the number did: UDWR's own wording held one.
        had_number = bool(phone_numbers(wording)) or PHONE_SUB in wording
        entry["needs_contact"] = bool(ASK.search(wording)) or had_number
        entry["_keep"] = bool(entry["contact"]) or bool(ASK.search(entry["asks"])) or had_number
        # The app says "UDWR publishes the number" only where UDWR's wording held one.
        # _phone_like is the loose test, so a number written 1(435)-5550143 counts too.
        entry["number_listed"] = bool(_phone_like(wording)) or PHONE_SUB in wording
        # Strip the person out before anything is written. See the privacy note above.
        # A row the redactor cannot prove clean is fatal only if it is going to be
        # published (_finish); most rows are not, and one odd WMA rule must not stop the list.
        try:
            entry["asks"] = redact(entry["contact"], entry["asks"])
        except ValueError as error:
            entry["asks"], entry["_error"] = "", "{}: {}".format(", ".join(entry["ids"]), error)
        entry["contact"] = ROUTE if entry["needs_contact"] else ""
        entry["phones"] = []
    return list(merged.values())


def _finish(entries):
    properties = []
    for entry in entries:
        error = entry.pop("_error", None)
        if entry.pop("_keep"):
            if error:
                raise ValueError(error)        # publish nothing rather than a number or a name
            properties.append(entry)
    return sorted(properties, key=lambda entry: (entry["county"], entry["name"]))


def build_properties(wia, dwr):
    """The properties whose wording asks for contact, from two layers merged by name
    and county. The first layer's shape is the closed Walk-In Access service's; main()
    no longer has one to pass. It stays because the dated record was produced by it
    and the tests prove the redaction through it."""
    return _finish(_merged(wia, dwr))


def build_listing(dwr, archive):
    """What ships. Every call-first property in UDWR's live layer, in its current words;
    then, for a property the live layer still lists as Walk In Access but whose current
    words do not ask for contact, what the closed service last said, kept apart from
    the current words and carrying the date it was read."""
    entries = _merged(EMPTY, dwr)
    by_id = {property_id: entry for entry in entries for property_id in entry["ids"]}
    live_type = {"dwr:" + clean(feature["properties"].get("id")): clean(feature["properties"].get("type_"))
                 for feature in dwr["features"]}
    for old in archive["properties"]:
        if old["dwr_id"] is None:
            continue                      # never matched to a row in the live layer
        key = "dwr:" + str(old["dwr_id"])
        entry = by_id.get(key)
        if entry is None or not is_walk_in(live_type.get(key)):
            continue                      # UDWR no longer lists it as Walk In Access
        if entry["needs_contact"]:
            continue                      # UDWR's current words already ask; they stand alone
        entry.update(earlier=old["asks"], earlier_read=archive["_last_read"],
                     needs_contact=True, contact=ROUTE_EARLIER, _keep=True)
    return _finish(entries)


# --- privacy -------------------------------------------------------------
# UDWR publishes some Walk-In Access landowners' own names and personal phone
# numbers in its layer. This app is a PUBLIC GitHub repo served as a public
# website, and those people never agreed to be on it. config.json already made
# this call once: it carries the same four Box Elder properties abbreviated and
# routed through the DWR office. So the requirement to call is kept, the person
# is not. The number is one tap away on UDWR's own map, where it belongs.
PHONE_SUB = "[number is on UDWR's Walk-In Access map]"
ROUTE = ("Contact required - UDWR publishes the landowner's number on its Walk-In Access map "
         "at wildlife.utah.gov/walkinaccess. If you are denied access, call the DWR regional office.")
ROUTE_EARLIER = ("UDWR's earlier Walk-In Access listing asked for contact and its current listing "
                 "does not say so. Call the DWR regional office and ask before you go.")
# Sentence-initial and agency words that are capitalised but are not people.
SAFE = {
    "Hunters", "Hunter", "Before", "Anyone", "Any", "All", "This", "There", "Before",
    "The", "Please", "Contact", "Report", "Walk", "Access", "Utah", "Division", "Wildlife",
    "Resources", "County", "Creek", "Valley", "Ranch", "Road", "North", "South", "East",
    "West", "Trespassing", "Property", "Land", "Owner", "Landowner", "Permission", "Sons",
    "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday",
    # Words that open a sentence about calling, so "Call Pat at ..." keeps its "Call".
    "Call", "Calls", "Phone", "Text", "Email", "Ask", "Reach", "Notify", "Or", "And", "At", "To", "By", "If",
    "No", "Not", "Do", "Must", "DWR", "UDWR", "Ogden", "Open", "Closed",
}
# A month with its day ("Sept 1") is a date. A month's name alone is not let off: June and
# April are people too.
MONTH_DAY = re.compile(r"\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|"
                       r"Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2}(?!\d|[-. ]?\d{3})")


def _person_stems(*texts):
    """Capitalised words sitting just before a phone number, plus every capitalised
    word in the contact field. Reduced to 4-character stems so Dann and Danny both go.

    The numbers are found with the loose matcher, not PHONE. PHONE misses 1(435)-5550143,
    so the first name written before a number in that shape was never collected. While the
    closed Walk-In Access service was still read its contact field supplied that name;
    built from the live layer alone it came through into the output (caught 2026-11-28,
    before anything shipped)."""
    stems = set()
    for text in texts:
        for match in _phone_like(text):
            lead = MONTH_DAY.sub(" ", text[max(0, match.start() - 48):match.start()])
            for word in re.findall(r"\b[A-Z][a-z]{2,}\b", lead):
                if word not in SAFE:
                    stems.add(word[:4])
    for word in re.findall(r"\b[A-Z][a-z]{2,}\b", texts[0] if texts else ""):
        if word not in SAFE:
            stems.add(word[:4])
    return stems


# PHONE above needs a separator between the 3 and the 4, so it misses "1(435)-5550143"
# as UDWR actually writes it. Redaction has to be looser than extraction: take any run of
# digits and separators and judge it by how many digits it holds.
# Whatever sits between two digits counts as a separator unless it is a letter or a colon:
# slashes, square brackets, underscores, commas, dashes of any length. (A checker's made-up
# cases, 2026-11-28: 435/555/0142 and 435-[555]-0142 came through. Nothing in UDWR's text
# that day was written so.) Up to four such characters may sit between two digits here, and
# the check below allows six, so a number spaced wider than the matcher expects stops the
# build instead of slipping past both. A colon
# is left out so that "8:00-10:30" is not taken for a number here; the check below counts
# it, so anything odd with a colon in it stops the build instead of being published.
NUMISH = re.compile(r"\+?[(\[]?\d(?:[^A-Za-z0-9:\n]{0,4}\d){5,}[)\]]?")
# Two years with a dash or slash between them ("the 2025-2026 season") are eight digits and
# nobody's number. They are left as UDWR wrote them and the check does not count them.
YEARS = re.compile(r"(?<!\d)(?:19|20)\d\d\s?[-/\u2013]\s?(?:19|20)\d\d(?!\d)")
# A date written in figures is nobody's number either: 12/1/2026, 12/1, 12-1-26, 2026-12-01.
# Month and day must be possible ones, and a digit or separator touching either end rules
# it out, so 435/555/0142 is still a number.
# Two dates joined by a dash with no space ("12/1/2026-3/15/2027") are read as one range.
_DATE = (r"(?:(?:0?[1-9]|1[0-2])(?:/(?:0?[1-9]|[12]\d|3[01])(?:/(?:20)?\d\d)?"
         r"|-(?:0?[1-9]|[12]\d|3[01])-(?:20)?\d\d)|20\d\d-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))")
DATES = re.compile(r"(?<![\d/-])" + _DATE + r"(?:[-\u2013]" + _DATE + r")?(?!/?\d)")
MARK = "\x00"     # stands for a removed person while the text is being worked on; never in UDWR's text


def _undated(text):
    """The text with every figure date blanked by letters, the same length, so that a place
    found in one is the same place in the other."""
    return DATES.sub(lambda match: "x" * len(match.group(0)), text)


def _phone_like(text):
    """Number-ish runs that hold a telephone number's count of digits: 7, 10, or 11 with
    the leading 1. "the 2025-2026 season" is eight digits and is nobody's number, so the
    word in front of it is not taken for a name."""
    return [match for match in NUMISH.finditer(_undated(text))
            if len(re.sub(r"\D", "", match.group(0))) in (7, 10, 11)]


def _number_runs(text):
    """Every run _strip_numbers would take out."""
    runs = (match.group(0) for match in NUMISH.finditer(_undated(text)))
    return [run for run in runs if len(re.sub(r"\D", "", run)) >= 7 and not YEARS.fullmatch(run.strip("+()[]"))]


def _strip_numbers(text):
    out, done = [], 0
    for match in NUMISH.finditer(_undated(text)):
        run = match.group(0)
        # Seven digits or more, however many: two numbers written one after the other are
        # one long run, and leaving a long run alone would leave both.
        if len(re.sub(r"\D", "", run)) >= 7 and not YEARS.fullmatch(run.strip("+()[]")):
            out += [text[done:match.start()], PHONE_SUB]
            done = match.end()
    return "".join(out) + text[done:]


def _has_number(text):
    """Independent of the matcher above, on purpose: no pattern, a walk along the text that
    counts digits. A letter ends a run; up to six characters that are neither letters nor
    digits may sit between two digits, a colon included. A run of seven digits is a number,
    unless the whole run is two years and nothing else ("2025-2026"): the exemption is
    judged on the run, so digits standing next to a year range are counted with it.
    Validating with the pattern that did the work is not validation, which is how a number
    written with no separator before its last four digits got through the first time.

    Known limits, none in UDWR's text on 2026-11-28: a number with a letter inside it, or
    with seven or more characters between two of its digits, is not seen as one number."""
    text = _undated(text)
    def is_number(start, end, count):
        return count >= 7 and not YEARS.fullmatch(text[start:end])
    start = end = count = gap = 0
    for index, character in enumerate(text):
        if character.isdigit():
            if not count:
                start = index
            count, gap, end = count + 1, 0, index + 1
        elif count:
            gap += 1
            if character.isalpha() or gap > 6:
                if is_number(start, end, count):
                    return True
                count = gap = 0
    return is_number(start, end, count)


def redact(contact, asks):
    """Return asks text with every number and person removed. Raises if it cannot prove
    the result is clean, so a failure publishes nothing rather than leaking a number."""
    asks = asks.replace(MARK, " ")
    stems = _person_stems(contact, asks)
    out = _strip_numbers(asks)
    for stem in sorted(stems, key=len, reverse=True):
        # A stem under four letters is a whole short name (Rex, Pat). Match it as a whole
        # word, or "Rex" would take "Rexburg" with it.
        out = re.sub(r"\b" + re.escape(stem) + (r"\w*\b" if len(stem) >= 4 else r"\b"), MARK, out)
    # Several removed words in a row are one person. Only the marks are joined: where UDWR
    # itself wrote "the landowner's written permission" its words stay exactly as written.
    # (Until 2026-11-28 the join was done on the words "the landowner" and put a space
    # into UDWR's own "the landowner's".)
    out = re.sub(MARK + r"(?:[ ,]*" + MARK + r")*", MARK, out)
    # "the landowner [number] or the landowner [number]" reads badly; one mention is enough.
    marker = re.escape(PHONE_SUB)
    out = re.sub(MARK + r"\s*" + marker + r"(?:\s*(?:,|or|and)?\s*" + MARK + r"\s*" + marker + r")+",
                 MARK + " " + PHONE_SUB, out)
    # Independent of the stems, on purpose: a capitalised word left standing directly in
    # front of a removed person is the front half of a name the stems did not know.
    for word in re.findall(r"\b([A-Z][a-z]+)[ ,]+" + MARK, out):
        if word not in SAFE:
            raise ValueError("redaction left a word that reads as a name in front of the landowner")
    out = out.replace(MARK, "the landowner")
    out = re.sub(r"\s+([.,;:])", r"\1", out)          # redaction can leave " ." behind
    out = " ".join(out.split())
    if _has_number(out):
        # The text is not put in the message: this is printed in a public build log.
        raise ValueError("redaction left a run of seven or more digits in the rule text")
    for stem in stems:
        if re.search(r"\b" + re.escape(stem) + (r"" if len(stem) >= 4 else r"\b"), out, re.IGNORECASE):
            raise ValueError("redaction left a landowner name in the rule text")
    return out


# Shown in place of a rule text that could not be proved clean. It asks for a call, so
# such a property joins the call-first list and is never shown as if it had no rule.
WITHHELD = ("[UDWR's wording for this property is not shown here, because a person's details could not be "
            "taken out of it safely. Read it on UDWR's own map, or call the DWR regional office, before you go.]")
# Record ids and web addresses: long runs of digits that are nobody's number.
NOT_WORDING = {"GlobalID", "streamID", "habitatManagementPlan"}


def _name_left(text):
    """True when something that reads as a person is still near a note left in a number's
    place: a capitalised word that is not one of the known ones, whatever its alphabet or
    case, or an email address. redact() finds a name by its place in front of a number; this
    looks on both sides and does not use what redact() found. A lower-case name is not seen."""
    for match in re.finditer(re.escape(PHONE_SUB), text):
        near = text[max(0, match.start() - 60):match.start()] + " " + text[match.end():match.end() + 60]
        near = MONTH_DAY.sub(" ", near.replace(PHONE_SUB, " "))
        for word in re.findall(r"[^\W\d_]+", near):
            if word[0].isupper() and word.capitalize() not in SAFE and word not in SAFE:
                return True
        if "@" in near:
            return True
    return False


def strip_layer(layer):
    """Take landowners' names and phone numbers out of UDWR's property layer before it is
    saved. The file is served on a public website and kept in a public repository, and the
    change log quotes its rule text, so this runs before either sees it.

    Only a text that holds a number is touched. Every other text keeps UDWR's words, spacing
    included. Works in place; returns (texts cleaned, texts withheld), counts only, because
    the caller prints them in a public log. Never raises over one text: that text is replaced
    by WITHHELD, which says so on the screen."""
    cleaned = withheld = 0
    for feature in layer["features"]:
        fields = feature.get("properties") or {}
        for key, text in fields.items():
            field = key.rsplit(".", 1)[-1]
            if not isinstance(text, str) or field in NOT_WORDING:
                continue
            # The rule text gets the strict test. Elsewhere only a run with a telephone
            # number's count of digits counts: a habitat note gives a range of elevations.
            if not (_phone_like(text) or (field == "restrictions" and _has_number(text))):
                continue
            # A run of some other length is two numbers together, an extension, or a date in
            # a form not known here. Not worth a guess: the text is withheld, and says so.
            odd = any(len(re.sub(r"\D", "", run)) not in (7, 10, 11) for run in _number_runs(text))
            try:
                clean_text = None if odd else redact("", text)
            except ValueError:
                clean_text = None
            if clean_text is None or _name_left(clean_text):
                fields[key] = WITHHELD
                withheld += 1
            else:
                fields[key] = clean_text
                cleaned += 1
    return cleaned, withheld


def read_layer(path):
    layer = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(layer, dict) or not isinstance(layer.get("features"), list):
        raise ValueError("expected a GeoJSON features list")
    if any(not isinstance(feature, dict) or not isinstance(feature.get("properties"), dict)
           for feature in layer["features"]):
        raise ValueError("expected a properties object on every feature")
    return layer


def read_archive(path):
    """The dated record of the closed service. Its wording was redacted when it was made;
    this proves it again, so a hand edit that lets a number in publishes nothing."""
    archive = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(archive, dict) or not isinstance(archive.get("properties"), list):
        raise ValueError("expected a properties list")
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(archive.get("_last_read"))):
        raise ValueError("expected _last_read as YYYY-MM-DD")
    datetime.date.fromisoformat(archive["_last_read"])
    for old in archive["properties"]:
        if not isinstance(old, dict) or not isinstance(old.get("asks"), str) or not old["asks"].strip():
            raise ValueError("expected asks wording on every property")
        if old.get("dwr_id") is not None and (isinstance(old["dwr_id"], bool) or not isinstance(old["dwr_id"], int)):
            raise ValueError("expected dwr_id as a whole number or null")
        old.setdefault("dwr_id", None)
        if _has_number(old["asks"].replace(PHONE_SUB, "")):
            raise ValueError("a phone number is in the dated wording")
    return archive


def main(data_dir=None, archive_path=None):
    data_dir = Path(data_dir) if data_dir is not None else DATA_DIR
    archive_path = Path(archive_path) if archive_path is not None else ARCHIVE
    try:
        dwr = read_layer(data_dir / "raw_dwr_properties.json")
    except (OSError, ValueError) as error:
        print("cannot read {}: {}".format("raw_dwr_properties.json", error))
        return 1
    try:
        archive = read_archive(archive_path)
    except (OSError, ValueError, TypeError) as error:
        print("cannot read {}: {}".format(archive_path.name, error))
        return 1
    properties = build_listing(dwr, archive)
    output = data_dir / "access_contacts.json"
    try:
        previous = json.loads(output.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        previous = None
    if isinstance(previous, dict) and previous.get("properties") == properties:
        print("unchanged")
        return 0
    document = {
        "_source": SOURCE, "_note": NOTE,
        "_built": datetime.date.today().isoformat(), "properties": properties,
    }
    output.write_text(json.dumps(document, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print("wrote docs/data/ut/access_contacts.json: {} properties, {} ask for contact, "
          "{} of those on UDWR's earlier listing, {} with a number".format(
              len(properties), sum(entry["needs_contact"] for entry in properties),
              sum("earlier" in entry for entry in properties),
              sum(bool(entry["phones"]) for entry in properties),
          ))
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""Synthetic contact-builder tests plus a counts-only real-data provenance check."""

import datetime
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest

sys.dont_write_bytecode = True
from scraper import build_access_contacts as builder


ROOT = Path(__file__).resolve().parents[1]


def layer(*features):
    return {"type": "FeatureCollection", "features": list(features)}


def wia(name="T Example Ranch", county="Example", rule="Call first.", contact="", geometry=None):
    fields = {
        "PropertyID": "{ABC-123}", "Name": name, "County": county,
        "SpecialRestrict": rule, "ContactInfo": contact,
    }
    return {"properties": {"UDWR.DWRADMIN.DWR_PROPERTIES." + key: value
                           for key, value in fields.items()}, "geometry": geometry}


def dwr(name="TExample Ranch", county="Example", rule="Written permission required.", geometry=None,
        number=230, program="Test program"):
    return {"properties": {"id": number, "name": name, "county": county,
                           "type_": program, "restrictions": rule}, "geometry": geometry}


def archive(*properties, read="2026-10-28"):
    """The dated record of the closed Walk-In Access service, in the shape the builder reads."""
    return {"_last_read": read, "properties": [dict(item) for item in properties]}


def earlier(number=230, asks="Hunters must contact the landowner first."):
    return {"dwr_id": number, "county": "Example", "asks": asks}


class PhoneTests(unittest.TestCase):
    def test_published_formats(self):
        for value in ("(435) 555-0142", "435-555-0142", "435.555.0142",
                      "1-(435)-555-0142", "(435)555-0142"):
            with self.subTest(format=value):
                self.assertEqual(builder.phone_numbers(value), ["4355550142"])

    def test_two_numbers_in_order_and_deduplicated(self):
        text = "Call (435) 555-0143 or (435) 555-0142; retry (435) 555-0143."
        self.assertEqual(builder.phone_numbers(text), ["4355550143", "4355550142"])

    def test_dates_zip_codes_and_short_numbers_are_not_phones(self):
        self.assertEqual(builder.phone_numbers("2026-09-28, 84010-1234, 555-0142"), [])


class PropertyTests(unittest.TestCase):
    def test_unqualified_property_is_left_out(self):
        entries = builder.build_properties(layer(wia(rule="Foot access only.")), layer())
        self.assertEqual(entries, [])

    def test_merge_normalized_name_and_county(self):
        entries = builder.build_properties(
            layer(wia(contact="Pat: (435) 555-0142")), layer(dwr(county="EXAMPLE")))
        self.assertEqual(len(entries), 1)
        entry = entries[0]
        self.assertEqual(entry["ids"], ["wia:abc-123", "dwr:230"])
        self.assertEqual(entry["asks"], "Call first. Written permission required.")
        self.assertEqual(entry["program"], "Walk-In Access")
        self.assertEqual(entry["phones"], [])
        self.assertNotIn("Pat", entry["contact"])
        self.assertTrue(entry["needs_contact"])

    def test_merge_keeps_id_from_unqualified_counterpart(self):
        entries = builder.build_properties(layer(wia()), layer(dwr(rule="Foot access only.")))
        self.assertEqual(entries[0]["ids"], ["wia:abc-123", "dwr:230"])
        self.assertEqual(entries[0]["asks"], "Call first. Foot access only.")

    def test_identical_rules_are_not_repeated(self):
        entries = builder.build_properties(layer(wia()), layer(dwr(rule="Call first.")))
        self.assertEqual(entries[0]["asks"], "Call first.")

    def test_contact_precedes_rules_for_number_order(self):
        entries = builder.build_properties(
            layer(wia(contact="(435) 555-0143", rule="Call (435) 555-0142 or (435) 555-0143.")),
            layer(dwr(rule="Call (435) 555-0144.")))
        # Numbers are never published; the requirement to call survives without them.
        self.assertEqual(entries[0]["phones"], [])
        self.assertNotIn("555", entries[0]["asks"])
        self.assertIn(builder.PHONE_SUB, entries[0]["asks"])

    def test_empty_name_uses_propname_and_all_text_is_normalized(self):
        feature = wia(name=" \n ", county=" Example\tCounty ", rule=None, contact=" Pat\n (435) 555-0142 ")
        feature["properties"]["UDWR.DWRADMIN.DWR_PROPERTIES.PropName"] = " T\tExample Ranch "
        entries = builder.build_properties(layer(feature), layer())
        self.assertEqual(entries[0]["name"], "T Example Ranch")
        self.assertEqual(entries[0]["county"], "Example County")
        self.assertEqual(entries[0]["asks"], "")
        # A contact that is only a person and a number becomes the routing line.
        self.assertEqual(entries[0]["contact"], builder.ROUTE)
        self.assertNotIn("Pat", entries[0]["contact"])
        self.assertNotIn("555", entries[0]["contact"])
        self.assertTrue(entries[0]["needs_contact"])

    def test_ask_is_case_insensitive_in_contact_or_rule(self):
        for wording in ("CONTACT THE LANDOWNER", "Landowner must be contacted",
                        "Landowner should be contacted", "CALL", "by phone",
                        "Written permission", "Permission from the owner"):
            with self.subTest(wording=wording):
                entries = builder.build_properties(layer(wia(rule="", contact=wording)), layer())
                self.assertTrue(entries[0]["needs_contact"])

    def test_number_alone_in_rule_qualifies(self):
        entries = builder.build_properties(layer(wia(rule="(435) 555-0142")), layer())
        self.assertEqual(entries[0]["phones"], [])
        self.assertEqual(entries[0]["asks"], builder.PHONE_SUB)
        # A bare number still means the property wants a call.
        self.assertTrue(entries[0]["needs_contact"])

    def test_run_together_number_is_redacted(self):
        """UDWR writes some numbers as 1(435)-5550143, with no separator before the last
        four. The first redactor missed that shape and its check used the same pattern, so
        the number shipped. Both the stripper and the independent check must catch it."""
        for shape in ("1(435)-5550143", "1-(435)-555-0142", "4355550143", "(435) 555 0143"):
            with self.subTest(shape=shape):
                entries = builder.build_properties(
                    layer(wia(rule="Call the owner at " + shape + " before you go.")), layer())
                self.assertEqual(entries[0]["phones"], [])
                self.assertNotIn("0143", entries[0]["asks"])
                self.assertNotIn("0142", entries[0]["asks"])
                self.assertFalse(builder._has_number(entries[0]["asks"]))

    def test_dates_and_small_numbers_survive_redaction(self):
        entries = builder.build_properties(
            layer(wia(rule="Call first. Open Oct. 3, 2026-Jan. 16, 2027. No more than 2 dogs.")), layer())
        self.assertIn("2026", entries[0]["asks"])
        self.assertIn("2 dogs", entries[0]["asks"])

    def test_outside_utah_position_is_dropped_but_entry_remains(self):
        geometry = {"type": "Polygon", "coordinates": [[[-120, 45], [-121, 46], [-120, 45]]]}
        entries = builder.build_properties(layer(wia(geometry=geometry)), layer())
        self.assertEqual(len(entries), 1)
        self.assertNotIn("lat", entries[0])
        self.assertNotIn("lon", entries[0])

    def test_first_ring_of_first_polygon_and_rounding(self):
        ring = [[-112.123456, 40.123456], [-112.223456, 40.223456], [-112.123456, 40.123456]]
        ignored_ring = [[0, 0], [0, 1], [0, 0]]
        expected = {"lat": 40.15679, "lon": -112.15679}
        self.assertEqual(builder.position({"type": "Polygon", "coordinates": [ring, ignored_ring]}), expected)
        self.assertEqual(builder.position({"type": "MultiPolygon", "coordinates": [[ring, ignored_ring], [ignored_ring]]}), expected)

    def test_sorted_by_county_then_name(self):
        entries = builder.build_properties(
            layer(wia(name="T Z Ranch", county="A County"),
                  wia(name="T A Ranch", county="B County"),
                  wia(name="T A Ranch", county="A County")), layer())
        self.assertEqual([(entry["county"], entry["name"]) for entry in entries],
                         [("A County", "T A Ranch"), ("A County", "T Z Ranch"), ("B County", "T A Ranch")])


class ListingTests(unittest.TestCase):
    """What ships: the live layer's own words, and the closed service's words kept apart and dated."""

    WIA = builder.WIA_TYPE

    def test_live_words_that_ask_stand_alone(self):
        entries = builder.build_listing(
            layer(dwr(rule="All hunters must call the landowner first.", program=self.WIA)), archive(earlier()))
        self.assertEqual(len(entries), 1)
        self.assertEqual(entries[0]["ids"], ["dwr:230"])
        self.assertEqual(entries[0]["asks"], "All hunters must call the landowner first.")
        self.assertNotIn("earlier", entries[0])
        self.assertNotIn("earlier_read", entries[0])
        self.assertEqual(entries[0]["contact"], builder.ROUTE)

    def test_earlier_words_are_kept_apart_and_dated_when_live_words_do_not_ask(self):
        entries = builder.build_listing(
            layer(dwr(rule="no camping, no target shooting", program=self.WIA)), archive(earlier()))
        self.assertEqual(len(entries), 1)
        entry = entries[0]
        self.assertEqual(entry["asks"], "no camping, no target shooting")
        self.assertEqual(entry["earlier"], "Hunters must contact the landowner first.")
        self.assertEqual(entry["earlier_read"], "2026-10-28")
        self.assertTrue(entry["needs_contact"])
        self.assertFalse(entry["number_listed"])
        self.assertEqual(entry["contact"], builder.ROUTE_EARLIER)
        self.assertNotIn("_keep", entry)

    def test_earlier_words_need_a_live_walk_in_access_row(self):
        rule = "no camping"
        for name, live, record in (
                ("no row in the live layer", layer(dwr(rule=rule, number=231, program=self.WIA)), archive(earlier())),
                ("the live row is another program", layer(dwr(rule=rule, program="Wildlife Management Area")), archive(earlier())),
                ("the record was never matched to a row", layer(dwr(rule=rule, program=self.WIA)), archive(earlier(number=None)))):
            with self.subTest(case=name):
                self.assertEqual(builder.build_listing(live, record), [])

    def test_a_live_property_without_an_ask_or_a_record_is_left_out(self):
        self.assertEqual(builder.build_listing(layer(dwr(rule="Foot access only.", program=self.WIA)), archive()), [])

    def test_name_before_a_run_together_number_is_removed(self):
        """UDWR's live layer writes two people and two numbers in one sentence, the second
        number with no separator before its last four. With the closed service's contact
        field gone, the second first name came through. It must not."""
        rule = "All hunters must call first. Dana Example (435) 555-0142, Rex Example 1(435)-5550143."
        entry = builder.build_listing(layer(dwr(rule=rule, program=self.WIA)), archive())[0]
        for word in ("Dana", "Rex", "Example", "555"):
            self.assertNotIn(word, entry["asks"])
        self.assertTrue(entry["asks"].startswith("All hunters must call first. the landowner"))
        self.assertTrue(entry["number_listed"])

    def test_a_short_name_does_not_take_a_longer_word_with_it(self):
        rule = "Call Rex Example 1(435)-5550143. Rexburg Road gate stays shut. Any time after sunrise."
        entry = builder.build_listing(layer(dwr(rule=rule, program=self.WIA)), archive())[0]
        self.assertNotIn("Rex ", entry["asks"])
        self.assertIn("Rexburg Road gate stays shut. Any time after sunrise.", entry["asks"])
        self.assertTrue(entry["asks"].startswith("Call the landowner"))

    def test_a_year_range_is_not_a_phone_number_and_the_word_before_it_is_not_a_name(self):
        entry = builder.build_listing(
            layer(dwr(rule="Call first. Gates Closed for the 2025-2026 season.", program=self.WIA)), archive())[0]
        self.assertEqual(entry["asks"], "Call first. Gates Closed for the 2025-2026 season.")
        self.assertFalse(entry["number_listed"])

    def test_a_number_written_with_slashes_is_removed(self):
        for shape in ("435/555/0143", "(435)/555-0143", "435 / 555 / 0143"):
            with self.subTest(shape=shape):
                entry = builder.build_listing(
                    layer(dwr(rule="Call first: Dana Example (435) 555-0142 or " + shape + ".", program=self.WIA)), archive())[0]
                self.assertNotIn("0143", entry["asks"])
                self.assertNotIn("0142", entry["asks"])
                self.assertFalse(builder._has_number(entry["asks"]))

    def test_a_number_with_any_separator_is_never_published(self):
        """Square brackets, underscores, commas, dashes, a plus sign, a colon: the number is
        removed, or the builder stops. Either way no digit of it reaches the file."""
        for shape in ("435-[555]-0143", "435 555 [0143]", "[435] 555 0143", "435_555_0143", "435,555,0143",
                      "435\u2013555\u20130143", "+1 435 555 0143", "435 . 555 . 0143", "435:555:0143",
                      "4 3 5 5 5 5 0 1 4 3", "555-0143", "435*555*0143", "435 -- 555 -- 0143", "435  ---  555  ---  0143"):
            with self.subTest(shape=shape):
                live = layer(dwr(rule="Call first: Dana Example " + shape + " after dark.", program=self.WIA))
                try:
                    words = builder.build_listing(live, archive())[0]["asks"]
                except ValueError as error:
                    self.assertNotIn("0143", str(error))
                    continue
                self.assertNotIn("0143", words)
                self.assertNotIn("Dana", words)
                self.assertFalse(builder._has_number(words))

    def test_a_year_range_cannot_hide_a_number_beside_it(self):
        for shape in ("435: 2025-2026", "435 --- 2025-2026", "4-355-2025-2026", "2025-2026:435", "2025-2026 2025-2026",
                      "435-555-0142 435-555-0143", "(2025-2026) 555 0143"):
            with self.subTest(shape=shape):
                self.assertTrue(builder._has_number("Gate " + shape + " after dark."))
                try:
                    words = builder.redact("", "Call first: " + shape + " after dark.")
                except ValueError:
                    continue
                self.assertFalse(builder._has_number(words))
        for words in ("Closed for the 2025-2026 season.", "Closed 2025 - 2026.", "Open (2025/2026) only."):
            with self.subTest(words=words):
                self.assertFalse(builder._has_number(words))
                self.assertEqual(builder.redact("", words), words)

    def test_an_unpublished_row_the_redactor_cannot_clear_does_not_stop_the_list(self):
        odd = dwr(name="T Other", rule="Gate code 435:555:0143.", number=231, program="Wildlife Management Area")
        entries = builder.build_listing(layer(dwr(rule="Call first.", program=self.WIA), odd), archive())
        self.assertEqual([entry["ids"] for entry in entries], [["dwr:230"]])
        with self.assertRaises(ValueError) as raised:
            builder.build_listing(layer(dwr(rule="no camping 435:555:0143", program=self.WIA)), archive(earlier()))
        self.assertIn("dwr:230", str(raised.exception))
        self.assertNotIn("0143", str(raised.exception))

    def test_udwrs_own_the_landowner_is_left_exactly_as_written(self):
        """The join of removed words used to work on the words "the landowner" and put a
        space into UDWR's own "the landowner's". Its words are not the redactor's to touch."""
        rule = "No hunting without the landowner's written permission. Contact the landowner, the landowner's agent or DWR."
        for record in (archive(), archive(earlier(asks=rule))):
            with self.subTest(earlier=bool(record["properties"])):
                entry = builder.build_listing(layer(dwr(rule=rule, program=self.WIA)), record)[0]
                self.assertEqual(entry["asks"], rule)
        self.assertEqual(builder.redact("", rule), rule)
        self.assertEqual(builder.redact("", "Ask the landowner. Call Dana Example (435) 555-0142."),
                         "Ask the landowner. Call the landowner " + builder.PHONE_SUB + ".")

    def test_a_name_fragment_in_front_of_the_placeholder_publishes_nothing(self):
        with self.assertRaises(ValueError):
            # "Zed" is too far ahead of the number to be collected, but it stands right in
            # front of a word that was: a name the stems only half knew.
            builder.redact("", "Zed Pat owns the gate, the far pasture beyond the creek and the old corral. "
                               "Call Pat (435) 555-0142.")

    def test_the_dated_record_is_proved_clean_before_use(self):
        with tempfile.TemporaryDirectory(prefix=".test-access-", dir=ROOT) as directory:
            path = Path(directory) / "record.json"
            for name, contents in (
                    ("a number in the wording", archive(earlier(asks="Call (435) 555-0142 first."))),
                    ("a run-together number", archive(earlier(asks="Call 1(435)-5550143 first."))),
                    ("no wording", archive(earlier(asks=" "))),
                    ("no date", {"properties": []}),
                    ("a date that is not a date", archive(read="2026-13-45")),
                    ("an id that is not a whole number", archive(earlier(number="230"))),
                    ("not a record at all", [])):
                with self.subTest(case=name):
                    path.write_text(json.dumps(contents), encoding="utf-8")
                    with self.assertRaises((ValueError, TypeError)):
                        builder.read_archive(path)
            path.write_text(json.dumps(archive(earlier(asks="Call first. " + builder.PHONE_SUB))), encoding="utf-8")
            self.assertEqual(len(builder.read_archive(path)["properties"]), 1)


class FileTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory(prefix=".test-access-", dir=ROOT)
        self.addCleanup(self.directory.cleanup)
        self.data_dir = Path(self.directory.name)
        self.output = self.data_dir / "access_contacts.json"
        self.archive = self.data_dir / "record.json"
        self.write_input("raw_dwr_properties.json", layer(dwr(rule="Call first.")))
        self.write_input("record.json", archive())

    def write_input(self, filename, contents):
        (self.data_dir / filename).write_text(json.dumps(contents), encoding="utf-8")

    def run_builder(self):
        code = ("from pathlib import Path; import sys; from scraper.build_access_contacts import main; "
                "sys.exit(main(Path(sys.argv[1]), Path(sys.argv[2])))")
        return subprocess.run([sys.executable, "-B", "-c", code, str(self.data_dir), str(self.archive)],
                              cwd=ROOT, capture_output=True, text=True)

    def test_missing_input_exits_one_and_preserves_output_bytes(self):
        for filename in ("raw_dwr_properties.json", "record.json"):
            with self.subTest(filename=filename):
                original = (self.data_dir / filename).read_bytes()
                (self.data_dir / filename).unlink()
                sentinel = b'{"previous": "unchanged bytes"}\n'
                self.output.write_bytes(sentinel)
                result = self.run_builder()
                self.assertEqual(result.returncode, 1)
                self.assertIn(filename, result.stdout)
                self.assertEqual(self.output.read_bytes(), sentinel)
                (self.data_dir / filename).write_bytes(original)

    def test_invalid_input_exits_one_and_preserves_output_bytes(self):
        for filename in ("raw_dwr_properties.json", "record.json"):
            with self.subTest(filename=filename):
                original = (self.data_dir / filename).read_bytes()
                (self.data_dir / filename).write_text("{invalid JSON", encoding="utf-8")
                sentinel = b'{"previous": "unchanged bytes"}\n'
                self.output.write_bytes(sentinel)
                result = self.run_builder()
                self.assertEqual(result.returncode, 1)
                self.assertIn(filename, result.stdout)
                self.assertEqual(self.output.read_bytes(), sentinel)
                (self.data_dir / filename).write_bytes(original)

    def test_a_number_in_the_dated_record_exits_one_and_preserves_output_bytes(self):
        self.write_input("record.json", archive(earlier(asks="Call (435) 555-0142 first.")))
        sentinel = b'{"previous": "unchanged bytes"}\n'
        self.output.write_bytes(sentinel)
        result = self.run_builder()
        self.assertEqual(result.returncode, 1)
        self.assertIn("record.json", result.stdout)
        self.assertNotIn("555", result.stdout)
        self.assertEqual(self.output.read_bytes(), sentinel)

    def test_the_old_walk_in_access_file_is_not_needed(self):
        self.assertFalse((self.data_dir / "raw_wia_properties.json").exists())
        self.assertEqual(self.run_builder().returncode, 0)

    def test_earlier_words_reach_the_file_with_their_date(self):
        self.write_input("raw_dwr_properties.json", layer(dwr(rule="no camping", program=builder.WIA_TYPE)))
        self.write_input("record.json", archive(earlier()))
        result = self.run_builder()
        self.assertEqual(result.returncode, 0)
        self.assertEqual(result.stdout.strip(),
                         "wrote docs/data/ut/access_contacts.json: 1 properties, 1 ask for contact, "
                         "1 of those on UDWR's earlier listing, 0 with a number")
        entry = json.loads(self.output.read_text(encoding="utf-8"))["properties"][0]
        self.assertEqual((entry["earlier"], entry["earlier_read"]), ("Hunters must contact the landowner first.", "2026-10-28"))

    def test_second_run_prints_unchanged_and_preserves_date_bytes_and_mtime(self):
        first = self.run_builder()
        self.assertEqual(first.returncode, 0)
        self.assertEqual(first.stdout.strip(),
                         "wrote docs/data/ut/access_contacts.json: 1 properties, 1 ask for contact, "
                         "0 of those on UDWR's earlier listing, 0 with a number")
        old = json.loads(self.output.read_text(encoding="utf-8"))
        old["_built"] = "2000-01-01"
        self.output.write_text(json.dumps(old, indent=1) + "\n", encoding="utf-8")
        before = self.output.read_bytes()
        mtime = self.output.stat().st_mtime_ns
        second = self.run_builder()
        self.assertEqual(second.returncode, 0)
        self.assertEqual(second.stdout.strip(), "unchanged")
        self.assertEqual(self.output.read_bytes(), before)
        self.assertEqual(self.output.stat().st_mtime_ns, mtime)

    def test_empty_result_is_written_with_metadata(self):
        self.write_input("raw_dwr_properties.json", layer(dwr(rule="Foot access only.")))
        result = self.run_builder()
        self.assertEqual(result.returncode, 0)
        output = json.loads(self.output.read_text(encoding="utf-8"))
        self.assertEqual(output["properties"], [])
        self.assertEqual(output["_source"], builder.SOURCE)
        self.assertEqual(output["_note"], builder.NOTE)
        self.assertEqual(output["_built"], datetime.date.today().isoformat())

    def test_unicode_is_written_without_ascii_escapes(self):
        self.write_input("raw_dwr_properties.json", layer(dwr(name="T Ex\u00e1mple Ranch", rule="Call first.")))
        self.assertEqual(self.run_builder().returncode, 0)
        contents = self.output.read_text(encoding="utf-8")
        self.assertIn("T Ex\u00e1mple Ranch", contents)
        self.assertNotIn("\\u00e1", contents)


class WalkInSpellingTests(unittest.TestCase):
    def test_either_spelling_keeps_a_dated_property_on_the_list(self):
        for kind in ("Walk In Access", "Walk-In Access", "walk-in access", "Walkin Access", " Walk-In  Access "):
            with self.subTest(kind=kind):
                listed = builder.build_listing(layer(dwr(rule="Foot access only.", program=kind)), archive(earlier()))
                self.assertEqual([entry["earlier"] for entry in listed], [earlier()["asks"]])

    def test_another_kind_of_property_does_not(self):
        for kind in ("Wildlife Management Area", "Angler Access", "Hunter Access", "Walking Trail", "", None):
            with self.subTest(kind=kind):
                self.assertEqual(builder.build_listing(
                    layer(dwr(rule="Foot access only.", program=kind)), archive(earlier())), [])

    def test_every_live_row_that_says_walk_is_read_as_walk_in_access(self):
        """Red if UDWR respells it in a way the list and the map would miss."""
        live = builder.read_layer(builder.DATA_DIR / "raw_dwr_properties.json")
        kinds = {str(feature["properties"].get("type_")) for feature in live["features"]}
        walk = {kind for kind in kinds if "walk" in kind.lower()}
        self.assertTrue(walk)
        self.assertEqual({kind for kind in walk if not builder.is_walk_in(kind)}, set())
        named = [feature["properties"] for feature in live["features"]
                 if str(feature["properties"].get("name") or "").strip().endswith(" WIA")]
        self.assertEqual(sum(not builder.is_walk_in(fields.get("type_")) for fields in named), 0,
                         "a property UDWR names WIA is not typed as Walk-In Access")
        self.assertEqual({kind for kind in walk if kind.lower()[:7] not in ("walk in", "walk-in", "walkin ")}, set())


class StripLayerTests(unittest.TestCase):
    """The live layer is cleaned before refresh.py saves it. Names and numbers are made up."""

    ASKS = "All hunters must call landowner before accessing the property. "
    MARKED = ASKS + "the landowner " + builder.PHONE_SUB

    def strip(self, rule, **fields):
        source = layer(dwr(rule=rule))
        source["features"][0]["properties"].update(fields)
        counts = builder.strip_layer(source)
        return source["features"][0]["properties"], counts

    def test_the_requirement_stays_word_for_word_and_the_people_go(self):
        for people in ("Pat Sample 1-(435)-555-0142 or Lee Sample 1-(435)-555-0143",
                       "Pat Sample 1(435)-555-0142, Lee Sample 1(435)-5550143",
                       "Pat Sample 435.555.0142 and Lee Sample (435) 555-0143",
                       "Pat Sample 4355550142"):
            with self.subTest(shape=people):
                fields, counts = self.strip(self.ASKS + people)
                self.assertEqual(fields["restrictions"], self.MARKED)
                self.assertEqual(counts, (1, 0))

    def test_a_text_with_no_number_is_left_exactly_as_it_came(self):
        for rule in ("Foot access only.  Closed 2025-2026 season ", " Call the landowner's agent first", "", None):
            with self.subTest(rule=rule):
                fields, counts = self.strip(rule)
                self.assertEqual(fields["restrictions"], rule)
                self.assertEqual(counts, (0, 0))

    def test_ids_addresses_and_elevations_are_not_numbers(self):
        given = {"GlobalID": "4355550142-ab", "streamID": "4355550142", "id": 4355550142,
                 "habitatManagementPlan": "https://example.com/d/4355550142/edit",
                 "primaryHabitatSpecies": "High winter range (6500- 7500 feet)"}
        fields, counts = self.strip("Foot access only.", **given)
        self.assertEqual({key: fields[key] for key in given}, given)
        self.assertEqual(counts, (0, 0))

    def test_a_number_in_another_field_goes_too(self):
        fields, counts = self.strip("Foot access only.", closureDates="Call Pat Sample 435-555-0142 for dates")
        self.assertEqual(fields["closureDates"], "Call the landowner " + builder.PHONE_SUB + " for dates")
        self.assertEqual(counts, (1, 0))

    def test_a_text_that_cannot_be_proved_clean_is_withheld_and_still_asks_for_a_call(self):
        rule = self.ASKS + "435:555:0142"
        with self.assertRaises(ValueError):
            builder.redact("", rule)
        fields, counts = self.strip(rule)
        self.assertEqual(fields["restrictions"], builder.WITHHELD)
        self.assertEqual(counts, (0, 1))
        entry = builder.build_properties(layer(), layer(dwr(rule=fields["restrictions"])))[0]
        self.assertTrue(entry["needs_contact"])
        self.assertEqual(entry["asks"], builder.WITHHELD)

    def test_a_name_the_redactor_leaves_beside_the_note_is_withheld(self):
        for people in ("Pat Sample 435-555-0142 435-555-0143", "Pat Sample 435-555-0142 ext 2041",
                       "435-555-0142 Pat Sample", "PAT SAMPLE 435-555-0142", "Pat McSample 435-555-0142",
                       "Pat S\u00e1mple 435-555-0142", "Pat Sample 435-555-0142 pat@example.com"):
            with self.subTest(shape=people):
                fields, counts = self.strip(self.ASKS + people)
                kept = fields["restrictions"].replace(builder.PHONE_SUB, "")
                self.assertNotRegex(kept.lower(), "pat|s[a\u00e1]mple|@|0142")
                self.assertEqual(sum(counts), 1)

    def test_dates_in_figures_are_not_numbers(self):
        for rule in ("Closed 12/1/2026 - 3/15/2027.", "Closed 12/1/26-3/15/27", "Open 9/1 - 2/28, foot access only",
                     "Closed 12-1-2026 to 3-15-2027", "Closed 2026-12-01 to 2027-03-15",
                     "Closed 12/1/2026-3/15/2027", "Closed 12/1-3/15"):
            with self.subTest(rule=rule):
                fields, counts = self.strip(rule)
                self.assertEqual(fields["restrictions"], rule)
                self.assertEqual(counts, (0, 0))
        fields, counts = self.strip("Closed 12/1/2026 - 3/15/2027. Call Pat Sample 435-555-0142")
        self.assertEqual(fields["restrictions"], "Closed 12/1/2026 - 3/15/2027. Call the landowner " + builder.PHONE_SUB)
        self.assertEqual(counts, (1, 0))
        fields, counts = self.strip("Open Sept 1 - Feb 28. Call Pat Sample 435-555-0142")
        self.assertEqual(fields["restrictions"], "Open Sept 1 - Feb 28. Call the landowner " + builder.PHONE_SUB)
        self.assertEqual(counts, (1, 0))

    def test_a_run_of_an_odd_length_is_withheld_not_replaced_in_silence(self):
        for rule in ("Closed 12.1.2026 - 3.15.2027", "Open 2026-2027, 2027-2028",
                     "Call 435-555-0142 435-555-0143"):
            with self.subTest(rule=rule):
                fields, counts = self.strip(rule)
                self.assertEqual(fields["restrictions"], builder.WITHHELD)
                self.assertEqual(counts, (0, 1))

    def test_a_person_named_like_a_month_still_goes(self):
        for people in ("June Sample 435-555-0142", "Pat April 435-555-0142", "435-555-0142 June"):
            with self.subTest(shape=people):
                fields, _ = self.strip(self.ASKS + people)
                self.assertNotRegex(fields["restrictions"], "June|April|Sample|Pat")

    def test_a_number_written_like_a_date_still_goes(self):
        for number in ("435/555/0142", "1/435/555/0142", "435-555-0142", "12/435/5550142"):
            with self.subTest(number=number):
                fields, _ = self.strip(self.ASKS + "Pat Sample " + number)
                self.assertNotRegex(fields["restrictions"], r"\d")
                self.assertNotIn("Sample", fields["restrictions"])

    def test_stripping_twice_changes_nothing_more(self):
        fields, _ = self.strip(self.ASKS + "Pat Sample 1-(435)-555-0142")
        again, counts = self.strip(fields["restrictions"])
        self.assertEqual(again["restrictions"], fields["restrictions"])
        self.assertEqual(counts, (0, 0))

    def test_the_access_list_is_the_same_from_the_stripped_layer(self):
        for rule in (self.ASKS + "Pat Sample 1-(435)-555-0142 or Lee Sample 1(435)-5550143",
                     "Pat Sample 435-555-0142", "Hunters must contact the landowner first.", "Foot access only."):
            with self.subTest(rule=rule):
                before = builder.build_properties(layer(), layer(dwr(rule=rule)))
                stripped = layer(dwr(rule=rule))
                builder.strip_layer(stripped)
                self.assertEqual(builder.build_properties(layer(), stripped), before)

    def test_the_refresh_strips_before_it_compares_or_saves(self):
        code = (ROOT / "scraper" / "refresh.py").read_text(encoding="utf-8")
        loop = code[code.index("for key, spec in S.ARCGIS.items():"):code.index("# Probe for a newer pheasant-release")]
        steps = [loop.index(step) for step in ("fetch_all(", "AC.strip_layer(cur)", "load_prev(name)",
                                               "AC.strip_layer(prev)", "watch_diff(key, prev, cur", "save(name, cur)")]
        self.assertEqual(steps, sorted(steps))


class RealDataTests(unittest.TestCase):
    def test_the_served_layer_carries_no_landowner_number(self):
        """Runs in the daily gate, after the refresh. Counts only, never the text."""
        live = builder.read_layer(builder.DATA_DIR / "raw_dwr_properties.json")
        found = sum(bool(builder._phone_like(text) or (key == "restrictions" and builder._has_number(text)))
                    for feature in live["features"] for key, text in feature["properties"].items()
                    if isinstance(text, str) and key not in builder.NOT_WORDING)
        self.assertEqual(found, 0, "{} texts in the served layer hold a phone number".format(found))
        named = sum(builder._name_left(text) for feature in live["features"]
                    for text in feature["properties"].values() if isinstance(text, str))
        self.assertEqual(named, 0, "{} texts in the served layer still name a person by a removed number".format(named))

    def test_every_generated_phone_has_same_ordered_digits_in_source_wording(self):
        live = builder.read_layer(builder.DATA_DIR / "raw_dwr_properties.json")
        record = builder.read_archive(builder.ARCHIVE)
        generated = json.loads((builder.DATA_DIR / "access_contacts.json").read_text(encoding="utf-8"))
        entries = generated["properties"]
        self.assertTrue(entries == builder.build_listing(live, record),
                        "Generated property data differs from the live layer and the dated record.")
        invalid = 0
        for entry in entries:
            digits = re.sub(r"\D", "", entry["contact"] + entry["asks"])
            for phone in entry["phones"]:
                if not isinstance(phone, str) or not re.fullmatch(r"\d{10}", phone) or phone not in digits:
                    invalid += 1
        self.assertEqual(invalid, 0, "Generated phone provenance failures: {}".format(invalid))

    def test_the_dated_record_is_the_old_layer_word_for_word(self):
        """Rebuilt from the last stored copy of the closed service's layer, in git."""
        shown = subprocess.run(["git", "show", "20925353:docs/data/ut/raw_wia_properties.json"],
                               cwd=ROOT, capture_output=True, text=True)
        if shown.returncode != 0:
            self.skipTest("the commit that held the old layer is not in this clone")
        old = builder.build_properties(json.loads(shown.stdout), layer())
        record = builder.read_archive(builder.ARCHIVE)
        self.assertEqual(sorted(item["asks"] for item in record["properties"]), sorted(entry["asks"] for entry in old))
        self.assertEqual(sorted(item["wia_id"] for item in record["properties"]),
                         sorted(entry["ids"][0].split(":", 1)[1] for entry in old))

    def test_the_published_file_and_the_dated_record_carry_no_number(self):
        """Counts only: a failure here must not print the number it found."""
        for path in (builder.DATA_DIR / "access_contacts.json", builder.ARCHIVE):
            document = json.loads(path.read_text(encoding="utf-8"))
            words = " ".join(str(item.get(field, "")) for item in document["properties"]
                             for field in ("asks", "earlier", "contact", "name"))
            self.assertFalse(builder._has_number(words.replace(builder.PHONE_SUB, "")),
                             "{} carries a run of seven or more digits".format(path.name))

    def test_earlier_words_are_the_dated_record_word_for_word_on_a_live_walk_in_access_row(self):
        live = builder.read_layer(builder.DATA_DIR / "raw_dwr_properties.json")
        record = builder.read_archive(builder.ARCHIVE)
        kind = {"dwr:" + str(feature["properties"].get("id")): feature["properties"].get("type_")
                for feature in live["features"]}
        wording = {"dwr:" + str(item["dwr_id"]): item["asks"] for item in record["properties"]
                   if item["dwr_id"] is not None}
        entries = json.loads((builder.DATA_DIR / "access_contacts.json").read_text(encoding="utf-8"))["properties"]
        dated = [entry for entry in entries if "earlier" in entry]
        for entry in dated:
            self.assertEqual(len(entry["ids"]), 1)
            self.assertEqual(entry["earlier"], wording.get(entry["ids"][0]))
            self.assertEqual(entry["earlier_read"], record["_last_read"])
            self.assertTrue(builder.is_walk_in(kind.get(entry["ids"][0])))
            self.assertIsNone(builder.ASK.search(entry["asks"]))
        for entry in entries:
            if "earlier" not in entry:
                self.assertTrue(entry["needs_contact"] and builder.ASK.search(entry["asks"]) or entry["number_listed"])


if __name__ == "__main__":
    unittest.main()

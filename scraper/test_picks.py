"""Picks settling (scraper/build_picks.py): no network, fixtures only."""

import datetime
import json
from pathlib import Path
import sys
import unittest

sys.dont_write_bytecode = True
from scraper import build_picks as bp

UTC = datetime.timezone.utc
DATA = Path(__file__).resolve().parents[1] / "docs" / "data" / "ut"


def at(text):
    return datetime.datetime.fromisoformat(text.replace("Z", "+00:00"))


def question(date="2027-02-01", kind="snow", qid="q1", bands=None):
    return {"id": qid, "kind": kind, "site": "828:UT:SNTL", "place": "Trial Lake", "date": date,
            "unit": "in", "source_url": "https://example.test/site",
            "bands": bands or [{"id": "low", "label": "Under 40 in", "lo": None, "hi": 40},
                               {"id": "mid", "label": "40 to 49 in", "lo": 40, "hi": 50},
                               {"id": "high", "label": "50 in or more", "lo": 50, "hi": None}]}


class SettleInstant(unittest.TestCase):
    def test_noon_denver_two_days_after_in_winter(self):
        # 2027-02-03 12:00 MST is 19:00 UTC
        self.assertEqual(bp.settle_instant("2027-02-01"), at("2027-02-03T19:00:00Z"))

    def test_before_and_after_noon(self):
        q = question("2027-02-01")
        self.assertFalse(bp.is_due(q, at("2027-02-03T18:59:59Z")))
        self.assertTrue(bp.is_due(q, at("2027-02-03T19:00:00Z")))
        self.assertTrue(bp.is_due(q, at("2027-02-04T00:00:00Z")))

    def test_the_day_itself_and_the_day_after_are_not_due(self):
        q = question("2027-02-01")
        self.assertFalse(bp.is_due(q, at("2027-02-01T23:59:00Z")))
        self.assertFalse(bp.is_due(q, at("2027-02-02T23:59:00Z")))

    def test_spring_clock_change_between_the_date_and_the_settle_day(self):
        # Daylight time starts Sunday 2027-03-14. The settle day is that Sunday: noon is MDT (UTC-6).
        self.assertEqual(bp.settle_instant("2027-03-12"), at("2027-03-14T18:00:00Z"))
        q = question("2027-03-12")
        self.assertFalse(bp.is_due(q, at("2027-03-14T17:59:00Z")))
        self.assertTrue(bp.is_due(q, at("2027-03-14T18:00:00Z")))
        # 48 hours after midnight MST would be wrong: one day earlier the same wall clock is MST (UTC-7).
        self.assertEqual(bp.settle_instant("2027-03-11"), at("2027-03-13T19:00:00Z"))

    def test_autumn_clock_change_between_the_date_and_the_settle_day(self):
        # Daylight time ends Sunday 2027-11-07. The settle day is that Sunday: noon is MST (UTC-7).
        self.assertEqual(bp.settle_instant("2027-11-05"), at("2027-11-07T19:00:00Z"))
        q = question("2027-11-05")
        self.assertFalse(bp.is_due(q, at("2027-11-07T18:59:00Z")))
        self.assertTrue(bp.is_due(q, at("2027-11-07T19:00:00Z")))
        self.assertEqual(bp.settle_instant("2027-11-04"), at("2027-11-06T18:00:00Z"))

    def test_the_first_real_questions_settle_when_the_packet_says(self):
        questions = json.loads((DATA / "picks_questions.json").read_text())["questions"]
        self.assertEqual(len(questions), 6)
        for q in questions:
            day = datetime.date.fromisoformat(q["date"]) + datetime.timedelta(days=2)
            local = bp.settle_instant(q["date"]).astimezone(bp.DENVER)
            self.assertEqual((local.date(), local.hour, local.minute), (day, 12, 0), q["id"])


class Bands(unittest.TestCase):
    def test_which_band(self):
        q = question()
        self.assertEqual(bp.band_for(q, 12), "low")
        self.assertEqual(bp.band_for(q, 39.99), "low")
        self.assertEqual(bp.band_for(q, 45), "mid")
        self.assertEqual(bp.band_for(q, 70), "high")
        self.assertEqual(bp.band_for(q, 0), "low")

    def test_a_value_on_a_cut_point_goes_to_the_upper_band(self):
        q = question()
        self.assertEqual(bp.band_for(q, 40), "mid")
        self.assertEqual(bp.band_for(q, 50), "high")

    def test_shipped_questions_have_three_gap_free_bands(self):
        for q in json.loads((DATA / "picks_questions.json").read_text())["questions"]:
            b = q["bands"]
            self.assertEqual(len(b), 3, q["id"])
            self.assertIsNone(b[0]["lo"]); self.assertIsNone(b[2]["hi"])
            self.assertEqual(b[0]["hi"], b[1]["lo"], q["id"]); self.assertEqual(b[1]["hi"], b[2]["lo"], q["id"])
            self.assertLess(b[1]["lo"], b[1]["hi"], q["id"])
            for cut in (b[1]["lo"], b[1]["hi"]):          # a cut point lands in the band above it
                self.assertEqual(bp.band_for(q, cut), "mid" if cut == b[1]["lo"] else "high")


class Settling(unittest.TestCase):
    NOW = at("2027-02-04T00:00:00Z")

    def test_settles_a_due_question_and_writes_the_shape(self):
        out, log = bp.settle([question()], {}, self.NOW, {"snow": lambda q: (47.0, "qc V; qa R")})
        self.assertEqual(out, {"q1": {"value": 47, "unit": "in", "date": "2027-02-01", "read_at": "2027-02-04T00:00:00Z",
                                      "flag": "qc V; qa R", "source_url": "https://example.test/site"}})
        self.assertEqual(len(log), 1)

    def test_a_question_not_yet_due_is_not_read(self):
        def boom(q):
            raise AssertionError("must not read before noon two days after")
        out, log = bp.settle([question()], {}, at("2027-02-03T18:59:00Z"), {"snow": boom})
        self.assertEqual(out, {}); self.assertEqual(log, [])

    def test_never_overwrites_an_existing_result(self):
        old = {"q1": {"value": 33, "unit": "in", "date": "2027-02-01", "read_at": "2027-02-03T19:30:00Z", "flag": "", "source_url": "u"}}
        def boom(q):
            raise AssertionError("a settled question must not be read again")
        out, log = bp.settle([question()], old, self.NOW, {"snow": boom})
        self.assertEqual(out, old); self.assertEqual(log, [])
        out, _ = bp.settle([question()], old, self.NOW, {"snow": lambda q: (99.0, "")})
        self.assertEqual(out["q1"]["value"], 33)

    def test_the_input_results_are_not_modified(self):
        old = {}
        bp.settle([question()], old, self.NOW, {"snow": lambda q: (47.0, "")})
        self.assertEqual(old, {})

    def test_a_missing_value_leaves_the_question_unsettled(self):
        out, log = bp.settle([question()], {}, self.NOW, {"snow": lambda q: None})
        self.assertEqual(out, {})
        self.assertEqual(len(log), 1); self.assertIn("no value", log[0])

    def test_a_failed_read_leaves_it_unsettled_and_the_others_go_on(self):
        def flaky(q):
            if q["id"] == "bad":
                raise OSError("timed out")
            return 12.0, ""
        out, log = bp.settle([question(qid="bad"), question(qid="good")], {}, self.NOW, {"snow": flaky})
        self.assertEqual(list(out), ["good"]); self.assertEqual(len(log), 2)

    def test_whole_numbers_are_written_whole_and_lake_values_keep_their_decimal(self):
        q = question(kind="lake", qid="lake")
        q["unit"] = "ft"
        out, _ = bp.settle([q], {}, self.NOW, {"lake": lambda q: (4191.3, "P (Provisional data subject to revision.)")})
        self.assertEqual(out["lake"]["value"], 4191.3)


class Readers(unittest.TestCase):
    def test_snow_reader_takes_the_value_and_flags_for_the_date(self):
        answer = [{"stationTriplet": "828:UT:SNTL", "data": [{"stationElement": {"elementCode": "SNWD"},
                  "values": [{"date": "2027-02-01", "value": 47, "qcFlag": "V", "qaFlag": "R"}]}]}]
        self.assertEqual(bp.read_snow(question(), lambda url: answer), (47.0, "qc V; qa R"))
        self.assertIsNone(bp.read_snow(question(), lambda url: []))
        self.assertIsNone(bp.read_snow(question(), lambda url: [{"stationTriplet": "x", "data": [{"stationElement": {"elementCode": "SNWD"}, "values": [{"date": "2027-02-01"}]}]}]))

    def test_lake_reader_takes_the_daily_mean_and_its_qualifier(self):
        answer = {"value": {"timeSeries": [{"values": [{
            "value": [{"value": "4191.3", "qualifiers": ["P"], "dateTime": "2027-03-01T00:00:00.000"}],
            "qualifier": [{"qualifierCode": "P", "qualifierDescription": "Provisional data subject to revision."}]}]}]}}
        q = question("2027-03-01", "lake")
        self.assertEqual(bp.read_lake(q, lambda url: answer), (4191.3, "P (Provisional data subject to revision.)"))
        self.assertIsNone(bp.read_lake(q, lambda url: {"value": {"timeSeries": []}}))
        gap = {"value": {"timeSeries": [{"values": [{"value": [{"value": "-999999", "qualifiers": [], "dateTime": "2027-03-01T00:00:00.000"}], "qualifier": []}]}]}}
        self.assertIsNone(bp.read_lake(q, lambda url: gap))

    def test_request_urls_name_the_agency_parameters(self):
        self.assertIn("elements=SNWD", bp.snow_url(question())); self.assertIn("duration=DAILY", bp.snow_url(question()))
        self.assertIn("beginDate=2027-02-01", bp.snow_url(question())); self.assertIn("endDate=2027-02-01", bp.snow_url(question()))
        q = question("2027-03-01", "lake"); q["site"] = "10010000"
        url = bp.lake_url(q)
        self.assertIn("parameterCd=62614", url); self.assertIn("statCd=00003", url); self.assertIn("sites=10010000", url)


if __name__ == "__main__":
    unittest.main()

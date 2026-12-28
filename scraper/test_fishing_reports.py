"""Tests for scraper/build_fishing_reports.py, on made-up answers shaped like DWR's.

Every water, number and address here is invented (see the no-real-values rule).
Run: python3 -m unittest scraper.test_fishing_reports
"""
import json
import unittest

from scraper import build_fishing_reports as B

TODAY = "2026-12-28"


def report(**over):
    r = {"status": "P", "fishedDate": "Dec 20, 2026", "createdDate": "Dec 21, 2026", "rateOverall": 4, "boat": "Shore", "hours": 3,
         "numberParty": 2, "children": "Yes", "ip": "", "reportID": 1, "recommend": "Yes",
         "speciesArray": [{"speciesName": "Rainbow Trout", "numberCaught": 2, "avgLength": 12}], "lureArray": [{"lureName": "Worm"}]}
    r.update(over)
    return r


def alert(water, words, rating="0"):
    return {"Water_SGM_ID": water, "RATING": rating, "specialMessage": words}


def answers(n=300, **first):
    """DWR's three lists for n invented waters; `first` changes the forecast row of water 1."""
    setup = {"nameListId": list(range(1, n + 1)), "nameList": [f"Water {i:03d}" for i in range(1, n + 1)]}
    region = [{"waterSgmId": i, "displayName": f"Water {i:03d}", "reportData": f"<b>Winter:</b> Words {i}.", "updateDate": "DEC 02, 2026", "publicCount": 0}
              for i in range(1, n + 1)]
    region[0].update(first)
    places = [{"id": f"p{i}", "n": f"Water {i:03d}", "src": "planner"} for i in range(1, n + 1)] + [{"id": "a9", "n": "A property", "src": "property"}]
    return places, setup, region


class Words(unittest.TestCase):
    def test_bold_links_and_breaks_are_kept_and_no_markup(self):
        runs, pics = B.runs_of('<b>Winter:</b> Fish &amp; ice.\n\n<br>\n<p>See <a href="fStart" onclick="x()">the map</a>.</p><img src="a.jpg">')
        self.assertEqual(runs, [["Winter:", "b"], [" Fish & ice. "], [], [], ["See "], ["the map", "", "https://dwrapps.utah.gov/fishing/fStart"], ["."]])
        self.assertEqual(pics, 1)

    def test_a_link_that_is_not_a_web_link_is_only_its_words(self):
        self.assertEqual(B.runs_of('<a href="javascript:alert(1)">x</a>')[0], [["x"]])

    def test_unknown_markup_is_refused(self):
        for bad in ("<script>1</script>", "a <table><tr><td>b</td></tr></table>", "<iframe></iframe>"):
            with self.assertRaises(B.ReportsError):
                B.runs_of(bad)

    def test_a_list_keeps_its_items(self):
        self.assertEqual(B.runs_of("<ul><li>one</li><li>two</li></ul>")[0], [["\u2022 one"], [], ["\u2022 two"]])

    def test_private_details(self):
        for ok in ("Call the DWR hotline at 800-662-3337.", "Fish 40-60 feet deep, 2-3 inch jigs, 100-200 yards out, in 2026.", "Write to someone@utah.gov.",
                   "Try 1000-1500 feet off the dam from 2025-2026.", "DWR stocked 12000 fish on State Road 25.", "Mile 12 of Highway 25", "Drive 25 miles on the dirt road.", "It is 2 miles by road."):
            self.assertIsNone(B.private(ok), ok)
        for n in ("555-555-0100", "(555) 555-0100", "(555)555-0100", "555\u2013555\u20130100", "5555550100", "555.555.0100", "+1 555 555 0100", "555-0100", "cell-555-555-0100", "555-555-0100-ask", "555 0100"):
            self.assertEqual(B.private(f"Ask at the State Park or DWR office, {n}."), "a phone number that is not a DWR office's", n)
        for e in ("someone@example.com", "someone @ example.com"):
            self.assertEqual(B.private(f"Write to {e}."), "an email address", e)
        for a in ("120 North Main Street", "1234 Main Street", "1234 Old Mill Rd", "120 N 300 W", "77 Lakeside Drive", "1234 main street", "123 1st Ave", "9 Mill Pkwy"):
            self.assertEqual(B.private(f"Park at {a}."), "a street address", a)
        for o in ("Ask the landowner first.", "The owner lets anglers in.", "See Mr. Example at the gate.", "Ask the rancher."):
            self.assertEqual(B.private(o), "something about a landowner", o)


class Reports(unittest.TestCase):
    def test_keeps_only_the_fishing(self):
        self.assertEqual(B.report_of(report(), TODAY), {"d": "2026-12-20", "o": 4, "m": "Shore", "h": 3, "c": [["Rainbow Trout", 2, 12]], "l": ["Worm"]})
        self.assertNotIn("Yes", json.dumps(B.report_of(report(), TODAY)))

    def test_a_field_the_reader_does_not_know_is_not_read(self):
        self.assertNotIn("secret", json.dumps(B.report_of(report(comment="secret spot", name="secret"), TODAY)))

    def test_a_value_the_form_does_not_offer_drops_the_report(self):
        for bad in (report(status="N"), report(fishedDate="Jan 5, 2027"), report(fishedDate="soon"), report(rateOverall=9),
                    report(speciesArray=[{"speciesName": "Rainbow Trout", "numberCaught": 99}]),
                    report(speciesArray=[{"speciesName": "<b>x</b>", "numberCaught": 1}]), report(lureArray=[{"lureName": "call 555-555-0100"}]), report(lureArray=[{"lureName": "Certified Bait"}])):
            self.assertIsNone(B.report_of(bad, TODAY))

    def test_an_empty_catch_and_no_lure_are_left_out(self):
        self.assertEqual(B.report_of(report(speciesArray=[], lureArray=[], boat=None, hours=0), TODAY), {"d": "2026-12-20", "o": 4})


class Links(unittest.TestCase):
    def test_a_name_dwr_cannot_take_is_cut_to_one_it_can(self):
        got = B.link_names([(1, "Sam's Hole (North)"), (2, "Pond (Pat's Pond)"), (3, "Long River, Upper <i>(limited)</i>"), (4, "Lake (Blue Ribbon) ")])
        self.assertEqual(got, {"1": "Sam", "2": "Pond", "3": "Long River, Upper", "4": "Lake (Blue Ribbon)"})

    def test_a_cut_name_that_opens_another_water_is_not_used(self):
        self.assertEqual(B.link_names([(1, "Samson Lake"), (2, "Sam's Hole")]), {"1": "Samson Lake"})


class Build(unittest.TestCase):
    def test_a_whole_file(self):
        places, setup, region = answers()
        out, notes = B.build(places, setup, region, [alert(2, "x"), alert(3, " ")],
                             {"1": [report(fishedDate="Dec 1, 2026"), report()]}, None, TODAY)
        self.assertEqual((out["read"], len(out["waters"]), notes), (TODAY, 300, []))
        self.assertEqual(out["waters"]["1"]["f"], {"d": "2026-12-02", "t": [["Winter:", "b"], [" Words 1."]]})
        self.assertEqual([r["d"] for r in out["waters"]["1"]["a"]], ["2026-12-20", "2026-12-01"])
        self.assertEqual([k for k, w in out["waters"].items() if w.get("al")], ["2"])

    def test_a_forecast_with_a_private_number_is_not_kept_and_the_water_says_there_is_one(self):
        places, setup, region = answers(reportData="Call the owner at 555-555-0100.")
        out, notes = B.build(places, setup, region, [], {}, None, TODAY)
        self.assertEqual(out["waters"]["1"]["f"], {"d": "2026-12-02", "no": 1})
        self.assertNotIn("555", json.dumps(out) + " ".join(notes))

    def test_a_forecast_that_would_stop_the_page_build_is_not_kept(self):
        for bad in ("Use {bait} here.", "Fish &lt;br&gt; here.", "Fish &lt;b&gt;here."):
            places, setup, region = answers(reportData=bad)
            self.assertEqual(B.build(places, setup, region, [], {}, None, TODAY)[0]["waters"]["1"]["f"], {"d": "2026-12-02", "no": 1})

    def test_a_water_that_leaves_dwrs_list_only_loses_its_link(self):
        places, setup, region = answers()
        setup = {"nameListId": setup["nameListId"][1:], "nameList": setup["nameList"][1:]}
        out, notes = B.build(places, setup, region, [], {}, None, TODAY)
        self.assertEqual((sorted(out["waters"]["1"]), len(out["waters"]), len(notes)), (["f"], 300, 1))

    def test_a_dropped_report_is_never_no_reports(self):
        places, setup, region = answers()
        W = B.build(places, setup, region, [], {"1": [report(rateOverall=9)], "2": None, "3": [], "4": [report()]}, None, TODAY)[0]["waters"]
        self.assertEqual([(W[k].get("u"), len(W[k].get("a", []))) for k in "1234"], [(1, 0), (1, 0), (None, 0), (None, 1)])

    def test_a_lost_field_or_every_report_gone_is_refused(self):
        places, setup, region = answers()
        prev = {"waters": {str(i): {"a": [{"d": "2026-12-01", "o": 3}]} for i in range(1, 12)}}
        cut = lambda rows, k: [{a: b for a, b in x.items() if a != k} for x in rows]
        for args in ((cut(region, "publicCount"), [], {}), (region, cut([alert(1, "x")], "Water_SGM_ID"), {}), (region, [], {"1": cut([report()], "fishedDate")})):
            with self.assertRaisesRegex(B.ReportsError, "lost a field"):
                B.build(places, setup, *args, None, TODAY)
        with self.assertRaisesRegex(B.ReportsError, "every angler report has gone"):
            B.build(places, setup, region, [], {}, prev, TODAY)
        with self.assertRaisesRegex(B.ReportsError, "every alert has gone"):
            B.build(places, setup, region, [], {}, {"waters": {str(i): {"al": 1} for i in range(1, 7)}}, TODAY)

    def test_a_private_detail_inside_a_link_counts(self):
        for href in ("https://example.org/?to=someone%40example.com", "https://example.org/call/555-555-0100"):
            places, setup, region = answers(reportData=f'See <a href="{href}">this</a>.')
            self.assertEqual(B.build(places, setup, region, [], {}, None, TODAY)[0]["waters"]["1"]["f"], {"d": "2026-12-02", "no": 1}, href)

    def test_ratings_gone_is_refused(self):
        places, setup, region = answers()
        with self.assertRaisesRegex(B.ReportsError, "RATING"):
            B.build(places, setup, region, [{"Water_SGM_ID": 1, "specialMessage": "x"}], {}, None, TODAY)

    def test_a_blank_forecast_is_no_forecast(self):
        places, setup, region = answers(reportData=" <br> \n")
        self.assertNotIn("f", B.build(places, setup, region, [], {}, None, TODAY)[0]["waters"]["1"])

    def test_reports_that_could_not_be_read_are_yesterdays(self):
        places, setup, region = answers()
        prev = {"waters": {"1": {"a": [{"d": "2026-12-01", "o": 3}]}}}
        self.assertEqual(B.build(places, setup, region, [], {"1": None}, prev, TODAY)[0]["waters"]["1"]["a"], [{"d": "2026-12-01", "o": 3}])
        self.assertNotIn("a", B.build(places, setup, region, [], {}, prev, TODAY)[0]["waters"]["1"])

    def test_a_list_that_shrank_is_refused(self):
        places, setup, region = answers()
        for s, r in ((setup, region[:100]), ({"nameListId": [1], "nameList": ["x"]}, region), (setup, {"error": 1}), (setup, [dict(x, reportData="") for x in region])):
            with self.assertRaises(B.ReportsError):
                B.build(places, s, r, [], {}, None, TODAY)


if __name__ == "__main__":
    unittest.main()

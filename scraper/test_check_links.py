"""Tests for the directory link check: pure classification, a local test server, and the real file's shape.

Nothing here reaches the internet: the server listens on 127.0.0.1 only, and the two
"no such domain" cases answer their own lookup (a mocked getaddrinfo), so no resolver is asked.
"""

import http.server
import json
from pathlib import Path
import socket
import ssl
import sys
import threading
import unittest
from unittest import mock
import urllib.error
import urllib.parse

sys.dont_write_bytecode = True
from scraper import check_links as cl


ROOT = Path(__file__).resolve().parents[1]


class Handler(http.server.BaseHTTPRequestHandler):
    """Each path answers one way. /nohead refuses HEAD but answers GET."""

    ROUTES = {
        "/ok": (200, None),
        "/ok/": (200, None),
        "/gone": (404, None),
        "/removed": (410, None),
        "/forbidden": (403, None),
        "/busy": (503, None),
        "/moved-page": (301, "/ok"),
        "/slash": (301, "/slash/"),
        "/slash/": (200, None),
        "/to-https-same": (308, None),  # Location filled in per server, see below
        "/loop": (302, "/loop"),
        "/chain1": (302, "/chain2"),
        "/chain2": (307, "/gone"),
    }

    def _answer(self, head):
        path = self.path
        if path == "/nohead":
            code, loc = (405, None) if head else (200, None)
        elif path == "/other-site":
            code, loc = 301, "http://localhost:%d/ok" % self.server.server_port
        else:
            code, loc = self.ROUTES.get(path, (404, None))
        # Recorded before the reply, so the client can never read the answer first.
        self.server.seen.append((self.command, path, self.headers.get("User-Agent")))
        self.send_response(code)
        if loc:
            self.send_header("Location", loc)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_HEAD(self):
        self._answer(True)

    def do_GET(self):
        self._answer(False)

    def log_message(self, *args):
        pass


class LocalServer(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        cls.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        cls.server.seen = []
        cls.base = "http://127.0.0.1:%d" % cls.server.server_port
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def ask(self, path):
        return cl.check(self.base + path)

    def test_ok(self):
        self.assertEqual(self.ask("/ok")[0], "ok")

    def test_trailing_slash_redirect_is_same_page(self):
        self.assertEqual(self.ask("/slash")[0], "ok")

    def test_404_and_410_are_dead(self):
        self.assertEqual(self.ask("/gone"), ("dead", "HTTP 404"))
        self.assertEqual(self.ask("/removed"), ("dead", "HTTP 410"))

    def test_redirect_to_other_page_is_moved(self):
        result, reason = self.ask("/moved-page")
        self.assertEqual(result, "moved")
        self.assertIn("another page", reason)

    def test_redirect_to_other_host_is_moved_to_another_site(self):
        result, reason = self.ask("/other-site")
        self.assertEqual(result, "moved")
        self.assertIn("another site", reason)

    def test_redirect_chain_ending_in_404_is_dead(self):
        self.assertEqual(self.ask("/chain1"), ("dead", "HTTP 404"))

    def test_redirect_loop_is_unsure_not_dead(self):
        result, reason = self.ask("/loop")
        self.assertEqual(result, "unsure")
        self.assertIn("redirects", reason)

    def test_forbidden_and_busy_are_unsure(self):
        self.assertEqual(self.ask("/forbidden")[0], "unsure")
        self.assertEqual(self.ask("/busy")[0], "unsure")

    def test_head_refused_then_get_answers(self):
        self.assertEqual(self.ask("/nohead")[0], "ok")

    def test_head_first_and_get_only_on_refusal(self):
        self.server.seen.clear()
        self.ask("/ok")
        self.assertEqual([m for m, p, ua in self.server.seen], ["HEAD"])
        self.server.seen.clear()
        self.ask("/nohead")
        self.assertEqual([m for m, p, ua in self.server.seen], ["HEAD", "GET"])

    def test_redirects_keep_head(self):
        self.server.seen.clear()
        self.ask("/moved-page")
        self.assertEqual([m for m, p, ua in self.server.seen], ["HEAD", "HEAD"])

    def test_sends_its_own_user_agent_with_no_personal_detail(self):
        self.server.seen.clear()
        self.ask("/ok")
        ua = self.server.seen[0][2]
        self.assertEqual(ua, cl.USER_AGENT)
        self.assertNotIn("@", ua)

    def test_refused_connection_is_unsure(self):
        s = socket.socket()
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
        s.close()
        self.assertEqual(cl.check("http://127.0.0.1:%d/" % port)[0], "unsure")

    def test_garbled_reply_is_unsure_not_a_crash(self):
        srv = socket.socket()
        srv.bind(("127.0.0.1", 0))
        srv.listen(4)
        port = srv.getsockname()[1]

        def serve():
            for _ in range(2):  # HEAD, then the GET retry
                try:
                    conn, _ = srv.accept()
                except OSError:
                    return
                conn.recv(4096)
                conn.sendall(b"NOT-HTTP garbage\r\n\r\n")
                conn.close()

        t = threading.Thread(target=serve, daemon=True)
        t.start()
        try:
            self.assertEqual(cl.check("http://127.0.0.1:%d/" % port)[0], "unsure")
        finally:
            srv.close()

    def test_run_waits_between_every_request(self):
        directory = {"categories": [], "items": [
            {"id": "a", "name": "A", "url": self.base + "/ok", "source": self.base + "/ok"},
            {"id": "b", "name": "B", "url": self.base + "/nohead", "source": self.base + "/gone"},
        ]}
        waits = []
        results = cl.run(directory, delay=7, sleep=waits.append)
        self.assertEqual([r["result"] for r in results], ["ok", "ok", "dead"])
        # three addresses: two waits between them, plus one before /nohead's GET
        # and one before /gone's GET (404 is asked again with GET)
        self.assertEqual(waits, [7, 7, 7, 7])


def _no_such_name(*args, **kwargs):
    raise socket.gaierror(socket.EAI_NONAME, "Name or service not known")


# A real lookup of a reserved name can come back as a temporary failure on some
# resolvers (GitHub's Ubuntu runners use systemd-resolved), so these tests answer
# the lookup themselves: "no such name", the same on every machine, no network.
NO_SUCH_NAME = mock.patch("socket.getaddrinfo", side_effect=_no_such_name)


class NoNetworkCases(unittest.TestCase):

    def test_no_such_domain_is_dead(self):
        with NO_SUCH_NAME:
            self.assertEqual(cl.check("http://ranger-hawk-link-test.invalid/"), ("dead", "no such domain"))

    def test_classify_errors(self):
        self.assertEqual(cl.classify("u", None, error=urllib.error.URLError(socket.gaierror(socket.EAI_NONAME, "x")))[0], "dead")
        self.assertEqual(cl.classify("u", None, error=urllib.error.URLError(socket.gaierror(socket.EAI_AGAIN, "x"))),
                         ("unsure", "DNS lookup failed"))
        self.assertEqual(cl.classify("u", None, error=urllib.error.URLError(socket.timeout("t"))), ("unsure", "timed out"))
        self.assertEqual(cl.classify("u", None, error=urllib.error.URLError(ssl.SSLError(1, "bad")))[0], "unsure")
        self.assertEqual(cl.classify("u", None, error=urllib.error.URLError(ConnectionRefusedError()))[0], "unsure")

    def test_same_page_rules(self):
        same = [
            ("http://example.com/a", "https://example.com/a"),
            ("https://example.com/a", "https://www.example.com/a/"),
            ("https://example.com/", "https://example.com/index.html"),
            ("https://example.com", "https://example.com/"),
        ]
        for a, b in same:
            self.assertEqual(cl.classify(a, 200, b)[0], "ok", (a, b))
        self.assertEqual(cl.classify("https://example.com/a", 200, "https://example.com/b")[0], "moved")
        self.assertEqual(cl.classify("https://example.com/a", 200, "https://example.org/a")[0], "moved")
        self.assertEqual(cl.classify("https://example.com/a?x=1", 200, "https://example.com/a")[0], "moved")

    def test_collect_dedupes_and_keeps_every_use(self):
        directory = {
            "categories": [{"id": "c", "title": "C", "notes": [{"url": "https://agency.example/rules"}]}],
            "items": [
                {"id": "a", "name": "A", "url": "https://a.example/", "source": "https://a.example/"},
                {"id": "b", "name": "B", "url": "https://b.example/", "source": "https://agency.example/rules"},
            ],
        }
        found = cl.collect(directory)
        self.assertEqual(list(found), ["https://agency.example/rules", "https://a.example/", "https://b.example/"])
        self.assertEqual(found["https://a.example/"], [("a", "A", "url")])
        self.assertEqual(found["https://agency.example/rules"], [("category:c", "C", "note"), ("b", "B", "source")])

    def test_report_lists_only_what_needs_a_look(self):
        results = [
            {"url": "https://a.example/", "result": "ok", "reason": "HTTP 200", "uses": [("a", "A", "url")]},
            {"url": "https://b.example/", "result": "dead", "reason": "HTTP 404", "uses": [("b", "B|x", "url")]},
        ]
        text = cl.report(results, day="2026-12-21")
        self.assertIn("2 addresses checked: 1 ok, 0 moved, 1 dead, 0 unsure.", text)
        self.assertIn("## Dead (1)", text)
        self.assertNotIn("a.example", text)
        self.assertIn("B\\|x", text)
        self.assertNotIn("## Moved", text)

    def test_main_never_fails_on_dead_links(self):
        # A directory whose only link is a reserved, unresolvable name: the run is still exit 0.
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp) / "d.json"
            d.write_text(json.dumps({"categories": [], "items": [
                {"id": "x", "name": "X", "url": "http://ranger-hawk-link-test.invalid/"}]}))
            out, counts = Path(tmp) / "r.md", Path(tmp) / "c.json"
            with NO_SUCH_NAME:
                self.assertEqual(cl.main(["--directory", str(d), "--out", str(out), "--counts", str(counts), "--delay", "0"]), 0)
            self.assertEqual(json.loads(counts.read_text())["dead"], 1)
            self.assertIn("## Dead (1)", out.read_text())
            self.assertEqual(cl.main(["--directory", str(Path(tmp) / "missing.json")]), 2)


class RealDirectory(unittest.TestCase):
    """The live file's shape, counts only: every address is a plain web address."""

    def test_every_address_is_http_or_https(self):
        directory = json.loads((ROOT / "docs" / "data" / "ut" / "directory.json").read_text(encoding="utf-8"))
        found = cl.collect(directory)
        self.assertGreater(len(found), 100)
        for url in found:
            p = urllib.parse.urlsplit(url)
            self.assertIn(p.scheme, ("http", "https"), url)
            self.assertTrue(p.hostname, url)
        listed = {who for uses in found.values() for who, name, field in uses}
        for item in directory["items"]:
            self.assertIn(item["id"], listed)


if __name__ == "__main__":
    unittest.main()

"""Check every link in the Outdoor directory and report the dead or moved ones.

Reads docs/data/ut/directory.json and asks each distinct address once: a listing's url,
its source, and the agency pages its category notes link to. It reads the status only
(a HEAD request, then one GET without reading the body if HEAD is refused), follows
redirects itself up to ten hops, and waits between requests (two seconds by default) so
no business's site is hammered. It changes nothing: the report is for a person, who
fixes directory.json by hand through the usual checker path.

Each address ends in one of four results:
  ok      answers 2xx at the same page (a switch to https, a www. prefix or a trailing
          slash is the same page)
  moved   answers 2xx, but only after redirecting to another site or another page
  dead    404 or 410, or the domain no longer exists
  unsure  anything else (403, 429, 5xx, a timeout, a refused connection, a certificate
          problem). Many sites refuse requests that do not come from a browser, so an
          unsure link is looked at, never removed on this report alone.

Usage:
  python3 scraper/check_links.py [--out report.md] [--counts counts.json] [--delay 2]

Exit code is 0 whatever the links say: a dead link is news, not a failed run. It is
non-zero only when the directory file cannot be read.

Python standard library only.
"""

import argparse
import datetime
import http.client
import json
from pathlib import Path
import socket
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
DIRECTORY = ROOT / "docs" / "data" / "ut" / "directory.json"

USER_AGENT = "RangerHawk-LinkCheck/1.0 (+https://rangerhawk.com/directory/)"
TIMEOUT = 20
MAX_HOPS = 10
REDIRECTS = (301, 302, 303, 307, 308)
# Statuses after which the same address is asked again with GET: some servers refuse
# HEAD (405, 501) or answer it differently from a browser's GET.
RETRY_WITH_GET = (400, 403, 404, 405, 406, 410, 429, 500, 501, 502, 503)


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """Hand every 3xx back to the caller, so the method and the hops are ours to keep."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


_OPENER = urllib.request.build_opener(_NoRedirect)
_NO_SUCH_NAME = {e for e in (getattr(socket, "EAI_NONAME", None), getattr(socket, "EAI_NODATA", None)) if e is not None}


def collect(directory):
    """Every distinct address in the directory, each with the places it is used.

    Returns {url: [(listing id, listing name, field), ...]} in file order.
    """
    found = {}

    def add(url, who, name, field):
        url = (url or "").strip()
        if url:
            found.setdefault(url, []).append((who, name, field))

    for cat in directory.get("categories", []):
        for note in cat.get("notes", []) or []:
            add(note.get("url"), "category:" + cat.get("id", ""), cat.get("title", ""), "note")
    for item in directory.get("items", []):
        add(item.get("url"), item.get("id", ""), item.get("name", ""), "url")
        if (item.get("source") or "").strip() != (item.get("url") or "").strip():
            add(item.get("source"), item.get("id", ""), item.get("name", ""), "source")
    return found


def _page_key(url):
    """The parts of an address that make it the same page to a visitor."""
    p = urllib.parse.urlsplit(url)
    host = (p.hostname or "").lower()
    if host.startswith("www."):
        host = host[4:]
    path = p.path or "/"
    for index in ("/index.html", "/index.htm", "/index.php"):
        if path.endswith(index):
            path = path[: -len(index) + 1]
    path = path.rstrip("/") or "/"
    return host, path, p.query


def classify(original, status, final_url=None, error=None):
    """One of ok, moved, dead, unsure, with a short reason for the report."""
    if error is not None:
        reason = getattr(error, "reason", error)
        if isinstance(reason, socket.gaierror):
            # Only "no such name" means the domain is gone; a temporary lookup
            # failure (EAI_AGAIN and the like) says nothing about the listing.
            if reason.errno in _NO_SUCH_NAME:
                return "dead", "no such domain"
            return "unsure", "DNS lookup failed"
        if isinstance(reason, (socket.timeout, TimeoutError)) or isinstance(error, (socket.timeout, TimeoutError)):
            return "unsure", "timed out"
        if isinstance(reason, ssl.SSLError) or isinstance(error, ssl.SSLError):
            return "unsure", "certificate or TLS problem"
        if isinstance(reason, ConnectionRefusedError):
            return "unsure", "connection refused"
        if error == "too many redirects":
            return "unsure", "more than %d redirects" % MAX_HOPS
        return "unsure", str(reason)[:80]
    if status in (404, 410):
        return "dead", "HTTP %d" % status
    if status is None or not 200 <= status < 300:
        return "unsure", "HTTP %s" % status
    final_url = final_url or original
    a, b = _page_key(original), _page_key(final_url)
    if a == b:
        return "ok", "HTTP %d" % status
    if a[0] != b[0]:
        return "moved", "now on another site: " + final_url
    return "moved", "now another page: " + final_url


def _ask(url, method):
    """Follow redirects by hand; return (status, final url) or raise the last error."""
    for _ in range(MAX_HOPS + 1):
        req = urllib.request.Request(url, method=method, headers={
            "User-Agent": USER_AGENT, "Accept": "text/html,*/*;q=0.8"})
        try:
            with _OPENER.open(req, timeout=TIMEOUT) as resp:
                return resp.status, resp.geturl()
        except urllib.error.HTTPError as e:
            if e.code in REDIRECTS and e.headers.get("Location"):
                url = urllib.parse.urljoin(url, e.headers["Location"])
                e.close()
                continue
            e.close()
            return e.code, url
    raise urllib.error.URLError("too many redirects")


def check(url, wait=lambda: None):
    """Ask one address: HEAD first, then GET once if HEAD was refused or failed oddly."""
    try:
        status, final = _ask(url, "HEAD")
    except (urllib.error.URLError, OSError, ValueError, http.client.HTTPException) as e:
        if isinstance(getattr(e, "reason", None), socket.gaierror):
            return classify(url, None, error=e)
        status, final = None, None
    if status is not None and status not in RETRY_WITH_GET:
        return classify(url, status, final)
    wait()
    try:
        status, final = _ask(url, "GET")
    except urllib.error.URLError as e:
        reason = getattr(e, "reason", e)
        return classify(url, None, error=e if reason != "too many redirects" else "too many redirects")
    except (OSError, ValueError, http.client.HTTPException) as e:
        # A malformed reply (a garbage status line, too many headers) is unsure, never a crash.
        return classify(url, None, error=e)
    return classify(url, status, final)


def run(directory, delay=2.0, checker=check, sleep=time.sleep):
    """Check every address once, in file order, waiting `delay` seconds between requests."""
    urls = collect(directory)
    results = []
    first = True
    for url, uses in urls.items():
        if not first:
            sleep(delay)
        first = False
        result, reason = checker(url, wait=lambda: sleep(delay))
        results.append({"url": url, "result": result, "reason": reason, "uses": uses})
    return results


def counts(results):
    out = {"ok": 0, "moved": 0, "dead": 0, "unsure": 0, "addresses": len(results)}
    for r in results:
        out[r["result"]] += 1
    return out


def _cell(text):
    return str(text).replace("|", "\\|").replace("\n", " ")


def report(results, day=None):
    """A short markdown report: the counts, then a table for each result that needs a look."""
    day = day or datetime.date.today().isoformat()
    c = counts(results)
    lines = [
        "# Directory link check, %s" % day,
        "",
        "%d addresses checked: %d ok, %d moved, %d dead, %d unsure." % (
            c["addresses"], c["ok"], c["moved"], c["dead"], c["unsure"]),
        "",
        "Nothing was changed. Fix docs/data/ut/directory.json by hand, through a branch and a checker read. "
        "An unsure link is often a site that refuses automated requests: open it in a browser before acting.",
    ]
    titles = (("dead", "Dead"), ("moved", "Moved"), ("unsure", "Unsure"))
    for key, title in titles:
        rows = [r for r in results if r["result"] == key]
        if not rows:
            continue
        lines += ["", "## %s (%d)" % (title, len(rows)), "", "| Listing | Field | Address | Result |", "|---|---|---|---|"]
        for r in rows:
            for who, name, field in r["uses"]:
                lines.append("| %s (%s) | %s | %s | %s |" % (
                    _cell(name), _cell(who), field, _cell(r["url"]), _cell(r["reason"])))
    return "\n".join(lines) + "\n"


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--directory", default=str(DIRECTORY))
    ap.add_argument("--out", help="write the markdown report here (default: print it)")
    ap.add_argument("--counts", help="write the counts as JSON here")
    ap.add_argument("--delay", type=float, default=2.0, help="seconds between requests")
    args = ap.parse_args(argv)
    try:
        directory = json.loads(Path(args.directory).read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        print("cannot read the directory file: %s" % e, file=sys.stderr)
        return 2
    results = run(directory, delay=args.delay)
    text = report(results)
    if args.out:
        Path(args.out).write_text(text, encoding="utf-8")
    else:
        sys.stdout.write(text)
    if args.counts:
        Path(args.counts).write_text(json.dumps(counts(results)) + "\n", encoding="utf-8")
    print(json.dumps(counts(results)), file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())

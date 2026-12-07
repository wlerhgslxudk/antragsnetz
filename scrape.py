"""Read one Antragsgrün event: motions and amendments with initiators and supporters.

Everything stays in memory; nothing is written to disk. Candidacies (Bewerbungen) are skipped.
Identity of a person = name + KV, only within this one event.
"""
import csv
import gzip
import http.client
import re
import ssl
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urljoin, urlsplit

import certifi
from bs4 import BeautifulSoup, SoupStrainer

USER_AGENT = "antragsnetz/0.1 (+https://github.com/wlerhgslxudk/antragsnetz)"
WORKERS = 2
DELAY_SECONDS = 0.5  # pause per worker before each request, keeps the load on Antragsgrün low
TIMEOUT_SECONDS = 30
MAX_REDIRECTS = 5
RETRY_PAUSE_SECONDS = 10  # one more try per page after a pause, e.g. when the network is back after standby
PARSER = "html.parser"
DETAIL_PARTS = SoupStrainer(["h1", "h2", "table", "section"])  # halves parsing time of the large pages

ORG_PREFIX = (r"(?:BAG|LAG|BAK|KV|LV|OV|SV|RV|Bundes|GRÜNE|Grüne|Antragskommission|Kreisverband|Ortsverband|"
              r"Stadtverband|Regionalverband|Bezirksverband|Landes\w*)")
RESOLUTION_RE = re.compile(r"\(dort beschlossen am: ([\d.]+)\)")
MORE_RE = re.compile(r"\s*und \d+ weitere Antragsteller\*innen")
QUOTA_RE = re.compile(r"\s*\(Frauenanteil: (\d+)%\)")
PERSON_RE = re.compile(r"^(.+?)\s*\((.*)\)$")  # "Name (KV Ort)"
KV_RE = re.compile(r"(?:KV|LV|OV) .*")
KV_TYPO_RE = re.compile(r"K\S{1,2}V (.+)")  # "KRV Borken", "K1V …" -> "KV …"
KV_SUFFIX_RE = re.compile(r"^(.+?)\s+[KR]V$")  # older events: "Köln KV", "Hannover RV"
APPLICATION_RE = re.compile(r"^[^:]+: Bewerbung[^:]*: ")
APPLICATION_SECTIONS = {"Bewerbungstext", "Selbstvorstellung"}


def resource(name: str) -> Path:
    """Path of a bundled file, also inside the PyInstaller one-file build."""
    return Path(getattr(sys, "_MEIPASS", Path(__file__).parent)) / name


GREMIEN_ALIASES = {r["alias"]: r["canonical"].split("|")
                   for r in csv.DictReader(resource("gremien_aliases.csv").open(encoding="utf-8"))}

FAILED = "failed"  # detail page could not be loaded


class NoInitiators(ValueError):
    """Page has no initiator row (resolutions); message is the page status."""


_local = threading.local()  # one kept-alive connection per worker and host: a new TLS connection costs ~0.8 s


def tls_context() -> ssl.SSLContext:
    """System certificates plus certifi's bundle: the built macOS app has no usable system CA file for
    Python's OpenSSL (CERTIFICATE_VERIFY_FAILED), Windows reads its own store, certifi covers both."""
    ctx = ssl.create_default_context()
    ctx.load_verify_locations(certifi.where())
    return ctx


TLS = tls_context()


def _get(url: str) -> http.client.HTTPResponse:
    parts = urlsplit(url)
    conns = _local.__dict__.setdefault("conns", {})
    key = (parts.scheme, parts.netloc)
    for attempt in (1, 2):  # the server may have closed an idle connection: retry once on a fresh one
        if key not in conns:
            conns[key] = (http.client.HTTPSConnection(parts.netloc, timeout=TIMEOUT_SECONDS, context=TLS)
                          if parts.scheme == "https" else http.client.HTTPConnection(parts.netloc, timeout=TIMEOUT_SECONDS))
        try:
            conns[key].request("GET", (parts.path or "/") + ("?" + parts.query if parts.query else ""),
                               headers={"User-Agent": USER_AGENT, "Accept-Encoding": "gzip"})
            resp = conns[key].getresponse()
            resp.body = resp.read()
            return resp
        except (OSError, http.client.HTTPException) as exc:
            conns.pop(key).close()
            if attempt == 2:
                raise OSError(f"{url}: {exc}") from exc


def fetch(url: str) -> str:
    """Standard library only: no third-party binaries in the bundle (Windows Smart App Control blocks unsigned ones)."""
    time.sleep(DELAY_SECONDS)
    for _ in range(MAX_REDIRECTS):
        resp = _get(url)
        if resp.status in (301, 302, 303, 307, 308) and resp.getheader("Location"):
            url = urljoin(url, resp.getheader("Location"))
            continue
        if resp.status >= 400:
            raise OSError(f"HTTP {resp.status}: {url}")
        body = gzip.decompress(resp.body) if resp.getheader("Content-Encoding") == "gzip" else resp.body
        return body.decode(resp.msg.get_content_charset() or "utf-8", errors="replace")
    raise OSError(f"zu viele Weiterleitungen: {url}")


def text(el) -> str:
    return " ".join(el.get_text(" ").split()) if el else ""


def initiator_line(el) -> str:
    """Initiator line of the start page without the status note '(Zurückgezogen)', which wraps the women's share."""
    if el is None:
        return ""
    for status in el.select("span.status"):
        for note in status.find_all(string=True, recursive=False):
            note.extract()
    return text(el)


def normalize_url(url: str) -> str:
    """Event start page from a pasted link; without a scheme https is assumed, other schemes are refused."""
    url = url.strip()
    parts = urlsplit(url if "://" in url else f"https://{url}")
    if parts.scheme not in ("http", "https") or not parts.netloc:
        raise ValueError("Bitte den Link zur Veranstaltung einfügen, z. B. antraege.gruene.de/52bdk")
    return f"{parts.scheme}://{parts.netloc}{parts.path.rstrip('/')}"


def parse_index(html: str, page_url: str) -> tuple[str, list[dict]]:
    """Event title and the motions/amendments listed on the start page (links to other hosts are ignored)."""
    soup = BeautifulSoup(html, PARSER)
    host = urlsplit(page_url).netloc
    links = soup.select("li.motion p.title a[class^=motionLink], li.motion p.title a[class^=amendmentLink], "
                        "ul.amendments a.amendmentTitle")
    entries = {}
    for a in links:
        url = urljoin(page_url, a["href"])
        if urlsplit(url).netloc != host:
            continue
        is_amendment = not a["class"][0].startswith("motionLink")
        row = a.find_parent("li", class_="motion")
        owner = row.select_one("p.title a[class^=motionLink]") if row and is_amendment else None
        title_el = a.select_one(".motionTitle")
        holder = a.find_parent("li", class_="amendment") if "amendmentTitle" in a.get("class", []) else row
        entries.setdefault(url, {
            "id": url,
            "type": "aenderungsantrag" if is_amendment else "antrag",
            "parent": urljoin(page_url, owner["href"]) if owner else "",
            "prefix": text(a.select_one(".motionPrefix")) if title_el else text(a),
            "title": text(title_el), "url": url,
            "info": initiator_line(holder.find(class_="info", recursive=False) if holder else None),
        })
    return text(soup.h1), list(entries.values())


def split_initiators(raw: str, actor_type: str) -> list[str]:
    """Persons split after a closing KV bracket; bodies at '|' or before an org prefix."""
    sep = r"(?<=\))\s*,\s*" if actor_type == "person" else r"\s*\|\s*|\s*,\s*(?=" + ORG_PREFIX + r"\b)"
    return [p.strip() for p in re.split(sep, raw) if p.strip()]


def clean_kv(kv: str) -> str:
    if m := KV_SUFFIX_RE.match(kv):
        return "KV " + m.group(1)
    if m := KV_RE.search(kv):
        return m.group(0)
    if m := KV_TYPO_RE.search(kv):
        return "KV " + m.group(1)
    return kv


def person(raw: str) -> dict:
    m = PERSON_RE.match(raw)
    name, kv = (m.group(1).strip(), clean_kv(m.group(2).strip())) if m else (raw, "")
    return {"name": name, "kv": kv, "type": "person"}


def gremien(raw: str) -> list[dict]:
    return [{"name": c, "kv": "", "type": "gremium"} for c in GREMIEN_ALIASES.get(raw, [raw])]


def initiators(raw: str) -> tuple[int | None, list[dict]]:
    """Self-stated women's share and initiators (role 1) from an initiator text, on the detail or the start page."""
    resolution = RESOLUTION_RE.search(raw)  # only bodies (Gremien) carry a resolution date
    quota = QUOTA_RE.search(raw)
    cleaned = QUOTA_RE.sub("", MORE_RE.sub("", RESOLUTION_RE.sub("", raw))).strip()
    names = split_initiators(cleaned, "gremium" if resolution else "person")
    actors = [a for n in names for a in gremien(n)] if resolution else [person(n) for n in names]
    return (int(quota.group(1)) if quota else None), [{**a, "role": 1} for a in actors]


def parse_detail(html: str) -> tuple[dict, list[dict]]:
    """Meta data and participants (role 1 = Antragsteller*in, 0 = Unterstützer*in), one per actor."""
    soup = BeautifulSoup(html, PARSER, parse_only=DETAIL_PARTS)
    rows = {text(tr.th).rstrip(":"): tr.td for tr in soup.select("table.motionDataTable tr") if tr.th and tr.td}
    init_td = next((td for th, td in rows.items() if th.startswith("Antragsteller")), None)
    if init_td is None:
        raise NoInitiators(text(rows.get("Status")))

    for br in init_td.find_all("br"):  # some sites list initiators line by line instead of comma-separated
        br.replace_with(", ")
    women, people = initiators(text(init_td))
    meta = {
        "application": bool(APPLICATION_RE.match(text(soup.h1)))
        or any(text(h) in APPLICATION_SECTIONS for h in soup.select("h2[id$=_title]")),
        "status": text(rows.get("Status")),
        "women": women,  # self-stated, published per entry only
    }
    section = soup.select_one("section#supporters")
    if section:
        items = section.select("ul.fullList li") or section.select("ul:not(.shortList) li")
        people += [{**person(text(li)), "role": 0} for li in items]
    seen = set()
    return meta, [p for p in people if not ((p["name"], p["kv"]) in seen or seen.add((p["name"], p["kv"])))]


def previous_version(html: str, page_url: str) -> str | None:
    link = BeautifulSoup(html, PARSER).select_one(".fullHistory .otherVersion a[href]")
    if not link:
        return None
    url = urljoin(page_url, link["href"])
    return url if urlsplit(url).netloc == urlsplit(page_url).netloc else None


def load_detail(url: str) -> tuple[dict, list[dict]] | None:
    """Resolutions carry no initiators; take them from the first version. None if no version has any."""
    html = fetch(url)
    try:
        return parse_detail(html)
    except NoInitiators as exc:
        prev = previous_version(html, url)
        if prev is None:
            return None
        try:
            meta, people = parse_detail(fetch(prev))
        except NoInitiators:
            return None
        return {**meta, "status": str(exc) or meta["status"]}, people


def build(title: str, url: str, entries: list[dict], details: list) -> dict:
    """Columnar result: actors and entries by index; parts = [entry, actor, role]."""
    loaded = [(e, d) for e, d in zip(entries, details) if d and d != FAILED]
    applications = {e["id"] for e, d in loaded if d[0]["application"]}
    kept = [(e, d) for e, d in loaded if e["id"] not in applications and e["parent"] not in applications]
    index = {e["id"]: i for i, (e, _) in enumerate(kept)}
    actors, actor_index, parts = [], {}, []
    for i, (_, (_, people)) in enumerate(kept):
        for p in people:
            key = (p["name"], p["kv"], p["type"])
            if key not in actor_index:
                actor_index[key] = len(actors)
                actors.append({"name": p["name"], "kv": p["kv"], "type": p["type"]})
            parts.append([i, actor_index[key], p["role"]])
    return {
        "event": title, "url": url,
        "entries": [{"type": e["type"], "parent": index.get(e["parent"]), "prefix": e["prefix"], "title": e["title"],
                     "url": e["url"], "status": d[0]["status"], "women": d[0]["women"]} for e, d in kept],
        "actors": actors, "parts": parts,
        "skipped": {"applications": len(applications), "noInitiators": sum(d is None for d in details),
                    "failed": sum(d == FAILED for d in details)},
    }


def read_event(url: str, on_progress=lambda done, total: None) -> dict:
    url = normalize_url(url)
    try:
        title, entries = parse_index(fetch(url), url)
    except OSError as exc:
        raise ValueError(f"Die Seite konnte nicht geladen werden: {exc}") from exc
    if not entries:
        raise ValueError("Auf dieser Seite wurden keine Anträge gefunden. "
                         "Bitte den Link zur Startseite der Veranstaltung einfügen.")
    done = 0
    lock = threading.Lock()

    def one(entry):
        nonlocal done
        try:
            if RESOLUTION_RE.search(entry["info"]):  # bodies: all on the start page, they never have supporters
                women, people = initiators(entry["info"])
                return {"application": False, "status": "", "women": women}, people
            try:
                return load_detail(entry["url"])
            except OSError:
                time.sleep(RETRY_PAUSE_SECONDS)
                return load_detail(entry["url"])
        except OSError:
            return FAILED
        finally:
            with lock:
                done += 1
                on_progress(done, len(entries))

    on_progress(0, len(entries))
    with ThreadPoolExecutor(WORKERS) as pool:
        details = list(pool.map(one, entries))
    return build(title, url, entries, details)

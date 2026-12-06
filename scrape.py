"""Read one Antragsgrün event: motions and amendments with initiators and supporters.

Everything stays in memory; nothing is written to disk. Candidacies (Bewerbungen) are skipped.
Identity of a person = name + KV, only within this one event.
"""
import csv
import re
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import urllib.request
from urllib.parse import urljoin, urlsplit

from bs4 import BeautifulSoup, SoupStrainer

USER_AGENT = "antragsnetz/0.1 (+https://github.com/wlerhgslxudk/antragsnetz)"
WORKERS = 2
DELAY_SECONDS = 0.5  # pause per worker before each request, keeps the load on Antragsgrün low
TIMEOUT_SECONDS = 30
PARSER = "html.parser"
DETAIL_PARTS = SoupStrainer(["h1", "h2", "table", "section"])  # halves parsing time of the large pages

ORG_PREFIX = r"(?:BAG|LAG|BAK|KV|LV|OV|Bundes|GRÜNE|Grüne|Antragskommission)"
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


def fetch(url: str) -> str:
    """Standard library only: no third-party binaries in the bundle (Windows Smart App Control blocks unsigned ones)."""
    time.sleep(DELAY_SECONDS)
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=TIMEOUT_SECONDS) as resp:  # HTTP errors raise (URLError is an OSError)
        return resp.read().decode(resp.headers.get_content_charset() or "utf-8", errors="replace")


def text(el) -> str:
    return " ".join(el.get_text(" ").split()) if el else ""


def normalize_url(url: str) -> str:
    """Event start page from a pasted link; only http(s) with a host is accepted."""
    parts = urlsplit(url.strip())
    if parts.scheme not in ("http", "https") or not parts.netloc:
        raise ValueError("Bitte einen vollständigen Link einfügen, z. B. https://antraege.gruene.de/52bdk")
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
        entries.setdefault(url, {
            "id": url,
            "type": "aenderungsantrag" if is_amendment else "antrag",
            "parent": urljoin(page_url, owner["href"]) if owner else "",
            "prefix": text(a.select_one(".motionPrefix")) if title_el else text(a),
            "title": text(title_el), "url": url,
        })
    return text(soup.h1), list(entries.values())


def split_initiators(raw: str, actor_type: str) -> list[str]:
    """Persons split after a closing KV bracket; bodies at '|' or before an org prefix."""
    sep = r"(?<=\)),\s*" if actor_type == "person" else r"\s*\|\s*|,\s*(?=" + ORG_PREFIX + r"\b)"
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


def parse_detail(html: str) -> tuple[dict, list[dict]]:
    """Meta data and participants (role 1 = Antragsteller*in, 0 = Unterstützer*in), one per actor."""
    soup = BeautifulSoup(html, PARSER, parse_only=DETAIL_PARTS)
    rows = {text(tr.th).rstrip(":"): tr.td for tr in soup.select("table.motionDataTable tr") if tr.th and tr.td}
    init_td = next((td for th, td in rows.items() if th.startswith("Antragsteller")), None)
    if init_td is None:
        raise NoInitiators(text(rows.get("Status")))

    raw = text(init_td)
    resolution = RESOLUTION_RE.search(raw)
    quota = QUOTA_RE.search(raw)
    cleaned = QUOTA_RE.sub("", MORE_RE.sub("", RESOLUTION_RE.sub("", raw))).strip()
    meta = {
        "application": bool(APPLICATION_RE.match(text(soup.h1)))
        or any(text(h) in APPLICATION_SECTIONS for h in soup.select("h2[id$=_title]")),
        "status": text(rows.get("Status")),
        "women": int(quota.group(1)) if quota else None,  # self-stated, published per entry only
    }
    names = split_initiators(cleaned, "gremium" if resolution else "person")
    initiators = [a for n in names for a in gremien(n)] if resolution else [person(n) for n in names]
    people = [{**a, "role": 1} for a in initiators]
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

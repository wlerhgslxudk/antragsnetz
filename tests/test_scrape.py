"""Parser tests on small made-up pages (fictional names, no real data)."""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent.parent))
import scrape  # noqa: E402

INDEX = """
<h1>Testkonferenz</h1>
<ul><li class="motion">
  <p class="title"><a class="motionLink7" href="/tk/klima-1">
    <span class="motionPrefix">A-01</span><span class="motionTitle">Klima schützen</span></a></p>
  <ul class="amendments"><li class="amendment">
    <a class="amendmentTitle amendment9" href="/tk/klima-1/9">A-01-012</a></li></ul>
</li>
<li class="motion"><p class="title"><a class="motionLink8" href="https://anderer-host.de/x">
  <span class="motionPrefix">X</span><span class="motionTitle">fremd</span></a></p></li></ul>
"""


def detail(initiators: str, supporters: list[str] = (), h1: str = "A-01: Klima schützen") -> str:
    items = "".join(f"<li>{s}</li>" for s in supporters)
    return f"""<h1>{h1}</h1><table class="motionDataTable">
      <tr><th>Antragsteller*innen:</th><td>{initiators}</td></tr><tr><th>Status:</th><td>Eingereicht</td></tr></table>
      <section id="supporters"><ul class="fullList">{items}</ul></section>"""


def test_index_reads_title_entries_and_skips_other_hosts():
    title, entries = scrape.parse_index(INDEX, "https://example.org/tk")
    assert title == "Testkonferenz"
    assert [(e["prefix"], e["type"]) for e in entries] == [("A-01", "antrag"), ("A-01-012", "aenderungsantrag")]
    assert entries[1]["parent"] == entries[0]["url"] == "https://example.org/tk/klima-1"


def test_persons_supporters_and_womens_share():
    meta, people = scrape.parse_detail(detail(
        "Erika Muster (KV Testhausen), Max Probe (Musterstadt KV) (Frauenanteil: 50%)",
        ["Lea Beispiel (KV Testhausen)", "Erika Muster (KV Testhausen)"]))
    assert meta["women"] == 50 and not meta["application"]
    assert [(p["name"], p["kv"], p["role"]) for p in people] == [
        ("Erika Muster", "KV Testhausen", 1), ("Max Probe", "KV Musterstadt", 1), ("Lea Beispiel", "KV Testhausen", 0)]


def test_bodies_are_split_and_aliased():
    _, people = scrape.parse_detail(detail(
        "BAG Frieden & Internationales und BAG Religionen (dort beschlossen am: 01.10.2026)"))
    assert [(p["name"], p["type"]) for p in people] == [
        ("BAG Frieden & Internationales", "gremium"), ("BAG Religionen", "gremium")]


def test_candidacies_are_dropped_with_their_amendments():
    entries = [{"id": "m", "parent": "", "type": "antrag", "prefix": "W-1", "title": "t", "url": "m"},
               {"id": "a", "parent": "m", "type": "aenderungsantrag", "prefix": "W-1-1", "title": "", "url": "a"}]
    application = scrape.parse_detail(detail("Erika Muster (KV Testhausen)", h1="W-1: Bewerbung als Testerin: Erika"))
    plain = scrape.parse_detail(detail("Max Probe (KV Musterstadt)"))
    result = scrape.build("T", "u", entries, [application, plain])
    assert result["entries"] == [] and result["skipped"]["applications"] == 1


def test_link_must_be_http():
    with pytest.raises(ValueError):
        scrape.normalize_url("ftp://antraege.gruene.de/52bdk")
    with pytest.raises(ValueError):
        scrape.normalize_url("   ")
    assert scrape.normalize_url(" https://antraege.gruene.de/52bdk/ ") == "https://antraege.gruene.de/52bdk"
    assert scrape.normalize_url("http://bdk40.antragsgruen.de/40") == "http://bdk40.antragsgruen.de/40"


def test_link_without_scheme_gets_https():
    assert scrape.normalize_url("antraege.gruene.de/52bdk") == "https://antraege.gruene.de/52bdk"
    assert scrape.normalize_url(" gruene-nrw.antragsgruen.de/ ") == "https://gruene-nrw.antragsgruen.de"


def test_start_page_line_drops_status_note_but_keeps_womens_share():
    html = ('<li class="motion"><p class="title"><a class="motionLink1" href="/tk/a-1"><span class="motionPrefix">A-1</span>'
            '<span class="motionTitle">T</span></a></p><p class="info">BAG Test (dort beschlossen am: 01.10.2026) '
            '<span class="status">(Zurückgezogen)<span class="womenQuota">(Frauenanteil: 40%)</span></span></p></li>')
    _, entries = scrape.parse_index(html, "https://example.org/tk")
    assert entries[0]["info"] == "BAG Test (dort beschlossen am: 01.10.2026) (Frauenanteil: 40%)"
    women, people = scrape.initiators(entries[0]["info"])
    assert women == 40 and [(p["name"], p["type"], p["role"]) for p in people] == [("BAG Test", "gremium", 1)]


def test_initiators_listed_line_by_line_and_body_lists():
    html = ('<table class="motionDataTable"><tr><th>Antragsteller*innen:</th><td>Erika Muster <small>(KV Bonn)</small><br/>'
            'Max Probe <small>(KV Köln)</small><br/>Erika Muster <small>(KV Bonn)</small></td></tr></table>')
    _, people = scrape.parse_detail(html)
    assert [(p["name"], p["kv"]) for p in people] == [("Erika Muster", "KV Bonn"), ("Max Probe", "KV Köln")]
    assert scrape.split_initiators("Ortsverband Köln-Kalk , Kreisverband Köln", "gremium") == ["Ortsverband Köln-Kalk", "Kreisverband Köln"]

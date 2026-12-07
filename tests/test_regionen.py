"""Region assignment against the bundled reference data (KV names only, no persons)."""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent.parent))
import regionen  # noqa: E402

R = regionen.Regions()
NAME = {k["ags"]: k["name"] for k in R.kreise}


@pytest.mark.parametrize("kv, kreis, how", [
    ("KV Ortenau", "Ortenaukreis", "sicher"),
    ("KV München", "München, Landeshauptstadt", "stadt"),          # bare name = city
    ("KV Landkreis Leipzig", "Leipzig", "sicher"),                 # rural district
    ("KV Nürnberg-Land", "Nürnberger Land", "sicher"),
    ("KV Oldenburg-Stadt", "Oldenburg (Oldb), Stadt", "sicher"),
    ("KV Hamburg-Mitte", "Hamburg, Freie und Hansestadt", "sicher"),
    ("KV Hamburg-Harburg", "Hamburg, Freie und Hansestadt", "sicher"),
    ("KV Harburg", "Harburg", "sicher"),                           # Landkreis in Lower Saxony
    ("KV Berlin-Pankow", "Berlin, Stadt", "sicher"),
    ("KV Schwäbisch Gmünd", "Ostalbkreis", "gemeinde"),
    ("KV Northeim/Einbeck", "Northeim", "teile"),
    ("KV Frankfurt", "Frankfurt am Main, Stadt", "korrektur"),
])
def test_assigned(kv, kreis, how):
    ags, land, got = R.match(kv)
    assert (NAME.get(ags), got) == (kreis, how) and land == ags[:2]


@pytest.mark.parametrize("kv, land, how", [
    ("KV Rastatt/Baden-Baden", "08", "unsicher"),   # two districts: only the state
    ("KV Wangen", "08", "mehrdeutig"),              # Wangen (Göppingen) or Wangen im Allgäu
    ("LV Bayern", "09", "nur Land"),
    ("KV Nirgendwo-Phantasie", "", "unklar"),
])
def test_only_state_or_nothing(kv, land, how):
    assert R.match(kv) == ("", land, how)


def test_assign_sets_district_only_when_sure():
    data = {"actors": [{"name": "A", "kv": "KV Ortenau", "type": "person"}, {"name": "B", "kv": "KV Wangen", "type": "person"},
                       {"name": "BAG X", "kv": "", "type": "gremium"}]}
    regionen.assign(data)
    a, b, g = data["actors"]
    assert data["kreise"][a["kreis"]]["name"] == "Ortenaukreis"
    assert (b["kreis"], b["land"]) == (None, "08") and (g["kreis"], g["land"]) == (None, "")


def test_branches_are_located_by_name_and_other_bodies_not():
    data = {"actors": [{"name": "KV Warendorf KMV", "kv": "", "type": "gremium"}, {"name": "LAG Umwelt", "kv": "", "type": "gremium"},
                       {"name": "A", "kv": "KV Ortenau", "type": "person"}]}
    regionen.assign(data)
    branch, lag, _ = data["actors"]
    assert data["kreise"][branch["kreis"]]["name"] == "Warendorf" and lag["kreis"] is None and lag["regQ"] == ""


def test_state_level_event_reads_ambiguous_places_inside_the_state():
    persons = [{"name": f"P{i}", "kv": kv, "type": "person"} for i, kv in enumerate(["KV Köln", "KV Münster", "KV Essen", "KV Bonn", "KV Ortenau"])]
    data = {"actors": persons + [{"name": "OV Bergheim", "kv": "", "type": "gremium"}]}
    regionen.assign(data)
    assert data["focusLand"] == "05" and data["kreise"][data["actors"][-1]["kreis"]]["name"] == "Rhein-Erft-Kreis"
    assert R.match("OV Bergheim") == ("", "", "mehrdeutig")  # without the event's state: Bergheim exists in NRW and Bavaria

"""Assign persons to districts (Kreise) and states via their KV, without guessing.

Order: manual list (regionen_korrekturen.csv) → district name → district name as unique prefix or part →
municipality name (BKG VG250) → KVs made of several names, if all point to one district → state only →
not assigned. Only clear results get a district. Unclear ones (several candidates, typo match, KV spanning
several districts) keep only the state when that is the same for all candidates.
Convention: a bare name shared by a city and a rural district means the city ("KV München"); Green KVs of
the rural districts are called "München-Land", "Landkreis München" etc.
"""
import csv
import difflib
import re
from collections import Counter, defaultdict
from functools import cache

from scrape import resource

GEO = resource("web") / "geo"
CORRECTIONS = resource("regionen_korrekturen.csv")
FUZZY_CUTOFF = 0.86
FOCUS_SHARE = 0.8  # share of located persons from one state that makes an event state-level
MIN_PREFIX = 4
CITY_STATES = {
    "11000": ["berlin", "pankow", "prenzlauer berg", "friedrichshain", "kreuzberg", "tempelhof", "schoeneberg",
              "neukoelln", "charlottenburg", "wilmersdorf", "steglitz", "zehlendorf", "reinickendorf", "spandau",
              "lichtenberg", "marzahn", "hellersdorf", "treptow", "koepenick"],
    "02000": ["hamburg", "altona", "eimsbuettel", "einsbuettel", "wandsbek", "bergedorf", "harburg"],
    "04012": ["bremerhaven"],
    "04011": ["bremen"],
}
PREFIX_RE = re.compile(r"^(kv|kreisverband|ov|ortsverband|sv|stadtverband|regionsverband|vv|lv|landesverband|"
                       r"landesvorstand|bezirksverband|bv|gv)\b[\s:-]*")
DROP_RE = re.compile(r"\b(buendnis 90 die gruenen|buendnis 90|die gruenen|gruene|kreisverband|landkreis|kreis)\b")
STATE_RE = re.compile(r"^\s*(lv|landesverband|landesvorstand|landesarbeitsgemeinschaft|lag)\b")
TRANSLIT = str.maketrans({"ä": "ae", "ö": "oe", "ü": "ue", "ß": "ss", "é": "e"})
STOP = {"an", "der", "am", "im", "in", "i", "a", "d", "ob", "dem", "den"}
SUFFIXES = ("stadt", "land", "kreisfrei")
PARTS_RE = re.compile(r"/| und |\+")
SURE = ("korrektur", "sicher", "stadt", "gemeinde", "teile", "stadtteil")
# Bodies with a place: district and local branches (KV, OV, …) may file motions, too.
BRANCH_RE = re.compile(r"^(KV|OV|SV|RV|Kreisverband|Ortsverband|Stadtverband|Regionalverband|Regionsverband)\b", re.I)
BRANCH_SUFFIX_RE = re.compile(r"\s+(KMV|MV|OMV|SMV|Kreismitgliederversammlung|Mitgliederversammlung|Ortsmitgliederversammlung|"
                              r"Kreisvorstand|Ortsvorstand|Vorstand)$", re.I)


def norm(s: str) -> str:
    s = s.lower().translate(TRANSLIT).split(",")[0]
    s = re.sub(r"[/\-–_.()]+", " ", s)
    return " ".join(PREFIX_RE.sub("", s.strip()).split())


def key(s: str) -> str:
    """Comparable form: no filler words, no 'Kreis' ending ('Ortenaukreis' = 'Ortenau')."""
    s = re.sub(r"\blandkreis\b", "land", norm(s)).replace("sankt ", "st ")
    words = [re.sub(r"kreis$", "", w) for w in DROP_RE.sub(" ", s).split() if w not in STOP]
    return " ".join(w for w in words if w)


def read_csv(path) -> list[dict]:
    with path.open(encoding="utf-8") as f:
        return list(csv.DictReader(f))


def prefer(codes: set, within: str) -> set:
    """Of several candidates, those in the event's state, if any (an LDK in NRW: 'OV Bergheim' is Bergheim/Erft)."""
    inside = {c for c in codes if within and c.startswith(within)}
    return inside if inside and len(codes) > 1 else codes


def one(codes: set) -> tuple[str, str]:
    """(district, state) when unique, ('', state) when all in one state, else ('', '')."""
    if len(codes) == 1:
        c = next(iter(codes))
        return c, c[:2]
    lands = {c[:2] for c in codes}
    return "", next(iter(lands)) if len(lands) == 1 else ""


class Regions:
    def __init__(self):
        self.kreise = read_csv(GEO / "kreise.csv")
        self.alias, bare = {}, defaultdict(set)
        self.is_city = {k["ags"]: int(k["typ"]) < 20 or ", Stadt" in k["name"] for k in self.kreise}
        for k in self.kreise:
            base = key(re.sub(r"^(Landkreis|Kreis|Region|Regionalverband|Städteregion|Stadtverband)\s+", "",
                              k["name"].split(",")[0]))
            bare[base].add(k["ags"])
            for suffix in (("stadt", "kreisfrei") if self.is_city[k["ags"]] else ("land",)):
                self.alias[f"{base} {suffix}"] = k["ags"]
        self.city_of = {b: next(c for c in codes if self.is_city[c]) for b, codes in bare.items()
                        if len(codes) > 1 and any(self.is_city[c] for c in codes)}
        self.alias |= {b: next(iter(codes)) for b, codes in bare.items() if len(codes) == 1}
        self.states = {key(k["land_name"]): k["land"] for k in self.kreise} | {
            "nrw": "05", "bw": "08", "mv": "13", "rlp": "07", "sachsen anhalt": "15"}
        self.gemeinden = defaultdict(set)
        for g in read_csv(GEO / "gemeinden.csv"):
            self.gemeinden[key(g["name"])].add(g["kreis"])
        self.fixes = {r["text"]: r for r in read_csv(CORRECTIONS)}

    def district(self, n: str, within: str = "") -> tuple[str, str]:
        """(ags, how) for a district name: exact, with -Land/-Stadt, bare city name, or unique prefix/part.
        within: state code of the event; candidates in that state win when there are several."""
        if n in self.alias:
            return self.alias[n], "sicher"
        words = n.split()
        stripped = " ".join(w for w in words if w not in SUFFIXES)
        if len(stripped) >= MIN_PREFIX and set(words) & set(SUFFIXES):  # "Nürnberg-Land", "Oldenburg-Stadt"
            want_city = "land" not in words
            cands = {a for name, a in self.alias.items() if name.startswith(stripped) and self.is_city[a] == want_city}
            if len(cands) == 1:
                return next(iter(cands)), "sicher"
        if stripped in self.city_of:
            return self.city_of[stripped], "stadt"
        if stripped in self.alias:
            return self.alias[stripped], "sicher"
        if len(stripped) < MIN_PREFIX:
            return "", ""
        cands = ({a for name, a in self.alias.items() if name.startswith(stripped)}
                 or {a for name, a in self.alias.items() if f" {stripped} " in f" {name} "})
        cands = prefer(cands, within)
        return (next(iter(cands)), "sicher") if len(cands) == 1 else ("", "")

    def place(self, n: str, within: str = "") -> tuple[str, str, str]:
        """District or, failing that, municipality. how '' when nothing; ags '' with state when not unique."""
        ags, how = self.district(n, within)
        if ags:
            return ags, ags[:2], how
        if n in self.gemeinden:  # "Wangen" is also the start of "Wangen im Allgäu": both count
            ags, land = one(prefer({c for name, codes in self.gemeinden.items() if name == n or name.startswith(n + " ")
                                    for c in codes}, within))
            return ags, land, "gemeinde" if ags else "mehrdeutig"
        return "", "", ""

    def match(self, kv: str, within: str = "") -> tuple[str, str, str]:
        """(district ags, state code, how) – how: korrektur | sicher | stadt | gemeinde | teile | mehrdeutig |
        unsicher | nur Land | unklar. within: state code of a state-level event (e.g. an LDK), or ''."""
        if kv in self.fixes:
            fix = self.fixes[kv]
            return fix["ags"], fix["land"] or fix["ags"][:2], "korrektur"
        raw = kv.lower().translate(TRANSLIT)
        n = key(kv)
        if not n:
            return "", "", "unklar"
        words = set(n.split())
        for ags, keys in CITY_STATES.items():
            harburg_county = "harburg" in words and "hamburg" not in words  # Landkreis Harburg is in Lower Saxony
            if any(re.search(rf"\b{k}\b", n) for k in keys) and not harburg_county and words != {"mitte"}:
                return ags, ags[:2], "sicher"
        if STATE_RE.match(raw) or n in self.states:
            land = self.states.get(n) or next((c for name, c in self.states.items() if re.search(rf"\b{name}\b", n)), "")
            return ("", land, "nur Land") if land else ("", "", "unklar")
        ags, land, how = self.place(n, within)
        if how:
            return ags, land, how
        if PARTS_RE.search(kv):  # "Northeim/Einbeck", "Wartburgkreis/Stadt Eisenach": unresolved parts ("Saar") are ignored
            found = [f for f in (self.place(key(p), within) for p in PARTS_RE.split(kv)) if f[2]]
        else:  # hyphen: landscape names are common ("Odenwald-Kraichgau"), so every part must be a place
            found = [self.place(key(p), within) for p in kv.split("-")] if "-" in kv else []
            found = found if all(f[2] for f in found) else []
        if found and all(f[0] for f in found) and len({f[0] for f in found}) == 1:
            return found[0][0], found[0][1], "teile"
        if "-" in kv and not PARTS_RE.search(kv):  # "OV Köln-Kalk": part of a county-free city
            ags, _ = self.district(key(kv.split("-")[0]))
            if ags and self.is_city[ags]:
                return ags, ags[:2], "stadtteil"
        if found:
            lands = {f[1] for f in found}
            return ("", lands.pop(), "unsicher") if len(lands) == 1 and "" not in lands else ("", "", "unklar")
        close = difflib.get_close_matches(n, list(self.alias), n=1, cutoff=FUZZY_CUTOFF)
        if close:
            return "", self.alias[close[0]][:2], "unsicher"
        land = next((c for name, c in self.states.items() if re.search(rf"\b{name}\b", n)), "")
        return ("", land, "nur Land") if land else ("", "", "unklar")


@cache
def regions_data() -> Regions:
    """Loaded once; app.py calls it at start so a broken bundle fails at once, not after a long run."""
    return Regions()


def place_text(actor: dict) -> str:
    """What locates an actor: a person's KV, or the name of a district/local branch ('KV Warendorf KMV' → 'KV Warendorf')."""
    if actor["type"] == "person":
        return actor["kv"]
    if not BRANCH_RE.match(actor["name"]):
        return ""
    name = actor["name"]
    while BRANCH_SUFFIX_RE.search(name):
        name = BRANCH_SUFFIX_RE.sub("", name)
    return name


def focus_state(regions: "Regions", actors: list[dict]) -> str:
    """State code when nearly all located persons come from one state (an LDK, a Landesverband), else ''."""
    lands = Counter(regions.match(a["kv"])[1] for a in actors if a["type"] == "person" and a["kv"])
    lands.pop("", None)
    total = sum(lands.values())
    land, n = lands.most_common(1)[0] if lands else ("", 0)
    return land if total and n / total >= FOCUS_SHARE else ""


def assign(data: dict) -> dict:
    """Adds kreis (index into data['kreise'] or None), land and regQ to every person and every district/local branch;
    data['focusLand'] is the state of a state-level event (then ambiguous place names are read inside it) or ''."""
    regions = regions_data()
    index = {k["ags"]: i for i, k in enumerate(regions.kreise)}
    within = focus_state(regions, data["actors"])
    cache = {}
    for a in data["actors"]:
        text = place_text(a)
        if not text:
            a.update(kreis=None, land="", regQ="ohne KV" if a["type"] == "person" else "")
            continue
        if text not in cache:
            cache[text] = regions.match(text, within)
        ags, land, how = cache[text]
        a.update(kreis=index.get(ags) if how in SURE else None, land=land, regQ=how)
    data["focusLand"] = within
    data["kreise"] = [{"ags": k["ags"], "name": k["name"], "land": k["land"], "landName": k["land_name"], "ost": k["ost"],
                       "typ": int(k["typ"]), "typName": k["typ_name"], "bev": int(k["bev"]),
                       "lon": float(k["lon"]), "lat": float(k["lat"])} for k in regions.kreise]
    return data

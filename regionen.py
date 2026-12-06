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
from collections import defaultdict
from functools import cache

from scrape import resource

GEO = resource("web") / "geo"
CORRECTIONS = resource("regionen_korrekturen.csv")
FUZZY_CUTOFF = 0.86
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
SURE = ("korrektur", "sicher", "stadt", "gemeinde", "teile")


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

    def district(self, n: str) -> tuple[str, str]:
        """(ags, how) for a district name: exact, with -Land/-Stadt, bare city name, or unique prefix/part."""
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
        cands = {a for name, a in self.alias.items() if name.startswith(stripped)} or                 {a for name, a in self.alias.items() if f" {stripped} " in f" {name} "}
        return (next(iter(cands)), "sicher") if len(cands) == 1 else ("", "")

    def place(self, n: str) -> tuple[str, str, str]:
        """District or, failing that, municipality. how '' when nothing; ags '' with state when not unique."""
        ags, how = self.district(n)
        if ags:
            return ags, ags[:2], how
        if n in self.gemeinden:  # "Wangen" is also the start of "Wangen im Allgäu": both count
            ags, land = one({c for name, codes in self.gemeinden.items() if name == n or name.startswith(n + " ") for c in codes})
            return ags, land, "gemeinde" if ags else "mehrdeutig"
        return "", "", ""

    def match(self, kv: str) -> tuple[str, str, str]:
        """(district ags, state code, how) – how: korrektur | sicher | stadt | gemeinde | teile | mehrdeutig |
        unsicher | nur Land | unklar"""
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
        ags, land, how = self.place(n)
        if how:
            return ags, land, how
        if PARTS_RE.search(kv):  # "Northeim/Einbeck", "Wartburgkreis/Stadt Eisenach": unresolved parts ("Saar") are ignored
            found = [f for f in (self.place(key(p)) for p in PARTS_RE.split(kv)) if f[2]]
        else:  # hyphen: landscape names are common ("Odenwald-Kraichgau"), so every part must be a place
            found = [self.place(key(p)) for p in kv.split("-")] if "-" in kv else []
            found = found if all(f[2] for f in found) else []
        if found and all(f[0] for f in found) and len({f[0] for f in found}) == 1:
            return found[0][0], found[0][1], "teile"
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


def assign(data: dict) -> dict:
    """Adds kreis (index into data['kreise'] or None), land and regQ to every person; bodies get none."""
    regions = regions_data()
    index = {k["ags"]: i for i, k in enumerate(regions.kreise)}
    cache = {}
    for a in data["actors"]:
        if a["type"] != "person" or not a["kv"]:
            a.update(kreis=None, land="", regQ="ohne KV" if a["type"] == "person" else "")
            continue
        if a["kv"] not in cache:
            cache[a["kv"]] = regions.match(a["kv"])
        ags, land, how = cache[a["kv"]]
        a.update(kreis=index.get(ags) if how in SURE else None, land=land, regQ=how)
    data["kreise"] = [{"ags": k["ags"], "name": k["name"], "land": k["land"], "landName": k["land_name"], "ost": k["ost"],
                       "typ": int(k["typ"]), "typName": k["typ_name"], "bev": int(k["bev"]),
                       "lon": float(k["lon"]), "lat": float(k["lat"])} for k in regions.kreise]
    return data

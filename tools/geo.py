"""Download and prepare the regional reference data in web/geo/ (developers only, run once per update).

Usage: pip install openpyxl && python tools/geo.py

Sources (open data, Datenlizenz Deutschland – Namensnennung 2.0):
  district and state boundaries, municipality names  © GeoBasis-DE / BKG, VG2500 and VG250 (WFS sgx.geodatenzentrum.de)
  population, district type  BBSR, Raumgliederungen Referenzen 2025 (sheet "Kreisreferenz")
Writes kreise.csv (ags, name, land, land_name, ost, typ, typ_name, bev, lon, lat), gemeinden.csv (name, kreis),
kreise.json / laender.json (simplified GeoJSON, properties ags resp. land).
"""
import csv
import io
import json
import urllib.request
from pathlib import Path

import openpyxl

OUT = Path(__file__).parent.parent / "web" / "geo"
WFS = ("https://sgx.geodatenzentrum.de/wfs_{}?service=WFS&version=2.0.0&request=GetFeature&typeNames={}"
       "&outputFormat=application/json&srsName=EPSG:4326")
GEMEINDEN = WFS.format("vg250", "vg250:vg250_gem") + "&propertyName=vg250:ags,vg250:gen,vg250:gf"
BBSR = ("https://www.bbsr.bund.de/BBSR/DE/forschung/raumbeobachtung/Raumabgrenzungen/downloads/"
        "raumgliederungen-referenzen-2025.xlsx?__blob=publicationFile&v=3")
EAST = {"12", "13", "14", "15", "16"}  # Berlin (11) is kept apart
LAND_AREA = 4  # VG250 'gf': land area only, no duplicate water areas
DIGITS = 3  # ~100 m, enough for a national map
TIMEOUT = 180
UA = {"User-Agent": "antragsnetz geo reference download"}


def fetch(url: str) -> bytes:
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=TIMEOUT) as r:
        return r.read()


def simplify_ring(ring: list) -> list:
    out = []
    for x, y in ring:
        p = [round(x, DIGITS), round(y, DIGITS)]
        if not out or p != out[-1]:
            out.append(p)
    return out if len(out) >= 4 else []


def simplify(geom: dict) -> dict:
    polys = geom["coordinates"] if geom["type"] == "MultiPolygon" else [geom["coordinates"]]
    kept = [[r for r in (simplify_ring(ring) for ring in poly) if r] for poly in polys]
    return {"type": "MultiPolygon", "coordinates": [p for p in kept if p]}


def centroid(geom: dict) -> tuple[float, float]:
    """Area-weighted centroid of the largest polygon's outer ring."""
    def area_c(ring):
        a = cx = cy = 0.0
        for (x0, y0), (x1, y1) in zip(ring, ring[1:]):
            f = x0 * y1 - x1 * y0
            a += f
            cx += (x0 + x1) * f
            cy += (y0 + y1) * f
        return a / 2, cx, cy
    a, cx, cy = max((area_c(p[0]) for p in geom["coordinates"]), key=lambda t: abs(t[0]))
    return round(cx / (6 * a), 4), round(cy / (6 * a), 4)


def write_csv(path: Path, rows: list[dict]) -> None:
    with path.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    krs = json.loads(fetch(WFS.format("vg2500", "vg2500:vg2500_krs")))["features"]
    lan = json.loads(fetch(WFS.format("vg2500", "vg2500:vg2500_lan")))["features"]
    shapes = {f["properties"]["ags"]: simplify(f["geometry"]) for f in krs}
    ws = openpyxl.load_workbook(io.BytesIO(fetch(BBSR)), read_only=True)["Kreisreferenz"]
    rows = ws.iter_rows(values_only=True)
    col = {name: i for i, name in enumerate(next(rows))}
    next(rows)  # long labels
    kreise = []
    for r in rows:
        if not r[col["KRS2025"]]:
            continue
        ags = str(r[col["KRS2025"]])[:5]
        lon, lat = centroid(shapes[ags]) if ags in shapes else ("", "")
        land = ags[:2]
        kreise.append({"ags": ags, "name": r[col["KRS_NAME"]], "land": land, "land_name": r[col["BLD_NAME"]],
                       "ost": "Berlin" if land == "11" else "Ost" if land in EAST else "West",
                       "typ": r[col["KTD2025"]], "typ_name": r[col["KTD_NAME"]], "bev": r[col["bev25"]],
                       "lon": lon, "lat": lat})
    write_csv(OUT / "kreise.csv", kreise)
    gem = json.loads(fetch(GEMEINDEN))["features"]
    pairs = sorted({(g["properties"]["gen"], g["properties"]["ags"][:5]) for g in gem if g["properties"]["gf"] == LAND_AREA})
    write_csv(OUT / "gemeinden.csv", [{"name": n, "kreis": k} for n, k in pairs])
    (OUT / "kreise.json").write_text(json.dumps({"type": "FeatureCollection", "features": [
        {"type": "Feature", "properties": {"ags": a}, "geometry": g} for a, g in shapes.items()]},
        separators=(",", ":")), encoding="utf-8")
    (OUT / "laender.json").write_text(json.dumps({"type": "FeatureCollection", "features": [
        {"type": "Feature", "properties": {"land": f["properties"]["ags"]}, "geometry": simplify(f["geometry"])}
        for f in lan if f["properties"].get("gf") == 9]}, separators=(",", ":")), encoding="utf-8")
    missing = {k["ags"] for k in kreise} ^ set(shapes)
    print(f"{len(kreise)} districts, {len(shapes)} shapes, {len(pairs)} municipalities, mismatched codes: {sorted(missing)}")


if __name__ == "__main__":
    main()

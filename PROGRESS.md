# Stand

## 2026-12-06: Stufe 1 – Grundgerüst und Überblick

- Eigenständiges Tool, bewusst getrennt von `antragsnetzwerk` (keine Verknüpfung über Veranstaltungen,
  keine Geschlechtsschätzung, nichts auf der Platte). Lizenz AGPL-3.0, später öffentlich auf GitHub.
- `app.py`: lokaler Server nur auf 127.0.0.1, zufälliger Port, Token für die API, Host-Prüfung, beendet sich
  per Knopf oder nach 180 s ohne Ping der Seite. `scrape.py`: Startseite + je Eintrag die Einzelseite
  (Unterstützende stehen nur dort; REST-API 403, Feeds/Sammel-PDF ohne Unterstützende), 2 parallele Abrufe
  mit je 0,5 s Pause. Nur `requests` + `beautifulsoup4` (html.parser mit SoupStrainer).
- Abgleich offline mit dem 52bdk-Cache von antragsnetzwerk: 924 Einträge, 83 Anträge, 48.742 Beteiligungen,
  Frauenanteil 45,2 % – identisch. 5.137 statt 5.110 Akteure, weil die Handkorrekturen der KVs fehlen (gewollt).
- Release-Builds (Windows .exe, macOS arm64) per GitHub Actions bei Tag `v*` – noch nicht getestet.

- Live-Lauf 52bdk (2026-12-06): 970 Seiten in 7,7 min, 0 Fehler, 948 Einträge (91 Anträge, BDK läuft noch),
  49.484 Beteiligungen, 22 Bewerbungen ausgelassen, Frauenanteil 45,2 %.

## 2026-12-06: Stufe 2 – Netzwerk

- `netz.py` (networkx): Unterstützungsnetz wie in antragsnetzwerk (Kante = Unterstützung in eine der beiden
  Richtungen), Louvain-Gruppen mit Zusammenhalt, PageRank, Vermittlung (300 Startpunkte), Kanten ab Stärke 2.
  Läuft nach dem Einlesen im selben Job (Phase „network“).
- Reiter „Netzwerk“ (`web/netz.js`, d3 v7 lokal unter `web/vendor/`): Canvas mit d3-force, Mindeststärke,
  Höchstzahl Akteure, Größe nach PageRank/Unterstützungen/Partner*innen, Namenssuche mit Markierung,
  Klick zeigt Umfeld, Gruppen-Tabelle (bis 3 hervorheben), zentrale Akteure. 52bdk: Layout ~5 s.
- Gremien haben keine Unterstützenden → kommen im Netz nicht vor (geprüft: 0 von 48); deshalb keine Farbe
  Person/Gremium.

## 2026-12-06: Stufe 3 – Regionen

- `tools/geo.py` erzeugt `web/geo/` (Kreise/Länder BKG VG2500, Einwohner/Kreistyp BBSR 2025, Gemeindenamen
  BKG VG250 statt Destatis-Excel – gleiche Quelle wie die Grenzen, ohne Excel). Kreisdaten identisch mit antragsnetzwerk.
- `regionen.py`: Korrekturliste → Kreisname (auch -Land/-Stadt, Präfix eindeutig) → bloßer Name von Stadt+Landkreis
  = Stadt → Gemeindename (nur wenn alle gleich beginnenden Gemeinden im selben Kreis) → Namensteile („A/B“) alle
  im selben Kreis → sonst nur Land, nie geraten. Bindestrich-Teile nur, wenn jeder Teil ein Ort ist
  (Landschaftsnamen wie Odenwald-Kraichgau führten sonst in falsche Länder).
- `regionen_korrekturen.csv`: 7 Einträge (KV Frankfurt, drei KVs im Rhein-Neckar-Kreis, Erzgebirge, OHV, RV Hannover)
  – vom Nutzer gegenzuprüfen.
- 52bdk (Cache): 99,0 % der Personen mit Kreis, 0,7 % nur Land, 0,3 % nicht zugeordnet.
- Reiter „Regionen“: Karte (je 100.000 Einw. / absolut, Linien zwischen Kreisen), Top-Kreise, Länder, Ost/West,
  Kreistyp, „Bleibt Unterstützung in der Region?“ (beobachtet vs. zufällig), Zuordnungsgüte, offene KV-Angaben.
- Robustheit: Status-Abfrage wiederholt sich nach Fehlern (Chrome meldete `ERR_NETWORK_IO_SUSPENDED`, als der
  Rechner während des Laufs drosselte – vorher blieb die Seite stehen); abgebrochene Verbindungen nicht mehr im Fenster.

**Nächste Schritte**
- PyInstaller-Build lokal testen, dann GitHub-Repo und erstes Release.

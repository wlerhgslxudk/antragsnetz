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

**Nächste Schritte**
- Stufe 2: Netzwerk (Unterstützungsnetz, Louvain-Gruppen).
- Stufe 3: Regionen (Kreis → Gemeindeverzeichnis → Land → nicht zugeordnet).
- Echter Lauf gegen eine Live-Veranstaltung, PyInstaller-Build lokal testen.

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
  – am 2026-12-06 mit dem Nutzer gegen Quellen (Satzung, Wahlkreise, Schreibweisen in den Daten) geprüft und bestätigt.
- 52bdk (Cache): 99,0 % der Personen mit Kreis, 0,7 % nur Land, 0,3 % nicht zugeordnet.
- Reiter „Regionen“: Karte (je 100.000 Einw. / absolut, Linien zwischen Kreisen), Top-Kreise, Länder, Ost/West,
  Kreistyp, „Bleibt Unterstützung in der Region?“ (beobachtet vs. zufällig), Zuordnungsgüte, offene KV-Angaben.
- Robustheit: Status-Abfrage wiederholt sich nach Fehlern (Chrome meldete `ERR_NETWORK_IO_SUSPENDED`, als der
  Rechner während des Laufs drosselte – vorher blieb die Seite stehen); abgebrochene Verbindungen nicht mehr im Fenster.

## 2026-12-06: Windows-Build und Signatur (SignPath)

- Lokaler Build (PyInstaller onefile, 13,8 MB) startet auf dem Entwicklungsrechner nicht: Smart App Control ist an
  und blockiert unsignierte Programme ganz (CodeIntegrity 3033/3077). Entscheidung Nutzer: Signatur über SignPath Foundation.
- Damit nur das eigene Programm signiert werden muss: `requests` durch `urllib` ersetzt; bs4-Zeichensatz-Erkenner per
  `--exclude-module` draußen. Geprüft (onedir): alle 20 mitgelieferten DLL/PYD sind von PSF bzw. Microsoft signiert,
  unsigniert ist nur `antragsnetz.exe`.
- Versionsressource (`tools/version_file.py`, ProductName/ProductVersion – verlangt SignPath), Starttest
  `tools/smoke_test.py` (Seite, API, gebündelte Daten, Beenden; lokal gegen `python app.py` grün),
  `ANTRAGSNETZ_NO_BROWSER` für den Test, Regionsdaten werden beim Start geladen (kaputtes Paket fällt sofort auf).
- Workflow: Build → unsigniert hochladen → SignPath (nur wenn Variablen gesetzt, Wartezeit 1 h wegen manueller
  Freigabe) → Starttest → Release. Noch nie gelaufen.
- README: „Code signing policy“ mit Pflichttext, Datenschutzsatz, Rollen (Konto wlerhgslxudk).

**Nächste Schritte (Nutzer)**
- GitHub-Repo anlegen (öffentlich, 2FA), pushen, Release v0.1.0 unsigniert
  (SignPath verlangt ein bestehendes Release), Antrag unter https://signpath.org/apply, danach Variablen
  SIGNPATH_ORGANIZATION_ID/PROJECT_SLUG/POLICY_SLUG und Secret SIGNPATH_API_TOKEN setzen.

## 2026-12-06: Release v0.1.0 und SignPath-Antrag

- Repo öffentlich: https://github.com/wlerhgslxudk/antragsnetz, Release v0.1.0 (Windows unsigniert, macOS), Actions-Lauf
  grün inkl. Starttest auf beiden Systemen. Release-Beschreibung mit SignPath-Hinweis vom Nutzer ergänzt.
- SignPath-Antrag vom Nutzer gestellt (Kategorie Productivity). Schwachpunkt: Reputation (Projekt neu).
  Nach Zusage: Variablen SIGNPATH_ORGANIZATION_ID/PROJECT_SLUG/POLICY_SLUG + Secret SIGNPATH_API_TOKEN, Artefakt-
  Konfiguration aus `signpath/` in SignPath eintragen, dann signiertes v0.1.1.

## 2026-12-07: Schneller einlesen, Standby

- Offene Verbindung je Abruf-Faden (http.client, gzip) statt neuer TLS-Verbindung je Seite: ~1,0 s → ~0,2 s pro Seite.
- Einträge von Gremien (Startseite zeigt „dort beschlossen“) werden nicht mehr einzeln abgerufen: Gremien haben nie
  Unterstützende, Initiator*innen und Frauenanteil stehen auf der Startseite (Status-Hinweis „(Zurückgezogen)“ wird
  entfernt). 52bdk-Cache: 484 statt 945 Seiten, Ergebnis identisch (924 Einträge, 48.742 Beteiligungen, Frauenanteile).
- Live 52bdk: 800 von 970 Einträgen nach 201 s (vorher 7,7 min für alle); der Rest hing, weil der Rechner in den
  Standby ging (Nutzer). Deshalb: `awake.py` verhindert Standby während eines Laufs (Windows SetThreadExecutionState,
  macOS caffeinate; Deckel zu / manueller Standby bleibt möglich), und jede Seite wird nach 10 s Pause einmal neu versucht.

## 2026-12-07: Allgemeiner für andere Veranstaltungen (Test: LDK NRW), Überblick wie im alten Tool

- Testfall https://gruene-nrw.antragsgruen.de/ (Startseite = Veranstaltung ldk26-02, 1.242 Einträge): läuft live in
  ~5 min durch. Funde und Änderungen:
  - Antragsteller*innen stehen dort zeilenweise (`<br>`) statt mit Komma → wurden zu einer „Person“ verklebt; jetzt getrennt.
  - Gremien-Listen mit „ , “ und weiteren Präfixen (Kreisverband, Ortsverband, Landes…) werden getrennt.
  - Kreis- und Ortsverbände als Antragsteller werden über ihren Namen verortet (Zusätze wie „KMV“ entfernt);
    LAGs, Landesvorstand usw. bleiben ohne Region. Neue Kartenansicht „Anträge von Kreis- und Ortsverbänden“.
  - „OV Köln-Kalk“: Stadtteil einer kreisfreien Stadt → diese Stadt (nur wenn der erste Teil eine kreisfreie Stadt ist).
  - Landesweite Veranstaltung wird erkannt (≥ 80 % der verorteten Personen aus einem Land): Karte nur dieses Land,
    Länder- und Ost/West-Tabelle ausgeblendet, mehrdeutige Orte innerhalb des Landes gelesen (OV Bergheim → Rhein-Erft).
  - NRW-Ergebnis: 99,7 % der Personen mit Kreis; 52bdk-Cache weiterhin identisch.
- Standby: moderner Standby (S0) schläft bei dunklem Bildschirm ein → `awake.py` hält jetzt auch den Bildschirm an.
- Überblick: Person/Gremium finden mit Profil (gemeinsam unter Anträgen, unterstützt, wird unterstützt von, Einträge),
  „Aktivste Beteiligte“ (durchsuchbar, nach Art filterbar), „Häufig gemeinsam als Antragsteller*innen“ (Personenpaare).
  Weggelassen: alles, was mehrere Veranstaltungen oder Erfolgswerte braucht.

## 2026-12-07: macOS als .app statt nackter Programmdatei

- Rückmeldung einer Testerin/eines Testers (MacBook, Apple-Chip): Doppelklick zeigte nur Zeichensalat. Ursache: Release
  war eine Unix-Programmdatei ohne Endung; beim Herunterladen geht das Ausführungsrecht verloren, Finder öffnet sie
  in TextEdit. Jetzt: `Antragsnetz.app` (PyInstaller `--windowed`, ohne Dock-Symbol, ad-hoc neu signiert) als
  `antragsnetz-macos.zip` (ditto, behält Rechte). Starttest läuft gegen die entpackte App. Noch nicht in CI gelaufen.

## 2026-12-07: SignPath abgelehnt

- SignPath Foundation hat den Antrag abgelehnt: zu wenig öffentliche Sichtbarkeit (Sterne, Forks, Erwähnungen,
  institutioneller Rückhalt). Neuer Antrag möglich, sobald das Projekt bekannter ist; alternativ bezahltes SignPath-Abo.
- README korrigiert: keine Aussage mehr, das Programm werde über SignPath signiert. Signierschritt im Workflow bleibt
  vorbereitet, läuft aber nur mit gesetzten Variablen.
- Entscheidung Nutzer (2026-12-07): vorerst unsigniert lassen (Weg D). Später ggf. Microsoft Store/MSIX (vorher prüfen,
  ob Smart App Control Store-Apps durchlässt) oder erneuter SignPath-Antrag, sobald das Projekt sichtbarer ist.

## 2026-12-07: macOS – HTTPS-Fehler

- Nutzer (Mac, v0.1.2): „CERTIFICATE_VERIFY_FAILED: unable to get local issuer certificate“ bei https, http geht.
  Ursache: Das gebaute Mac-Programm bringt Pythons OpenSSL ohne nutzbare CA-Datei mit (Windows liest den Systemspeicher).
  Lösung: `certifi` (reine Daten) zusätzlich zu den Systemzertifikaten laden. Lokal nachgestellt: ohne CA-Speicher derselbe
  Fehler, nur mit certifi gehen antraege.gruene.de, gruene-nrw.antragsgruen.de, bdk40.antragsgruen.de.
- Starttest prüft jetzt eine HTTPS-Anfrage aus dem gebauten Programm (github.com → „keine Anträge“, kein Zertifikatsfehler).

## 2026-12-07: Kozeichnungsnetz, Ballungen durch Abstand

- Nutzer fand in Gephi (51. BDK) das Kozeichnungsnetz am aussagekräftigsten. Netzwerk-Reiter hat jetzt die Auswahl
  Kozeichnung (Vorgabe) / Unterstützung.
- `netz.py`: Kozeichnung = gemeinsam unter einem Eintrag (Antragsteller*in oder Unterstützer*in), Paare ab 3 gemeinsamen
  Einträgen; Enge = Jaccard (gemeinsame ÷ alle Einträge, die eine*r der beiden gezeichnet hat); Louvain nach Enge.
  Gemessen (51. BDK, Modularität): Zahl gemeinsamer Einträge 0,50, Jaccard 0,75. Für das Unterstützungsnetz gibt es
  keine Enge (Anteil bei allen Paaren ~1 %, weil Unterstützende und Antragsteller*innen sehr verschieden aktiv sind).
  Rechenzeit Kozeichnung +10 s (51.) bzw. +18 s (52.), Daten an die Seite 3,5 / 6,5 MB.
- Layout Kozeichnung: LinLog-Anziehung (wie ForceAtlas2/LinLog in Gephi) gewichtet nach Enge, plus Mindestabstand.
  Abgestimmt offline auf der 51. BDK: Gruppen-Silhouette 0,60 statt 0,31, keine übereinanderliegenden Punkte (ohne
  Mindestabstand lagen 83 % aufeinander). Unterstützungsnetz behält das alte Layout (LinLog trennte dort schlechter).
  Layout dauert ~9 s bei 1.500 Akteuren / 77.000 Verbindungen; Linien in 4 Breiten je ein Canvas-Pfad.
- Neu: Regler „Enge ab“, Klick zeigt engste Partner*innen (Enge, gemeinsame Einträge), Tabelle „Engste Paare“.
  Paare mit 100 % und vielen Einträgen können auch dieselbe Person mit zwei KV-Schreibweisen sein.
- Geprüft per Playwright mit den 51bdk-Daten aus antragsnetzwerk (offline, ohne Abruf): keine Fehler in der Konsole,
  Umschalten, Regler, Klick, Tabellen. Sichtprüfung neben dem Gephi-Bild steht beim Nutzer aus.

## 2026-12-07: Abgleich mit Gephi (ForceAtlas2 auf kozeichnung.gexf, 51. BDK)

- Nutzer sieht in Gephi (ForceAtlas2, alle Paare, Gewicht = gemeinsame Einträge) eine stark verdichtete Punktwolke mit
  einem bekannten Netzwerk, im Tool nicht. Offline nachgestellt (networkx `forceatlas2_layout`, Gephi-Vorgaben, 167 s):
  die vier dichtesten Wolken haben 50/40/36/34 Personen. Die dichteste (50; 84 % der Paare mit ≥ 3 gemeinsamen Einträgen,
  Median 28, Enge 0,52) ist im Tool fast vollständig eine Louvain-Gruppe (Gruppe 7) und liegt dort ebenfalls eng beisammen –
  war aber grau, weil nur die Gruppen 1–3 Farbe bekommen. Die Wolke mit 36 Personen zerfällt im Tool (auch mit Gewicht
  nach Anzahl statt Enge), Unterstützungen fehlen nicht (Kozeichnung enthält sie).
- Klick auf eine Person zeigt jetzt „hervorheben“ für ihre Gruppe; sind schon drei Gruppen farbig, gibt die zuerst
  hervorgehobene ihre Farbe ab (vorher passierte nichts).

## 2026-12-07: Tabellen, Größen, Ringe, Land, Antrag im Netz, Gruppenprofil, Gruppen-Matrix

- Alle Tabellen (Überblick, Profil, Netzwerk, Regionen) über `dataTable` in `app.js`: Filterfeld (alle Textspalten),
  Sortieren per Klick auf die Überschrift, Bildlauf bis zum Ende (Zeilen werden beim Scrollen in 200er-Schritten
  nachgeladen, auch 216.783 Paare der 52. BDK bleiben flüssig). Keine Top-N-Kürzungen mehr. Filter und Sortierung
  bleiben beim Neuzeichnen derselben Tabelle erhalten.
- Netzwerk: Größe auch nach „Unterstützungen unter eigenen Anträgen“ und „eigene Anträge/ÄA“ in beiden Netzen
  (Wunsch Nutzer: wer viel Zuspruch sammelt, wird groß). Ring um Antragsteller*innen (dicker = mehr eigene Einträge),
  wahlweise nur Antragsteller*innen zeigen. Farbe nach Gruppe / Rolle / Ost-West. Filter nach Land (KV-Zuordnung).
  Höchstzahl Akteure bis 6.000.
- „Antrag im Netz zeigen“ (Suche oder Knopf in „Alle Einträge“): Unterzeichnende leuchten auf, Tabelle nach Gruppen.
- Gruppenprofil (eigene Einträge, Hauptanträge, Länder, Frauenanteil laut Selbstangabe, Mitglieder), Gruppen-Matrix
  (Anteil der Verbindungen jeder Gruppe zu jeder anderen), „Brücke zwischen Gruppen“ (Beteiligungskoeffizient) als
  Kennzahl in beiden Netzen.
- Geprüft per Playwright mit 52bdk offline: alle Tabellen, Sortieren, Filter, Nachladen, Land, nur Antragsteller*innen,
  Antrag im Netz, Gruppenprofil, Umschalten; keine Konsolenfehler.
- Offen (vorgeschlagen, noch nicht gebaut): Umfeld-Ansicht, Gegenseitigkeit, Unterstützungs-Pakete; Gephi-Abgleich 52. BDK.

## 2026-12-07: Kern-Filter, gegenseitige Unterstützung, Konzentration

- Nutzer: aus antragsnetzwerk nur diese drei übernehmen, den Rest (Schlachtfeld, Erfolg/Verfahrensvorschlag, Zeitpunkt,
  Umfang, Formen) nicht.
- Kern-Filter „Kern ab k Partner*innen“ (k-Kern, Batagelj–Zaversnik im Browser) auf dem gefilterten Netz; Legende nennt
  den dichtesten Kern (52. BDK Kozeichnung: 194).
- Drittes Netz „Gegenseitige Unterstützung“ (`netz.py` `mutual`, wie `gegenseitig.py`: A unterstützt B und B unterstützt A,
  Stärke = beide Richtungen zusammen, Louvain). 52. BDK: 131 Personen, 605 Paare – wie in antragsnetzwerk. Tabelle
  „Gegenseitige Paare“.
- Überblick „Konzentration“: Anteil der aktivsten 1/5/10 % und Gini für eigene Anträge/ÄA, gegebene Unterstützungen,
  Unterstützungen unter eigenen Anträgen; Konzentrationskurve (Farbe + Strichart, Legende, Tooltip). 52. BDK: die aktivsten
  10 % der Antragsteller*innen stellen 49,7 % der eigenen Einträge, die aktivsten 10 % der Unterstützenden geben 58,7 %.
- Vorhandene Reihenfarben (grün/orange) liegen bei Protanopie knapp unter der Unterscheidungsgrenze (ΔE 5,8) – in der
  Kurve deshalb zusätzlich Stricharten; im Netzwerk gibt es Legende und Gruppen-Tabelle.
- 2026-12-07: `main` gepusht (bis 66fc980). Live-Lauf LDK NRW (gruene-nrw.antragsgruen.de, ohne https:// eingegeben) mit
  `python app.py`: 341 s Einlesen, 4 s Netzwerk, 1.161 Einträge, Landesveranstaltung erkannt (Ost/West und Land-Filter
  ausgeblendet), alle drei Netze und Tabellen ohne Konsolenfehler. Tag v0.1.4 erst nach Sichtprüfung durch den Nutzer.

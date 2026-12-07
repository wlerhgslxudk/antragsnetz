# Antragsnetz

Ein kleines Programm für Windows und macOS, das **eine** Veranstaltung auf einer
[Antragsgrün](https://github.com/CatoTH/antragsgruen)-Seite auswertet: wer Anträge und Änderungsanträge
stellt, wer sie unterstützt, und wie das zusammenhängt.

> Inoffiziell. Antragsnetz ist nicht mit Antragsgrün oder dessen Betreiber*innen verbunden.

## Benutzung

1. Unter **Releases** die Datei für dein System herunterladen (`antragsnetz-windows.exe` oder
   `antragsnetz-macos.zip`). Auf dem Mac die Zip-Datei per Doppelklick entpacken (Safari macht das selbst),
   dann liegt dort `Antragsnetz.app`.
2. Starten. Es öffnet sich der Browser mit der Antragsnetz-Seite (unter Windows zusätzlich ein Fenster mit einem
   kurzen Hinweis).
3. Den Link zur Startseite der Veranstaltung einfügen, z. B. `https://antraege.gruene.de/52bdk`, und auf **Auswerten** klicken.
4. Zum Beenden auf **Beenden** klicken oder das Fenster schließen. Danach sind alle Daten weg.

Python wird nicht benötigt.

**Beim ersten Start:**
- Windows: Das Programm wird über die SignPath Foundation signiert (siehe [Code signing policy](#code-signing-policy)).
  Solange ein Release noch nicht signiert ist, blockiert der intelligente App-Schutz von Windows 11
  („Smart App Control“) das Programm ganz; ohne diesen Schutz erscheint „Der Computer wurde durch Windows
  geschützt“ → *Weitere Informationen* → *Trotzdem ausführen*.
- macOS (nur Apple-Chip, M1 oder neuer): Das Programm ist nicht von Apple beglaubigt. Nach dem ersten
  Startversuch unter *Systemeinstellungen → Datenschutz & Sicherheit* auf *Dennoch öffnen* klicken. Das Programm
  hat kein Symbol im Dock; beendet wird es über **Beenden** auf der Seite oder indem man den Tab schließt.

## Was das Programm tut und was nicht

- Es liest nur die öffentlichen Seiten der eingegebenen Veranstaltung: die Startseite und je Antrag bzw.
  Änderungsantrag die Einzelseite (dort stehen die Unterstützenden). Zwischen den Abrufen gibt es Pausen,
  damit der Server nicht belastet wird. Eine Bundesdelegiertenkonferenz dauert deshalb einige Minuten.
- Gelesen werden Titel, Antragsteller*innen, Unterstützende (Name und Kreisverband), Status und der von
  Antragsgrün veröffentlichte Frauenanteil je Eintrag. Bewerbungen (Kandidaturen) werden ausgelassen.
- Es läuft nur auf deinem Rechner (`127.0.0.1`), schickt nichts an Dritte und speichert nichts auf der Festplatte.
- Es verknüpft keine Veranstaltungen miteinander und schätzt kein Geschlecht aus Vornamen.
- Regionen: Personen werden über ihren KV einem Kreis zugeordnet (Kreisname, Gemeindename, kleine
  Korrekturliste `regionen_korrekturen.csv`). Ist der Kreis nicht eindeutig, zählt nur das Land; es wird nicht
  geraten. Ein bloßer Name, den Stadt und Landkreis teilen („KV München“), gilt als Stadt.
- Eine Person ist innerhalb der Veranstaltung „Name + Kreisverband“. Gleicher Name mit anderem KV zählt als
  andere Person.

## Datenschutz

Antragsteller*innen und Unterstützende haben ihre Namen für diese Veranstaltung selbst veröffentlicht. Die
Unterstützung eines Antrags zeigt eine politische Meinung und meist auch eine Parteimitgliedschaft, also
besonders geschützte Daten (Art. 9 DSGVO). Antragsnetz ist deshalb bewusst auf eine Veranstaltung und auf den
Arbeitsspeicher beschränkt. **Wer das Programm benutzt, ist für die eigene Auswertung selbst verantwortlich.**
Bitte keine Ergebnisse mit Namen weiterverbreiten, ohne das geprüft zu haben.

## Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org)

- Signiert wird nur das Windows-Programm `antragsnetz-windows.exe`, automatisch gebaut von GitHub Actions aus
  diesem Repository (`.github/workflows/release.yml`). Jede Signatur wird vorher von Hand freigegeben.
- Committers and reviewers: [Mitglieder dieses Repositorys](https://github.com/wlerhgslxudk/antragsnetz/graphs/contributors)
- Approvers: [wlerhgslxudk](https://github.com/wlerhgslxudk)

Datenschutz/Privacy: This program will not transfer any information to other networked systems unless
specifically requested by the user or the person installing or operating it. (Antragsnetz ruft nur die
Antragsgrün-Seite ab, deren Link du eingibst.)

## Entwicklung

```
pip install -r requirements.txt
python app.py          # startet die lokale Seite
pip install pytest && pytest
```

Die Windows- und macOS-Programme baut und testet GitHub Actions (`.github/workflows/release.yml`), sobald ein
Tag `v*` gepusht wird (Test: `python tools/smoke_test.py <programm>`). Das Windows-Programm wird signiert, sobald
die SignPath-Variablen im Repository gesetzt sind; die Vorlage der Artefakt-Konfiguration liegt in `signpath/`.
Das Programm nutzt außer `beautifulsoup4` und `networkx` (reines Python) nur die Standardbibliothek, damit keine
unsignierten Fremd-Binärdateien im Paket landen.

## Lizenz

[AGPL-3.0](LICENSE).

Enthält [d3](https://d3js.org) (ISC-Lizenz, © Mike Bostock) unter `web/vendor/`.

Regionaldaten unter `web/geo/` (erzeugt mit `tools/geo.py`), Datenlizenz Deutschland – Namensnennung 2.0:
Kreis- und Ländergrenzen sowie Gemeindenamen © GeoBasis-DE / BKG (2025), Einwohnerzahlen und Kreistypen
BBSR, Raumgliederungen Referenzen 2025.

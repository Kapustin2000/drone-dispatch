# drone-dispatch

[English](README.md) · **Deutsch** · [Русский](README.ru.md)

Ein Portal zur Lieferplanung für eine Drohnenflotte. Ein Werk in Detmold beliefert ganz
Deutschland mit 10 Drohnen (je 200 Einheiten, 100 km/h). Das Portal importiert den
Auftragsexport, plant jeden Flug und zeigt der Geschäftsführung für jeden Auftrag, **wann er
das Werk verlässt und wann er ankommt**, sowie **was sich ändert, wenn sich die
Unternehmensregeln ändern** (mehr Drohnen, längeres Flugfenster, Flüge am Wochenende).

[![Präsentationsfilm (72 s)](docs/img/video-poster.jpg)](video/drone-dispatch.mp4)

▶ [Präsentationsfilm, 72 s](video/drone-dispatch.mp4) (Englisch), in Blender aus den echten Planungsergebnissen gerendert.

## Funktionen

- **Aufträge.** Für jeden Auftrag: Versandbereitschaft, Abflug, Zustellung,
  Zusagefrist und Status zu einem wählbaren Zeitpunkt („noch nicht bereit“, „wartet auf
  Flug“, „im Flug“, „zugestellt“). Ein Klick zeigt die Zeitleiste und die ganze Flugroute.
- **Zwei Planer, ein Schalter.** `Placeholder` ist die Regel aus der Aufgabe: Zustellung =
  Versandbereitschaft + 3 Werktage. `Optimizer` plant Drohnen und Routen tatsächlich. Siehe
  [Algorithmus](docs/de/algorithm.md).
- **Was-wäre-wenn-Szenarien.** Flugfenster, Flugtage, Flottengröße, Zusage oder
  Servicezeiten ändern – der ganze Plan wird in ~40 ms neu berechnet. Vorlagen vergleichen
  08:00–18:00 mit 08:00–22:00, 10 Drohnen mit 4 usw.
- **Datenqualität.** Der Import verwirft keine Zeile stillschweigend: Zeilen werden
  repariert, in Quarantäne gestellt oder übersprungen, jeweils mit Grund und Originalzeile.
- **Werktage.** Wochenenden und Feiertage in Nordrhein-Westfalen (Standort des Werks)
  zählen weder für Fristen noch für Flüge.
- **Drei Sprachen.** Die Oberfläche wechselt zwischen Englisch, Deutsch und Russisch.

| Aufträge | Was-wäre-wenn | Datenqualität |
|---|---|---|
| ![Aufträge](docs/img/orders-en.png) | ![Szenarien](docs/img/scenarios-de.png) | ![Datenqualität](docs/img/issues-en.png) |

## Ergebnisse mit den Beispieldaten (1.970 Aufträge)

| Szenario | Pünktlich zugestellt | Ø Lieferzeit |
|---|---|---|
| Placeholder (+3 Werktage) | 100 % | 3,00 Werktage |
| **Optimizer, 10 Drohnen, 08:00–18:00** | **100 %** | **0,39 Werktage** |
| Optimizer, 4 Drohnen, 08:00–18:00 | 51,5 % | 5,43 Werktage |
| Optimizer, 4 Drohnen, Flüge bis 22:00 | 100 % | 1,33 Werktage |

Die heutige Flotte hat viel Reserve; der Engpass entsteht bei 4–5 Drohnen, und ein
längeres Flugfenster beseitigt ihn. Vollständige Tabelle und Begründung:
[Algorithmus](docs/de/algorithm.md).

## Schnellstart

Benötigt **Node.js 24+** (nutzt das eingebaute `node:sqlite` und führt TypeScript direkt aus).

```bash
npm run setup     # Abhängigkeiten von Server und Web installieren
npm start         # UI bauen und alles unter http://localhost:3001 ausliefern
```

Für die Entwicklung startet `npm run dev` die API auf :3001 und die UI mit Hot Reload auf
http://localhost:5173.

Mit Docker:

```bash
docker build -t drone-dispatch .
docker run -p 3001:3001 -v dd-data:/data drone-dispatch
```

Eigenen Export laden: `ORDERS_CSV=/pfad/zu/orders.csv npm --prefix server start`, oder die
Datei in den Container mounten und `ORDERS_CSV` setzen. Erwartete Spalten:
`external_order_id, sku, quantity, unit_price, currency, ready_to_ship_date, delivery_postcode`.

## Architektur

```mermaid
flowchart LR
  CSV[Auftrags-CSV] --> ING[Import<br/>parsen · reparieren · Quarantäne]
  ING --> DB[(SQLite)]
  ING --> SCH{Scheduler}
  SCH --> PH[placeholder<br/>+3 Werktage]
  SCH --> OPT[optimizer<br/>Drohnen + Routen]
  PH & OPT --> DB
  DB --> API[Express-API]
  OPT --> SIM[/POST /api/simulate/]
  API --> UI[React-UI]
  SIM --> UI
```

| Pfad | Inhalt |
|---|---|
| `server/src/domain/` | Typen, Werktagskalender, Geografie |
| `server/src/ingest/` | CSV-Import mit Reparatur- und Quarantäneregeln |
| `server/src/scheduling/` | `placeholder`, `optimizer`, Kennzahlen |
| `server/src/app.ts`, `db.ts` | HTTP-API und SQLite-Speicher |
| `web/` | React- + Vite-Oberfläche |
| `video/` | Präsentationsfilm: Szenenexport, Blender-Skript, Render-Skript |
| `data/sample-orders.csv` | synthetische Aufträge, erzeugt mit `npm run sample` |

Der Planer steckt hinter der Schnittstelle `Scheduler`; ein besserer (lokale Suche, ILP)
lässt sich ergänzen, ohne API oder Oberfläche anzufassen.

## Dokumentation

| | DE | EN | RU |
|---|---|---|---|
| Planungsalgorithmus | [Algorithmus](docs/de/algorithm.md) | [algorithm](docs/en/algorithm.md) | [Алгоритм](docs/ru/algorithm.md) |
| Hosting und Infrastruktur | [Infrastruktur](docs/de/infrastructure.md) | [infrastructure](docs/en/infrastructure.md) | [Инфраструктура](docs/ru/infrastructure.md) |
| Entscheidungen und offene Fragen | [Entscheidungen](docs/de/decisions.md) | [decisions](docs/en/decisions.md) | [Решения](docs/ru/decisions.md) |

## Entwickelt von einem Agententeam

Das Repository wird von einem kleinen Team aus KI-Agenten mit einem menschlichen
Verantwortlichen entwickelt. Jeder Agent verantwortet einen Bereich, und jede wesentliche
Änderung durchläuft dasselbe Gate:
**bauen → prüfen → adversariales Review → beheben → erneut prüfen**. Rollen und Regeln:
[AGENTS.md](AGENTS.md) und [.claude/agents/](.claude/agents).

```mermaid
flowchart TD
  H[Mensch / Owner] --> O[orchestrator]
  O --> DQ[data-quality] & PL[planner] & BE[backend] & FE[frontend]
  O --> RV[reviewer] & AA[adversarial-auditor]
```

Reviewer und Adversarial-Auditor haben echte Fehler gefunden (z. B. ein einzelnes weit
entferntes Datum, das den Plan leerte, oder Duplikate, die sich nur im Datumsformat
unterschieden); jede Korrektur kam mit einem Test.

## Prüfungen

```bash
npm run check     # Typprüfung + 49 Tests + UI-Build
```

Die Tests prüfen die physikalischen Regeln an jedem erzeugten Plan: Kapazität,
Flugfenster, Flugtage, Versandbereitschaft, eine Tour pro Drohne gleichzeitig, jeder
Auftrag genau einmal geplant.

## Beispieldaten

Das Repository enthält **nur synthetische Daten**: `data/sample-orders.csv` wird mit festem
Seed erzeugt und enthält absichtlich die Probleme echter Exporte (Dezimalkommas,
gemischte Datumsformate, fehlende Felder, widersprüchliche Duplikate, unbekannte
Postleitzahlen).

## Lizenz

[MIT](LICENSE)

# Entscheidungen, Annahmen und offene Fragen

[English](../en/decisions.md) · **Deutsch** · [Русский](../ru/decisions.md)

Die Aufgabe in Kürze: Ein Werk in Detmold (PLZ 32756) liefert vorbestellte Hardware
("ARC") mit einer eigenen Flotte von 10 autonomen Drohnen (je 200 Einheiten, 100 km/h,
praktisch unbegrenzte Reichweite) an Kunden aus. Die Geschäftsführung wünscht ein Portal,
das für jeden Auftrag zeigt, wann er voraussichtlich abgeht und ankommt, sowie einen Plan,
der das Versprechen einhält: Lieferung innerhalb von 5 Tagen, nachdem ein Auftrag
versandbereit ist.

## Entscheidungen

| # | Thema | Entscheidung |
|---|---|---|
| D1 | Stack | Node.js 24 + TypeScript, SQLite (`node:sqlite`), React + Vite |
| D2 | "5 Tage" | **5 Werktage** nach dem Datum der Versandbereitschaft (siehe Q1) |
| D3 | Werktage | Mo–Fr ohne Feiertage; Feiertage von **NRW** (Bundesland des Werks), über `date-holidays` |
| D4 | Flugfenster | **08:00–18:00** an Werktagen; ein Flug muss vollständig ins Fenster passen (keine Flüge über Nacht) |
| D5 | Bündeln von Aufträgen | Erlaubt: Eine Drohne bedient eine Kette A → B → C und kehrt zum Nachladen ins Werk zurück |
| D6 | Aufteilen von Aufträgen | Nicht nötig: Der größte Auftrag in den Daten hat 48 Einheiten < 200 (siehe Q4) |
| D7 | Beladen | Ein Auftrag kann nicht vor seinem Versandbereitschaftsdatum verladen werden |
| D8 | Geografie | Großkreisentfernung, konstant 100 km/h. Die Daten enthalten 12 Postleitzahlen → statische Koordinatentabelle |
| D9 | Servicezeiten | 10 min Entladen je Stopp, 30 min Beladen im Werk – als Parameter (siehe Q3) |
| D10 | Zielfunktion | 1) pünktliche Aufträge, 2) Gesamtverspätung, 3) Kilometer. Verspätete Aufträge werden trotzdem so früh wie möglich zugestellt |
| D11 | "Jetzt" | Simuliert: eine Datums-/Uhrzeitauswahl im Portal (die Daten liegen im Nov–Dez 2026) |
| D12 | Währung | Keine Umrechnung; Anzeige wie geliefert (`eur` normalisiert zu `EUR`) |
| D13 | Laden der Daten | CSV-Import beim Start plus Schaltfläche "Daten neu laden" |
| D14 | Authentifizierung | Im Prototyp keine; Teil des Hosting-Konzepts |
| D15 | Ladeeinheit | Jede Einheit von `quantity` ist ein ARC und belegt einen der 200 Plätze, unabhängig von der SKU |
| D16 | Unternehmensregeln als Daten | Fenster, Wochenenden, Feiertage, Flottengröße, Kapazität, Geschwindigkeit, Servicezeiten und das Lieferversprechen sind Felder eines `Scenario` |
| D17 | What-if-Szenarien | Im Portal kann der CEO diese Regeln ändern und die KPIs mit der Basis vergleichen |
| D18 | Zwei Planer | Platzhalter (Bereitstellung + 3 Werktage) und Optimizer, hinter einer gemeinsamen `Scheduler`-Schnittstelle |
| D19 | Sprachen | Oberfläche und Dokumentation auf Englisch, Deutsch und Russisch |

## Befunde zur Datenqualität (aus dem ursprünglichen Export)

Der echte Export wies die unten aufgeführten Arten von Problemen auf; die synthetische
Stichprobe in `data/sample-orders.csv` bildet jedes davon nach.

| Problem | Behandlung |
|---|---|
| Exakt doppelte Zeilen | Dedupliziert, protokolliert |
| Gleiche Auftrags-ID mit unterschiedlichem Inhalt | Quarantäne – welche Version stimmt, ist unbekannt (Q5) |
| Leere Auftrags-ID | Quarantäne |
| Zusätzliche Spalte am Ende (z. B. `…,50667,Berlin`) | Repariert: Spalte entfernt |
| Dezimalkomma teilt den Preis (`171,15`) | Repariert: Felder wieder zusammengeführt |
| Eine fehlende Spalte | Repariert, wenn es Preis oder Währung ist (Warnung); Quarantäne, wenn der Planer sie benötigt; Quarantäne, wenn unklar ist, welche Spalte fehlt |
| Ungültige Menge (`ten`, `x`, `1.5`, `-5`, `0`) | Quarantäne (Q6) |
| Unmögliches Datum (`2026-13-01`) | Quarantäne (Q7) |
| Datum im Format `DD.MM.YYYY` | Repariert |
| Währung kleingeschrieben oder fehlend | Normalisiert / Warnung |
| Postleitzahlen mit führender Null (`01067`) | Als Zeichenketten beibehalten |
| Leere Zeilen | Übersprungen |

Jede Reparatur und jede Zurückweisung ist im Tab **Datenqualität** sichtbar.

## Offene Fragen an den Fachbereich

| # | Frage | Aktuelle Annahme / Empfehlung |
|---|---|---|
| Q1 | Sind "innerhalb von 5 Tagen" Kalendertage oder Werktage? | Werktage (D2). Mit Kalendertagen wäre das Versprechen für Aufträge, die Freitag bis Sonntag bereitstehen, deutlich schwerer einzuhalten |
| Q2 | Dürfen Drohnen am Wochenende, an Feiertagen oder nachts fliegen? | Werktags 08:00–18:00 (D4). Wochenendflüge sind der günstigste Hebel für mehr Kapazität (siehe die Ergebnisse des Algorithmus) |
| Q3 | Wie lange dauern Ent- und Beladen tatsächlich? | 10 / 30 Minuten, konfigurierbar |
| Q4 | Kann ein Auftrag 200 Einheiten überschreiten, und darf er dann aufgeteilt werden? | In den aktuellen Daten nicht. Empfehlung: nur Aufträge > 200 aufteilen, auf möglichst wenige Flüge |
| Q5 | Ist eine Auftrags-ID mit unterschiedlichem Inhalt ein Datenfehler oder ein mehrzeiliger Auftrag? | Als Fehler behandelt und in Quarantäne, bis die Quelle geprüft ist |
| Q6 | Wie sind ungültige Mengen (`ten`, `1.5`, negative Werte, 0) zu behandeln? | Quarantäne, kein Raten – eine falsche Menge bedeutet eine falsche Lieferung |
| Q7 | Was bedeutet `2026-13-01` (Tag/Monat vertauscht = 13. Jan. 2027?) | Quarantäne bis zur Bestätigung |
| Q8 | Sollen Beträge in eine einheitliche Währung umgerechnet werden? | Vorerst keine Umrechnung |
| Q9 | Feiertage des Bundeslands des Werks oder des Ziel-Bundeslands? | Vorerst NRW; für Zustellungen ist das Ziel-Bundesland genauer |
| Q10 | Soll das Portal eine Historie der Planänderungen führen? | Nicht im Prototyp; empfohlener nächster Schritt |

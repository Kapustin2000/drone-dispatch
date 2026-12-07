# Planungsalgorithmus

[English](../en/algorithm.md) · **Deutsch** · [Русский](../ru/algorithm.md)

Ziel: **möglichst viele Aufträge innerhalb von 5 Werktagen nach Versandbereitschaft
zustellen** – mit 10 Drohnen (je 200 Einheiten, 100 km/h), die jeden Flug am Werk in
Detmold beginnen und beenden.

## 1. Modell

| Element | Modell |
|---|---|
| Auftrag | Menge, Bereitstellungsdatum, Ziel (12 deutsche Städte in den Daten) |
| Frist | Bereitstellungsdatum + 5 Werktage (ohne Wochenenden und NRW-Feiertage) |
| Drohne | Kapazität 200 Einheiten, 100 km/h, Flug auf direkter Linie (Großkreis) |
| Flug | Werk → eine oder mehrere Städte → Werk, innerhalb eines Flugfensters |
| Flugfenster | 08:00–18:00 an Werktagen (ein Szenarioparameter) |
| Servicezeiten | 30 min Beladen im Werk, 10 min Entladen je Stopp |
| Zielfunktion | 1) pünktliche Aufträge, 2) Gesamtverspätung, 3) Kilometer |

Harte Nebenbedingungen: Zuladung je Flug ≤ Kapazität; der Flug passt ins Fenster; Flüge
nur an Flugtagen; kein Auftrag wird vor seiner Bereitstellung versendet; eine Drohne fliegt
immer nur einen Flug gleichzeitig; jeder Auftrag wird genau einmal eingeplant oder als
*nicht planbar* ausgewiesen (z. B. eine Stadt, deren Hin- und Rückflug nie ins Fenster
passt). Alle diese Bedingungen werden von Tests für jeden erzeugten Plan geprüft.

## 2. Was umgesetzt ist (`server/src/scheduling/optimizer.ts`)

Eine **gierige, dringlichkeitsorientierte Konstruktionsheuristik**, Tag für Tag:

1. **Priorität.** Offene Aufträge nach Frist, dann nach Bereitstellungsdatum sortieren
   (Earliest Deadline First).
2. **Für jeden Flugtag** umfasst der Pool alle offenen Aufträge, die an diesem Tag bereitstehen.
3. **Drohne wählen** – diejenige, die als erste frei wird.
4. **Flug eröffnen** mit dem dringendsten Auftrag, dessen Hin- und Rückflug mit einem Stopp
   noch in das verbleibende Fenster dieser Drohne passt.
5. **Auffüllen** des Flugs mit weiteren Aufträgen für dieselbe Stadt (nach Priorität) bis
   200 Einheiten.
6. **Kette A → B → C aufbauen.** Solange Kapazität frei ist und der Flug < 4 Stopps hat,
   wird die Stadt mit dem besten Wert `(units + 2·urgent units) / extra minutes`
   eingefügt; *dringend* heißt fällig innerhalb eines Werktags, *zusätzliche Minuten* ist
   die zusätzliche Flugzeit des Rundflugs. Eine Stadt wird nur eingefügt, wenn der
   gesamte Flug weiterhin ins Fenster passt.
7. **Reihenfolge der Stopps** innerhalb eines Flugs ist optimal: Alle Permutationen von
   ≤ 4 Stopps werden bewertet (≤ 24), die kürzeste wird gewählt (je Städtemenge gecacht).
8. Die Drohne kehrt zurück, wird neu beladen und wiederholt das, bis nichts mehr ins
   Fenster passt; dann folgt der nächste Tag.

Warum ein Greedy-Ansatz hier sinnvoll ist: Drohnenzeit verfällt – eine heute ungenutzte
Drohne lässt sich morgen nicht nachholen. Einen bereitstehenden Auftrag so früh wie möglich
zu versenden, schadet der Zielfunktion daher nie; die eigentliche Entscheidung jeden Tag
ist, *welche* Aufträge die knappen Drohnenstunden erhalten, und Earliest Deadline First ist
darauf die klassische Antwort. Bei 12 Zielen ist die Bewertung der Ketten winzig, sodass
ein Szenario mit ~2,000 Aufträgen in **~30–40 ms** geplant wird – das macht das
interaktive What-if-Panel erst möglich.

**Komplexität:** O(D · T · P) für D Flugtage, T Flüge pro Tag und P Aufträge im Pool,
zuzüglich eines konstanten Faktors für ≤ 24 Permutationen je Kettenkandidat.

## 3. Ergebnisse auf dem synthetischen Datensatz (1,970 gültige Aufträge)

| Szenario | Pünktlich | Verspätet | Nicht planbar | Ø Durchlaufzeit (WT) | p95 (WT) | Flottenauslastung |
|---|---|---|---|---|---|---|
| Platzhalter (+3 Werktage) | 100% | 0 | 0 | 3.00 | 3 | — |
| **Optimizer, Basis** (10 Drohnen, 08–18) | **100%** | 0 | 0 | **0.39** | 1 | 66% |
| Fliegen bis 22:00 | 100% | 0 | 0 | 0.33 | 1 | 49% |
| + Wochenenden | 100% | 0 | 0 | 0.00 | 0 | 59% |
| 6 Drohnen | 100% | 0 | 0 | 1.07 | 2 | 80% |
| 5 Drohnen | 98.7% | 26 | 0 | 2.31 | 5 | 82% |
| **4 Drohnen** | **51.5%** | 956 | 0 | 5.43 | 11 | 82% |
| 4 Drohnen + bis 22:00 | 100% | 0 | 0 | 1.33 | 3 | 83% |
| 4 Drohnen + Wochenenden | 100% | 0 | 0 | 1.43 | 4 | 84% |
| Fenster 10:00–16:00 | 59.8% | 0 | 791 | 0.34 | 1 | 46% |

*WT = Werktage. Reproduzierbar über den What-if-Tab oder `node video/export-scene.ts`.*

Interpretation: Die Basisflotte hält das Lieferversprechen für jeden Auftrag mit großem
Puffer; der Engpass zeigt sich erst unter 6 Drohnen. Ein längeres Flugfenster oder
Wochenendflüge gewinnen dieselbe Kapazität zurück wie zusätzliche Drohnen. Bei einem
Fenster von 10:00–16:00 sind München und Dresden physisch nicht erreichbar (ihr Hin- und
Rückflug dauert länger als 6 Stunden).

## 4. Einschränkungen (bekannt und für den Prototyp bewusst in Kauf genommen)

- **Greedy, ohne Vorausschau.** Der Planer hält einen Auftrag nicht gezielt zurück, um ihn
  mit den Aufträgen von morgen zu bündeln, und er nimmt keinen frühen, nicht dringenden
  Auftrag aus einem Flug, um Platz für einen späteren dringenden zu schaffen. Mit den
  aktuellen Daten kostet das nichts (100% pünktlich); bei knapper Kapazität (4–5 Drohnen)
  gibt es vermutlich einen besseren Plan.
- **Noch keine lokale Suche.** Flüge werden nach der Konstruktion nicht weiter verbessert.
- **Flug auf direkter Linie**, konstante Geschwindigkeit, kein Wetter, keine Akku- und
  keine Flugverbotszonen-Beschränkungen.
- **Aufträge werden nicht aufgeteilt** (alle Aufträge in den Daten passen in eine Drohne).

## 5. Nächste Schritte

1. **Lokale Suche** auf dem konstruierten Plan (für den offiziellen Plan sind Minuten pro
   Lauf vertretbar): Aufträge zwischen Flügen verschieben/tauschen, eine Stadt in eine
   andere Kette umhängen; 2-opt ist durch die exakte Stopp-Reihenfolge bereits abgedeckt.
   Zielfunktion: verspätete Aufträge, dann Verspätung, dann km.
2. **Exaktes Modell (ILP)** für den offiziellen Plan, gelöst mit HiGHS (WASM, läuft in
   Node): alle zulässigen Ketten vorab erzeugen (Teilmengen von ≤ 4 Städten, die ins
   Fenster passen – einige hundert), Variablen *x[o, r, d]* (Auftrag o auf Route r an
   Tag d) und *y[r, d]* (Anzahl der Flüge auf Route r an Tag d), Nebenbedingungen für
   Kapazität je Flug, Drohnenstunden je Tag und genau eine Zuordnung je Auftrag;
   lexikografische Zielfunktion. Der Greedy-Plan dient als Warmstart. Das interaktive
   What-if-Panel behält den schnellen Greedy-Planer.
3. **Rollierender Horizont.** Neu planen, wenn neue Aufträge eingehen oder sich ein Flug
   verzögert; bereits gestartete Flüge werden eingefroren.
4. **Reale Eingangsdaten:** ein Postleitzahl-Geocoder statt der statischen Städtetabelle,
   Feiertage des Ziel-Bundeslands, Wetter- und Akku-Beschränkungen.

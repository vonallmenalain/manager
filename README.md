# Manager

Haushalts-Administration als PWA – Dokumente, Pendenzen, Einkaufsliste, Notizen,
Finanzen (Zehnten / Fastopfer), die Nebenkosten und die Hypothek des Hauses und die
Lohnabrechnung der Putzhilfe für zwei Personen.

**Stand: Etappe 6c abgeschlossen** – alle geplanten Bereiche sind gebaut.
Dokumente lassen sich teilen, aufnehmen, verwalten und **über ihren Inhalt
durchsuchen**: Gescannte Rechnungen werden automatisch gelesen, ein **QR-Code** auf
einem Brief wird zum Link zum Antippen, und jedes Dokument lässt sich **per Link** an
den anderen im Haushalt weitergeben. Geteilt wird an
Manager und DocBase getrennt, und erst danach gewählt, wohin es soll – in die
Ablage oder in eine neue bzw. bestehende Notiz. Der
**Dokumentenmodus** schneidet ein abfotografiertes Blatt selbst zu, entzerrt es
und rechnet den Schatten heraus; **mehrere Seiten** sammeln sich zu einem
einzigen PDF, statt einzeln in der Ablage zu landen. Die
**Einkaufsliste** sortiert nach Ladenabteilungen – selbst angelegt und in die
Reihenfolge des eigenen Rundgangs gebracht – und merkt sich Korrekturen
dauerhaft und nimmt ein versehentliches Abhaken mit einem Tipp zurück, **Notizen**
gibt es als Text oder Checkliste – privat oder geteilt, mit Autospeichern, Anheften,
Farben, Suche und einer eigenen Reihenfolge; Text und Einträge einer Checkliste lassen
sich wie in der BSS-App formatieren (Fett, Kursiv, Grösse, Farbe, Aufzählung), Einträge
am Griff verschieben, jede Änderung im Fenster rückgängig machen, eine gelöschte Notiz
zurückholen, und Bilder und PDFs stehen auf Wunsch direkt im Text, ganz zum Antippen
oder als erkannter Text –, und die
**Finanzen** rechnen
Zehnten und Fastopfer ab – man hakt die offenen Monate ab, der Rest rechnet
sich daraus, samt verrechenbarem Zehntel der Steuern, der Krankenkasse und der
Säule 3a und CSV-Export. Diese drei Abzüge stehen je Jahr in beliebig vielen Beträgen –
Bundessteuer, Staatssteuer, Prämien, Franchise, Einzahlungen –, und bei der Zahlung
klappt man auf, was man verrechnen will, und hakt die Jahre an. Der
Bereich **Haus** liest die Rechnungen der Energie- und Wasserversorgung direkt
aus dem PDF – Strom, Wasser, Abwasser und Kehricht, mit Verbrauch, Ø Preis je
Einheit und dem Vergleich mit dem Vorjahr, alles zusammen oder je Sparte
einzeln. Das PDF wandert dabei zugleich in die Dokumente. Für ein einzelnes Jahr
verteilt es die Kosten auf die Monate, zeigt, was schon abgerechnet ist, und führt
Akontorechnungen als provisorisch daneben. Die Sparte **Hypothek** daneben kennt
Festhypotheken und SARON samt Laufzeit, die bezahlten Zinsen je Quartal mit Prognose und
die Amortisation der 2. Hypothek in Tranchen – übernommen auf Wunsch aus der eigenen
Excel-Tabelle.
Im Reiter **Putzhilfe** ist der Haushalt Arbeitgeber: Man trägt die Stunden ein,
die App rechnet den Lohn nach dem vereinfachten Verfahren der Ausgleichskasse ab
(Ferienzuschlag, AHV/IV/EO, ALV, Quellensteuer), legt die Lohnabrechnung als PDF
beschriftet in die Dokumente, erstellt die Jahresabrechnung samt Lohnmeldung und den
Arbeitsvertrag nach dem Normalarbeitsvertrag – und erinnert an Meldungen und Fristen.
**Ohne Verbindung** startet die App mit dem letzten Stand: Einkaufsliste und Notizen
lassen sich weiter bearbeiten – die Änderungen warten auf dem Gerät und gehen zum Server,
sobald er wieder antwortet –, alles andere zeigt, was zuletzt geladen war, samt der schon
angesehenen Bilder.
Für **Android** gibt es dazu die Widget-App «Manager Widget» mit fünf Widgets für den
Startbildschirm: die offene Einkaufsliste zum Abhaken und Ergänzen, die letzten oder
ausgewählte Notizen, „Neue Notiz" und der KI Assistent – gross mit Eingabefeld, Anhang und
Schalter, oder klein wie ein App-Symbol zum Antippen und Sprechen. Im Teilen-Menü nimmt
sie als „Manager KI Assistent" jede Datei samt Auftrag entgegen. Installiert und verbunden
wird über das Profilmenü (siehe [android/README.md](android/README.md)).
Der **KI Assistent** oben rechts beantwortet Fragen zu allem, was in der App steht, und
erledigt Aufträge: Einträge auf die Einkaufsliste, Notizen, Einkommen und Zahlungen,
Stunden der Putzhilfe, oder ein angehängtes Dokument lesen, beschriften und ablegen. Mit
dem Schalter „Direkt ausführen" geschieht das sofort und lässt sich rückgängig machen,
sonst legt er jeden Auftrag zuerst zur Bestätigung vor.
Offen ist nur noch der Feinschliff, siehe [Roadmap](docs/KONZEPT.md#12-roadmap).

## Idee in einem Satz

Ein Dokument vom Handy in unter zehn Sekunden erfassen, per Volltext wiederfinden,
und jederzeit sehen was noch offen ist – ohne dass Daten das eigene NAS verlassen.
Die eine Ausnahme ist der KI Assistent: Was er für eine Antwort braucht, geht an den
Anbieter des Modells. Wer ihn nicht einrichtet, schickt nichts hinaus.

## Architektur

| Teil | Wo |
|---|---|
| Frontend (PWA) | Netlify → `manager.alae.app` |
| Backend (API + OCR) | Container auf dem QNAP → `manager-api.alae.app` via Cloudflare Tunnel |
| Datenbank | SQLite auf einem QNAP-Volume, ausserhalb des Containers |
| Dateien | QNAP-Freigabe, menschenlesbare Ordnerstruktur |
| Deployment | `git push` → GitHub Actions → GHCR → Watchtower zieht automatisch |

## Projektstruktur

```
apps/web        React-PWAs (Vite, Tailwind, TanStack Query) → Netlify
  src/            Manager – der Haushalt, unter /
  src/docbase/    DocBase – die medizinische Sammlung, unter /docbase
apps/api        Fastify + SQLite + OCR-Worker → Container
packages/shared Typen, Zod-Schemas, Berechnungslogik für beide Seiten
android         Widget-App für den Android-Startbildschirm (Gradle, Robolectric)
infra           Dockerfile, docker-compose für das QNAP
docs            Konzept und Einrichtungsanleitung
```

Zwei Apps, ein Server, eine Anmeldung. Sie werden getrennt gebaut (zwei
Vite-Konfigurationen), haben je ein eigenes Manifest und einen eigenen Service
Worker und lassen sich deshalb einzeln auf den Startbildschirm legen. Vom
Manager führt bewusst kein Weg in die DocBase.

In die Sammlung der DocBase kommt man auf drei Wegen: **Dokument scannen**,
**Datei wählen** und **Notiz** oder **Checkliste erstellen**. Die Notiz ist dieselbe
wie im Manager, nur mit einer **Kategorie** – sie steht als Kachel zwischen den Dokumenten und
folgt demselben Filter wie sie. Ein „nur für mich" gibt es in der Sammlung
nicht: Wer sie öffnen darf, sieht alles darin. Auch die DocBase hat einen **KI
Assistenten**. Er kennt nur die Sammlung und kommt an den Haushalt nicht heran.

## Lokal entwickeln

```sh
npm install
npm run build -w @manager/shared      # einmalig, liefert die geteilten Typen
cp .env.example apps/api/.env

npm run dev:api                        # http://localhost:8080
npm run dev:web                        # http://localhost:5173
npm run dev:docbase -w @manager/web    # http://localhost:5174/docbase/
```

Beim ersten Aufruf erscheint die Ersteinrichtung. Der dort verlangte Token
steht als `SETUP_TOKEN` in `apps/api/.env`.

## Nützliche Befehle

| Befehl | Zweck |
|---|---|
| `npm run typecheck` | Typen über alle Workspaces prüfen |
| `npm test` | Unit-Tests |
| `npm run build` | Alles bauen, wie in der CI |
| `npm run audit` | Sicherheitsprüfung gegen `security-exceptions.json` |
| `npm run db:generate -w @manager/api` | SQL-Migration aus dem Schema erzeugen |

Nach jeder Änderung an `apps/api/src/db/schema.ts` muss `db:generate` laufen –
die CI prüft das und schlägt sonst fehl.

Den Dokumentenscanner gibt es unter `npm run dev:web` auch einzeln unter
[/scan-harness.html](http://localhost:5173/scan-harness.html) – ohne Anmeldung
und ohne Backend, dafür mit der Navigationsleiste drumherum. Praktisch, um
Kamerabild, Zuschnitt und Seitenstapel anzuschauen, ohne jedes Mal zum Handy zu
greifen. Die Seite wird nicht mitgebaut.

## Dokumentation

* [Konzept](docs/KONZEPT.md) – Architektur, Datenmodell, Funktionen, Roadmap
* [Einrichtung QNAP / Cloudflare / Netlify](docs/SETUP-QNAP.md) – Schritt für Schritt

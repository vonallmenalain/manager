# Manager – Konzept

Haushalts-Administration als PWA. Dokumente, Pendenzen, Einkaufsliste, Notizen und
Finanzen (Zehnten / Fastopfer) für zwei Personen.

Stand: 2026-07-28 · Status: Entwurf zur Freigabe

---

## 1. Ziel und Rahmen

**Problem:** Rechnungen, Post, Verträge und Belege liegen verteilt in Mail-Postfächern,
auf Papier und in Screenshots. Niemand weiss zuverlässig, was noch offen ist.

**Ziel:** Eine App, die auf dem Handy in unter 10 Sekunden ein Dokument aufnimmt,
es durchsuchbar ablegt, klar zeigt wer was wann erledigt hat – und daneben die
täglichen Kleinigkeiten (Einkauf, Notizen) sowie die Zehnten-Abrechnung abdeckt.

**Leitprinzipien:**

1. **Mobile first, Daumen first.** Jede Kernaktion in maximal zwei Taps erreichbar.
2. **Die Daten gehören uns.** Originaldateien liegen als normale Dateien auf dem QNAP,
   in einer lesbaren Ordnerstruktur – auch dann noch nutzbar, wenn die App eines Tages
   nicht mehr läuft.
3. **Der Container ist wegwerfbar.** Alles Wertvolle liegt in gemounteten Volumes,
   nicht im Container. Neu deployen darf nie Daten kosten.
4. **Nichts erzwingen.** OCR, Kategorien und Metadaten sind Vorschläge, keine Pflichtfelder.

**Nicht im ersten Wurf:** Mehrere Haushalte, Rollen/Rechte über "beide sehen alles"
hinaus, Buchhaltung im engeren Sinn, E-Mail-Postfach-Anbindung, Kalender.

---

## 2. Architektur im Überblick

```mermaid
flowchart TB
    subgraph Handy["📱 Handy / Desktop"]
        PWA["PWA – manager.alae.app<br/>installiert, offline-fähig"]
    end

    subgraph Netlify["☁️ Netlify"]
        CDN["Static Hosting<br/>React Build + Service Worker"]
    end

    subgraph CF["☁️ Cloudflare"]
        DNS["DNS alae.app"]
        TUN["Tunnel → manager-api.alae.app"]
    end

    subgraph QNAP["🏠 QNAP (Container Station)"]
        API["manager-api<br/>Fastify + OCR-Worker"]
        WT["Watchtower<br/>Auto-Update"]
        CFD["cloudflared"]
    end

    subgraph Vol["💾 QNAP Volumes (ausserhalb Container)"]
        DB[("SQLite<br/>/manager/data")]
        FILES["Originale + OCR<br/>/manager/storage"]
    end

    PWA -->|"HTML/JS"| CDN
    PWA -->|"API, Cookie-Auth"| TUN
    TUN --> CFD --> API
    API --- DB
    API --- FILES
    GH["GitHub<br/>push auf main"] -->|"Build → GHCR"| WT
    GH -->|"Auto-Deploy"| CDN
    WT -->|"pull + restart"| API
```

**Kurz:** Frontend statisch auf Netlify, Backend als Container zuhause auf dem QNAP,
verbunden über einen Cloudflare Tunnel. Daten liegen in zwei Bind-Mounts auf dem NAS.
Deployment passiert vollständig über `git push`.

---

## 3. Technologie-Entscheide

| Bereich | Wahl | Begründung |
|---|---|---|
| Frontend | React 19 + TypeScript + Vite | Schnell, riesiges Ökosystem, gute PWA-Tooling-Lage |
| UI | Tailwind CSS + Radix Primitives | Mobile-first ohne Design-System-Ballast, barrierefreie Basiskomponenten |
| PWA | `vite-plugin-pwa` (Workbox) | Manifest, Service Worker, Precaching, Share Target aus einer Hand |
| State/Sync | TanStack Query + IndexedDB (eigener kleiner Speicher) | Server-State-Caching, aufbewahrter Stand und Warteschlange für Änderungen ohne eigenes Framework – Dexie wäre für einen Schlüssel-Wert-Speicher mit zwei Einträgen Ballast |
| Backend | Node 22 + Fastify + TypeScript | Eine Sprache über den ganzen Stack, sehr schneller Upload-Pfad (Streams) |
| Datenbank | SQLite (better-sqlite3, WAL) + Drizzle ORM | Für zwei Nutzer ideal: eine Datei, kein Server, trivial zu sichern |
| Volltextsuche | Vereinheitlichte Spalte `search_text` + `LIKE` | FTS5 war geplant, wurde aber nicht gebraucht: Bei zwei Personen und einigen tausend Dokumenten ist `LIKE` schnell genug, und die Vereinheitlichung (Umlaute ausgeschrieben, Akzente entfernt) löst das Problem, an dem FTS5 hier gescheitert wäre – `LIKE` in SQLite kennt nur ASCII-Gross-/Kleinschreibung, `PRÄMIE` fände `Prämie` sonst nicht |
| OCR | Tesseract (deu, fra, eng) | Solides C++-Werkzeug ohne Abhängigkeitskette. OCRmyPDF wurde verworfen: Es zöge Python und Ghostscript nach und blähte das Image um mehrere hundert Megabyte auf – spürbar bei jedem Update über die Hausleitung. Sein Mehrwert wäre ein durchsuchbares PDF; den Text liefert Tesseract genauso, und er landet als .txt neben dem Original |
| PDF-Tools | Poppler (`pdftotext`, `pdftoppm`) | Digital erzeugte PDFs brauchen gar kein OCR |
| Jobs | Job-Tabelle in SQLite + In-Process-Worker | Kein Redis, keine zweite Infrastruktur für ~20 Jobs/Tag |
| Auth | Passwort (argon2id) + HttpOnly-Session-Cookie | Zwei Konten, kein Identity-Provider nötig |

**Warum SQLite und nicht Postgres:** Zwei Nutzer, wenige Schreibzugriffe gleichzeitig.
SQLite bedeutet: ein Container statt zwei, Backup = Dateikopie, kein Verbindungs-Pooling,
keine Passwörter. Wichtig ist nur, dass die DB-Datei auf einem *lokalen* QNAP-Volume liegt
(nicht auf einer NFS/SMB-Freigabe) – das ist mit Container-Station-Bind-Mounts gegeben.
Sollte die App je wachsen, ist der Wechsel dank ORM-Schicht ein überschaubarer Umbau.

---

## 4. Datenablage auf dem QNAP

Zwei getrennte Bind-Mounts, beide ausserhalb des Containers:

```
/share/Container/manager/data/          → DB_DIR   (SQLite + WAL, klein, schnell)
/share/Dokumente/Manager/               → STORAGE_DIR (Originale + Ableitungen, gross)
```

`STORAGE_DIR` darf bewusst auf einer anderen Freigabe oder einem anderen Volume liegen –
dort, wo dein bestehendes Backup (Hybrid Backup Sync / Snapshots) ohnehin schon greift.

**Ordnerstruktur der Ablage – bewusst menschenlesbar:**

```
/share/Dokumente/Manager/
├── 2026/
│   ├── Rechnungen/
│   │   ├── 2026-03-14__Krankenkasse-Praemie-Maerz__a3f9.pdf
│   │   └── 2026-03-14__Krankenkasse-Praemie-Maerz__a3f9.txt   ← OCR-Text
│   ├── Steuererklaerung/
│   └── Unsortiert/                      ← alles frisch Hochgeladene
├── 2025/
├── Notizen/                             ← Bilder und PDFs, die in einer Notiz stehen
│   └── 2026/
│       └── 2026-09-28__Tafel__624d956f.jpg
├── DocBase/                             ← die medizinische Sammlung, gleich aufgebaut
│   ├── 2026/
│   │   ├── Studien/
│   │   ├── Notfall/                     ← Hauptkategorie
│   │   │   ├── Medikamente/             ← Unterkategorie: ein Ordner tiefer
│   │   │   └── 2026-07-02__Ablauf__b2c1.pdf   ← direkt in der Hauptkategorie
│   │   └── Unsortiert/
│   ├── .previews/
│   └── .trash/
├── .previews/                           ← gerasterte PDF-Seiten, jederzeit neu erzeugbar
└── .trash/                              ← 30 Tage Papierkorb, dann echt gelöscht
```

* Dateiname = `Datum__Titel__kurz-ID`. Die 4-stellige ID am Ende macht ihn eindeutig,
  auch wenn zwei Dokumente gleich heissen.
* **Unterkategorien sind ein Ordner tiefer, mehr nicht.** Die Ablage bildet damit
  dieselbe Schachtelung ab wie die App. Ohne diesen Ordner lägen „Notfall › Rezepte" und
  „Alltag › Rezepte" in der Freigabe im selben Haufen, obwohl es in der App zwei
  Schubladen sind. „Unsortiert" bleibt einstufig – ohne Kategorie gibt es auch keine
  Hauptkategorie darüber.
* **`DocBase/` ist ein Unterordner und kein zweites Volume.** Beides wäre möglich; ein
  Unterordner ist beim Backup, beim Zugriff über SMB und in der Rechtevergabe aber schon
  dabei, statt ein zweites Mal eingerichtet werden zu müssen. Innerhalb davon gilt exakt
  dieselbe Struktur samt eigenem `.trash` und `.previews`; die Pfade in der Datenbank sind
  relativ zum jeweiligen Wurzelordner, weshalb jede Ablage-Funktion dieselbe bleibt.
* **`Notizen/` gehört den Dateien in Notizen** (siehe 6.3) – je Sammlung ein eigener
  Ordner, nach Jahr, ohne Kategorien: Eine Beilage wird gezeigt und geöffnet, nicht
  einsortiert. Sie verschwindet mit ihrer Notiz, und was nie in einer gespeicherten Notiz
  ankam, räumt der Server nach einem Tag weg.
* Die Datenbank kennt nur den **relativen Pfad**. Wird der Storage-Ordner verschoben,
  ändert sich nur eine Umgebungsvariable.
* Bei Änderung von Titel/Kategorie/Datum benennt die App die Datei atomar um und
  schreibt den neuen Pfad in die DB – die Ablage bleibt dauerhaft aufgeräumt.
* Ableitungen (OCR-Text, durchsuchbares PDF, Thumbnail) liegen neben dem Original.
* **Deduplizierung:** SHA-256 jeder Datei wird gespeichert. Beim Upload eines Duplikats
  fragt die App nach, statt still ein zweites Exemplar anzulegen.

---

## 5. Datenmodell

```mermaid
erDiagram
    USER ||--o{ DOCUMENT : "hochgeladen"
    USER ||--o{ DOCUMENT : "zugewiesen"
    CATEGORY ||--o{ DOCUMENT : ""
    DOCUMENT ||--o{ DOCUMENT_TAG : ""
    TAG ||--o{ DOCUMENT_TAG : ""
    DOCUMENT ||--o{ ACTIVITY : ""
    DOCUMENT ||--o{ JOB : "OCR"
    USER ||--o{ INCOME_ENTRY : ""
    FINANCE_YEAR ||--o{ INCOME_ENTRY : ""
    FINANCE_YEAR ||--o{ DONATION : ""
    USER ||--o{ UTILITY_BILL : "erfasst"
    DOCUMENT ||--o| UTILITY_BILL : "Beleg"
    MORTGAGE_LOAN ||--o{ MORTGAGE_INTEREST : "Zinsen je Quartal"
    USER ||--o{ MORTGAGE_AMORTIZATION : "erfasst"
```

**Kerntabellen**

* `users` – id, name, email, password_hash, avatar_color, created_at
* `documents` – id, title, storage_path, mime, size_bytes, sha256, **uploaded_by**,
  **uploaded_at**, doc_date, category_id, **assigned_to**, **status**, due_date,
  amount_chf, vendor, ocr_status, ocr_text, notes, deleted_at, **bereich**
* `documents.bereich` / `categories.bereich` / `notes.bereich` – `manager` (der Haushalt)
  oder `docbase` (die medizinische Sammlung, siehe 6.1a). Die einzige Trennlinie zwischen
  den beiden Apps: Jede Liste filtert zuerst danach, und ohne Angabe gilt der Haushalt –
  eine Abfrage, die den Bereich vergisst, zeigt nichts aus der DocBase statt alles aus beiden.
  Texterkennung, Vorschau und Papierkorb bleiben ein einziger Mechanismus
* `categories` – id, name, icon, sort_order (Steuererklärung, Kinder, Rechnungen,
  Wichtige Dokumente, Sonstiges). „Unsortiert" steht bewusst nicht darin: Das ist das
  Fehlen einer Zuordnung und damit der Zustand jedes frisch hochgeladenen Dokuments –
  als eigene Zeile gäbe es zwei Arten, dasselbe zu sagen. Die Tabelle ist die Wahrheit,
  nicht mehr eine Liste im Code: `seedCategories` legt die fünf oben nur an, solange
  keine einzige Kategorie da ist. Früher wurde bei jedem Start abgeglichen und entfernt,
  was nicht im Code stand – seit sich Kategorien in der App anlegen und löschen lassen,
  überlebte eine selbst angelegte den nächsten Neustart sonst nicht, und eine gelöschte
  käme zurück. Der Bereich (`manager` / `docbase`) gehört zum Namen: Eindeutig ist er je
  Bereich, nicht global – „Sonstiges" gibt es in beiden Sammlungen, und das sind zwei
  verschiedene Schubladen.
* `categories.parent_id` – die Hauptkategorie, unter der eine Kategorie steht; `NULL`
  bei einer Hauptkategorie selbst. **Genau zwei Ebenen.** Eine dritte beantwortet keine
  Frage mehr, die sich beim Ablegen stellt, kostet aber überall etwas: in der Auswahl auf
  dem Handy, im Filter und in der Überlegung „wo lege ich das jetzt ab". Eine
  Unterkategorie ist keine eigene Art von Zeile, sondern eine gewöhnliche Kategorie mit
  Elternteil – Dokumente hängen deshalb an Haupt- wie Unterkategorien gleichermassen:
  „gehört zu Notfall, aber in keine der Unterschubladen" muss es geben. Beim Filtern
  steht eine Hauptkategorie für alles darunter; beim Löschen nimmt sie ihre
  Unterkategorien mit (`on delete cascade`), und die Dokumente werden unsortiert.
  Eindeutig ist ein Name je Bereich **und** Elternteil: „Medikamente" darf unter
  „Notfall" wie unter „Alltag" stehen.
* `tags`, `document_tags` – freie Verschlagwortung neben den Kategorien
* `documents.search_text` – Titel, Absender, Notiz und OCR-Text in einer vereinheitlichten
  Spalte; dieselbe Aufbereitung nutzen auch `notes.search_text` und die Einkaufsliste
* `activity` – wer hat wann was gemacht (upload, status_change, assign, edit, delete).
  Erfüllt direkt die Anforderung "wer hat wann was hochgeladen" und gibt dem
  Dokument-Detail eine kleine Verlaufsspur.
* `jobs` – OCR-Warteschlange: id, document_id, type, state, attempts, error, timestamps
* `shopping_items` – Einkaufsliste; `shopping_memory` – die gelernte Zuordnung
  Artikel → Abteilung, bewusst getrennt, damit „Aufräumen" sie nicht mitlöscht
* `shopping_sections` – die Abteilungen des Ladens mit ihrer Reihenfolge (`sort_order`).
  Eintrag und Gedächtnis zeigen mit `section_id` darauf: Eine umbenannte Abteilung
  bleibt dieselbe, samt allem, was darin liegt
* `notes` – Notizen mit Art (Text oder Checkliste), Sichtbarkeit (`shared`), Farbe,
  Platz in der eigenen Reihenfolge (`sort_order`), Löschzeitpunkt (`deleted_at`),
  Anheftung und eigener Suchspalte. Die Sichtbarkeit ist nur im Haushalt eine Wahl: In
  der DocBase steht `shared` immer auf `true` – die Sammlung gehört allen, die sie öffnen
  dürfen (siehe 6.1a)
* `notes.body_rich` – die Formatierung des Textes (Fett, Kursiv, Farben, Grössen,
  Aufzählungen) als JSON, `null` für reinen Text. Sie steht **neben** `body`, nicht darin:
  `body` bleibt lesbarer Text, den Suche, Vorschau und eine ältere App unverändert lesen.
  Abgelegt wird sie nur, wenn ihr Klartext Zeichen für Zeichen `body` entspricht (siehe 6.3)
* `note_files` – die Bilder und PDFs, die in Notizen stehen: Name, Typ, Grösse, Pfad in
  der Ablage, wer sie hochgeladen hat und – sobald die Notiz gespeichert ist – zu welcher
  Notiz sie gehören (`note_id`, `set null`). Im Text der Notiz steht nur ihre Kennung
  (siehe 6.3). Eigene Zeilen statt Dokumenten, weil eine Beilage keine Kategorie, keinen
  Status und keine Texterkennung braucht – und in der Ablage nicht zwischen der Post
  auftauchen soll
* `notes.bereich` / `notes.category_id` – wie bei den Dokumenten: `manager` oder
  `docbase`, und in der DocBase dazu die Schublade. Dieselbe Spalte, dieselbe Wirkung –
  eine Notiz des Haushalts taucht nie in der Sammlung auf und umgekehrt. Die Kategorie
  fragt nur die DocBase ab; dort steht die Notiz zwischen den Dokumenten und muss deshalb
  demselben Filter folgen wie sie, samt Unterkategorien. Eine Kategorie aus dem anderen
  Bereich wird beim Speichern verworfen: Sie wäre über keinen Filter mehr erreichbar
* `tax_entries` – die Steuern je Steuerjahr, eine Zeile je Betrag mit Bezeichnung
  („Bundessteuer", „Staats- und Gemeindesteuer") und Reihenfolge. Verrechenbar ist ein
  Zehntel ihrer Summe. Löst `finance_years` ab, das genau einen Betrag je Jahr kannte
* `income_entries` – Einnahmen je Person und Monat, plus benannte Zusatzeinnahmen
* `donations` – Zehnten, Fastopfer und weitere Spenden mit Datum, den abgerechneten
  Monaten (`covers_months`, z. B. `3,4,5`) und – beim Zehnten – dem damit verrechneten
  Steuerguthaben
* `donation_tax_credits` – aus welchem Steuerjahr das verrechnete Guthaben einer Zahlung
  stammt, eine Zeile je Zahlung und Steuerjahr. Anders als die Monate eine eigene Tabelle:
  Hier wird über alle Zahlungen aller Jahre zusammengezählt, was aus einem Steuerjahr schon
  verrechnet ist. Eine gelöschte Zahlung nimmt ihre Zeilen mit (`cascade`) und gibt das
  Guthaben damit wieder frei
* `health_insurance_entries` – die Kosten der Krankenkasse je Jahr, gebaut wie
  `tax_entries`: eine Zeile je Betrag („Prämien", „Franchise"), verrechenbar ist ein Zehntel
  ihrer Summe. Dazu `donations.health_insurance_applied_cents` und
  `donation_health_insurance_credits` (aus welchem Jahr der Krankenkasse, wie
  `donation_tax_credits`). Eigene Tabellen statt einer Spalte „Art" bei den Steuern: So
  bleiben die Steuern samt der Antwort, die die App auf den Telefonen liest, wie sie sind,
  und die Migration legt nur Neues an
* `pillar3a_entries` – die Einzahlungen in die Säule 3a je Jahr, gebaut wie die
  Krankenkasse und aus demselben Grund in eigenen Tabellen: dazu
  `donations.pillar3a_applied_cents` und `donation_pillar3a_credits`
* `utility_bills` – eine Zeile je Rechnung der Energie- und Wasserversorgung: Art
  (`abrechnung` oder `akonto`), Nummer, Datum, Periode, Zwischentotal, Akontoabzug,
  Rechnungsbetrag und MWST. Die **Sparten** liegen als JSON in einer Spalte: je Eintrag
  Total, Zählerablesungen, Positionen, Messpunkt und – beim Strom – die drei Kostenblöcke.
  Eine Wasserrechnung trägt drei solche Einträge. Eigene Tabellen dafür wären
  Verknüpfungen ohne Nutzen: Es sind eine Handvoll Werte, die nur zusammen mit ihrer
  Rechnung gelesen werden. `document_id` zeigt auf das abgelegte PDF (`set null`: Wer ein
  Dokument entfernt, wollte die Datei loswerden, nicht die Auswertung). Die
  Rechnungsnummer ist eindeutig – beim Import ist ein zweiter Anlauf mit derselben Datei
  der Normalfall. Kennzahlen (Verbrauch, Ø Preis, Trend) werden **nicht** gespeichert,
  sondern bei jeder Abfrage gerechnet – gespeicherte Zwischenergebnisse wären beim ersten
  Nachdenken über den Preis pro Einheit veraltet, ohne dass es jemand merkt
* `mortgage_settings` – die Grunddaten der Hypothek, genau eine Zeile: Liegenschaftswert,
  Hypothek total und 1. Hypothek (daraus die zu amortisierende 2. Hypothek), Amortisation
  pro Jahr, der Übertrag aus der eigenen Tabelle samt Stichtag und der SARON, mit dem die
  SARON-Hypotheken gerechnet werden. Das Total steht fest und wird **nicht** aus den
  Hypotheken summiert: Wer direkt amortisiert, sähe die Hypothek kleiner werden, und die
  Amortisation zählte doppelt
* `mortgage_loans` – je Vertrag eine Zeile: Bezeichnung, Art (`fest` oder `saron`),
  Betrag, Zinssatz bzw. Marge, Beginn und „Laufzeit bis". Abgelaufene bleiben stehen – an
  ihnen hängen die Zinsen der Quartale, in denen sie liefen
* `mortgage_interest` – die bezahlten Zinsen, eine Zeile je Hypothek und Quartal
  (Schlüssel aus beidem). Gespeichert wird je Quartal als Ganzes. `cascade`: Eine gelöschte
  Hypothek nimmt ihre Zinsen mit – das Fenster sagt vorher, wie viele es sind
* `mortgage_amortizations` – die Amortisation, eine Zeile je Tranche, mit Zahltag und dem
  Jahr, für das sie zählt (nicht zwingend das des Zahltags)
* `putzhilfe_arbeitgeber` – genau eine Zeile (`id = 'haushalt'`): Name, Adresse und
  Abrechnungsnummer bei der Ausgleichskasse
* `putzhilfe_angestellte` – je Putzhilfe eine Zeile mit Personalien, AHV-Nummer, Ausweis,
  IBAN, Ferienwochen, NBU und den Angaben für den Vertrag. Die **Lohnsätze** liegen als
  JSON darin (gültig ab, Betrag ohne Ferien) – eine Lohnerhöhung ist ein neuer
  Eintrag, die alten Monate rechnen weiter mit dem alten Satz. `vertrag_document_id`
  zeigt auf den zuletzt abgelegten Vertrag (`set null`). Löschen geht nur, solange kein
  Monat abgeschlossen ist
* `putzhilfe_saetze` – die Sätze der AKB je Jahr (Schlüssel: Jahr), in Tausendstelprozent
  und Rappen
* `putzhilfe_einsaetze` – je Einsatz Datum, Minuten, Art (`arbeit`, `ausfall`, `krank`),
  Spesen und Bemerkung. `cascade` auf die Person
* `putzhilfe_abschluesse` – je Person und Monat höchstens ein Abschluss mit der
  Abrechnung als JSON, der Auszahlung, dem Zahldatum und dem abgelegten PDF (`set null`).
  Ohne `cascade`: Ein abgerechneter Lohn verschwindet nicht mit einem Klick
* `putzhilfe_jahre` – je Jahr Datum der Lohnmeldung, Betrag und Zahldatum der AKB-Rechnung
  und die zuletzt abgelegte Jahresabrechnung
* `sessions` – angemeldete Geräte
* `widget_geraete` – je verbundenem Telefon der Widget-App: Konto, Name des Geräts, Hash
  des Schlüssels, verbunden am, zuletzt gesehen (siehe 8.3)
* `ki_gespraeche` – je Konto und Bereich höchstens ein Gespräch mit dem KI Assistenten: was
  die App zeigt und was das Modell bei der nächsten Frage wieder sieht
* `ki_aktionen` – die Karten eines Gesprächs: Auftrag, Zustand und die Aufrufe, die ihn
  wieder aufheben. `cascade` auf das Gespräch
* `ki_dateien` – im Gespräch hochgeladene Dateien; das Original liegt bis zum Ablegen
  unter `.ki` in der Ablage seines Bereichs
* `ki_verbrauch` – Kosten je Monat in Mikro-Dollar, für das Monatslimit
* `ki_einstellungen` – genau eine Zeile: der verschlüsselte Zugang zum Anbieter und
  weshalb die KI zuletzt nicht verfügbar war

**Dokument-Status:** `pendent` → `erledigt` → `archiviert`. Bewusst nur drei, mit
`pendent` als Standard – was ankommt, liegt an.

Ursprünglich waren es vier: `offen` und `in_arbeit` standen am Anfang. Das waren zwei
Namen für dasselbe. Beim Ablegen ist es dieselbe Handbewegung, in der Liste dieselbe
Zeile, und die Frage „ist das schon in Arbeit?" beantwortet für ein Stück Post niemand
zuverlässig. Seit beides `pendent` heisst, heisst der Zustand auch gleich wie der Filter
und die Kachel auf dem Startbildschirm – die Übersetzung dazwischen fällt weg.

---

## 6. Funktionen im Detail

### 6.0 Startbildschirm und Konto

**Der Startbildschirm ist eine Übersicht, kein Arbeitsplatz.** Jede Kachel beantwortet eine
Frage in zwei, drei Zeilen und führt beim Antippen dorthin, wo man damit weiterarbeitet –
die ganze Kachel, nicht ein „Alle ansehen" in der Ecke. Technisch ist der Titel der
Verweis und legt sich mit `::after` über die Kachel: ein echter Link mit Ziel in der
Statusleiste, kein `onClick` auf einem Kasten. Zeilen mit eigenem Ziel – eine angeheftete
Notiz – heben sich mit `z-10` darüber und behalten ihres. Die Kopfzeile liegt deshalb auf
`z-20`: Sonst stünden diese Zeilen im aufgeklappten Profilmenü.

Vier Kacheln stehen zur Wahl: **Pendente Dokumente** (die nächsten vier, Fristen zuerst),
**Zehnter** (offener Betrag und die Monate dazu), **Einkaufsliste** (was noch fehlt) und
**Angeheftete Notizen** (nur die Titel, jeder öffnet seine Notiz über `?notiz=<id>`).
Welche erscheinen und in welcher Reihenfolge, stellt der Stift beim Gruss ein – Häkchen
und zwei Pfeile, gespeichert im `localStorage` am Gerät. Was den einen morgens
interessiert, ist für den anderen Rauschen; und keine Kachel zeigt mehr als vier Zeilen,
sonst wäre es keine Übersicht.

**Das Konto steckt hinter dem Kreis** mit dem Anfangsbuchstaben, oben links: die eigene
Adresse und das Abmelden. Vorher stand daneben „Angemeldet" – eine Zeile, die nichts sagt,
was man nicht schon sieht – und ein Knopf zum Abmelden, den man täglich sah und selten
brauchte.

**Verwalter des Haushalts** sind die Konten, die in `ADMIN_EMAILS` im geteilten Paket
stehen. Es gibt keine Rollentabelle: Es sind die beiden, die die App betreiben, und das
ändert sich nicht im Wochentakt – kommt jemand dazu, ist es eine Zeile in dieser Liste.
Verwalter heisst nicht „sieht mehr" – Dokumente, Notizen und Finanzen gehören dem Haushalt
gemeinsam. Es heisst: darf **Mitglieder anlegen**, darf **Kategorien umbenennen und
löschen**, und sieht im Kontomenü, **ob der Server erreichbar ist** (ohne Versionsnummer –
die beantwortet keine Frage, die man sich am Handy stellt). Alles davon steckt im
Kontomenü und nicht mehr als Kachel auf dem Startbildschirm: Das ist Betrieb, nicht
Haushalt.

**Kategorien** stehen ebenfalls dort, aber für alle: Anlegen darf jeder, löschen und
umbenennen nur der Verwalter. Die Grenze verläuft dort, weil beides ungleich schwer wiegt.
Eine Kategorie dazu ist ein Eintrag mehr in einer Auswahl; eine weg ist ein Ordner weniger
auf dem NAS und ein Dutzend Dokumente, die plötzlich unsortiert dastehen. Anlegen geht
deshalb auch von überall dort, wo eine Kategorie ausgewählt wird – im Dokument, im
Seitenstapel beim Scannen und im Filter der Dokumentenliste. Der Grund ist immer derselbe:
Dass die passende Schublade fehlt, merkt man genau in dem Moment, in dem man ablegen will,
und bis dorthin zurückzufinden kostet mehr als das Dokument wert ist – es bliebe
unsortiert liegen.

Die Prüfung steht im Server (`requireAdmin`), nicht nur in der Oberfläche. Ein
ausgeblendeter Knopf ist keine Sperre – die Adresse der Route steht in jedem
Netzwerk-Reiter. Das Frontend liest `isAdmin` aus dem Nutzerprofil, das der Server aus der
Adresse ableitet; so kennt die Regel nur eine Stelle.

### 6.1 Dokumente

**Erfassen – fünf Wege, alle schnell:**

| Weg | Plattform | Beschreibung |
|---|---|---|
| Teilen-Menü | Android | PDF aus Gmail/Outlook → Teilen → "Manager" → "Dokumente". Web Share Target. |
| Kurzbefehl | iOS | Teilen → Kurzbefehl "An Manager", lädt direkt via API hoch (siehe 8.2) |
| Dokument scannen | beide | In-App: Foto → automatischer Randbeschnitt, Entzerrung, Kontrast → PDF |
| Foto aufnehmen | beide | Kamera-App des Systems, mit allen Modi die sie mitbringt |
| Datei/Screenshot | beide | Normaler Datei-Picker, Mehrfachauswahl möglich |

Nach dem Upload landet das Dokument sofort in der Liste – der Nutzer wartet **nie** auf OCR.
Die Verarbeitung läuft im Hintergrund, der Status wird live nachgeführt.

**Der Dokumentenmodus** (`apps/web/src/lib/scan/`) ist der Unterschied zwischen Foto und
Scan. Der Auslöser holt über `ImageCapture.takePhoto()` ein Standbild in der vollen
Auflösung des Sensors – der Videostrom der Live-Vorschau hätte selten mehr als 1920
Zeilen, und davon bliebe bei einer A4-Seite, die zwei Drittel des Suchers füllt, keine
150 dpi für die Texterkennung. Kann ein Gerät das nicht, wird das Bild aus dem Live-Strom
genommen und in dieser Sitzung nicht mehr nachgefragt. Darin wird die Seite gesucht
(Otsu-Schwelle, zusammenhängende Fläche um die Bildmitte, konvexe Hülle auf vier Ecken
zurückgeführt), zur Kontrolle angezeigt und von Hand nachziehbar. Danach wird perspektivisch entzerrt und – der Schritt,
der am meisten ausmacht – der Helligkeitsverlauf herausgerechnet: Jeder Bildpunkt wird
durch die geschätzte Papierhelligkeit an seiner Stelle geteilt, womit der Schatten des
eigenen Kopfes verschwindet. Zur Wahl stehen Graustufen (die Vorauswahl – was hier
eingescannt wird, ist fast immer schwarz auf weiss) und Farbe. Gerechnet wird ohne
Bildverarbeitungs-Bibliothek; OpenCV.js wöge ein Vielfaches der ganzen App.

**Die vier Ecken müssen erreichbar bleiben**, sonst ist die Kontrolle keine. Drei Dinge
sorgen dafür. Erstens werden erkannte Ecken ins Bild geholt: Bei einem Blatt, das über den
Sucher hinausragte, rechnet die Erkennung die abgeschnittene Ecke dorthin zurück, wo das
Papier sie hätte – neben das Foto, wo kein Griff mehr zu sehen und keiner zu treffen ist.
Zweitens liegt zwischen Foto und Bildschirmrand ein Rahmen, breiter als ein Griff: Eine
Ecke auf der Bildkante bekommt ihren Kreis noch vollständig gezeichnet, statt halb im
Nichts zu enden. Drittens nimmt die ganze Fläche die Berührung an und wählt die Ecke, die
am nächsten liegt (bis 44 Punkte Abstand) – angefasst wird eine Randecke also mit einem
Tippen weiter innen, weg von der Kante, an der ein Mobiltelefon die Bewegung lieber selbst
als Wischen vom Rand auswertet. Der Abstand zum Griff bleibt beim Ziehen erhalten, damit
die Ecke nicht unter den Finger springt.

**Mehrere Seiten** landen zuerst in einem Stapel statt sofort in der Ablage. Jede
übernommene Seite führt dorthin zurück; von dort geht es über „Weitere Seite" mit einer
frisch geöffneten Kamera weiter, und Seiten lassen sich umsortieren, **um eine
Vierteldrehung drehen** und entfernen. Das Drehen gibt es, weil in einem mehrseitigen
Brief gern eine einzelne Seite quer liegt – eine Tabelle, ein Plan –, und ein Stapel, in
dem eine Seite auf der Seite steht, später niemand mehr gerade rückt. Gedreht wird das
Bild selbst und nicht bloss seine Anzeige: Was in die PDF wandert, ist genau diese Datei,
und ein Vermerk „bitte gedreht lesen" überlebt den Weg dorthin nicht. Die Vorschau im
Stapel zeigt die Seite deshalb in ihren echten Verhältnissen (`object-contain`) – sonst
sähe man gar nicht, welche gedreht gehört. Erst "Ablegen" schreibt sie in ein Dokument – ab zwei Seiten als PDF (die
JPEGs wandern unverändert hinein, `DCTDecode`), bei einer einzelnen bleibt es beim Bild.
Für die Texterkennung ändert sich dadurch nichts: Ein PDF ohne Textebene rastert der
Server ohnehin und schickt es durch Tesseract.

**Die Kamera lässt sich aussuchen.** Ein heutiges Telefon hat hinten drei Linsen, und
welche läuft, entschied bisher das System – gern mitten im Zielen um, sobald man dem Blatt
näher kommt. Das Bild springt dann in Ausschnitt und Schärfe, und die Randerkennung sucht
die Ecken auf einmal woanders. Über dem Auslöser steht deshalb eine Reihe: „Automatisch"
(der Standard, und auf einem Gerät mit einer Kamera das Einzige – dann bleibt die Reihe
ganz weg) und daneben jede Kamera einzeln. Angefordert wird sie mit `deviceId: { exact }`;
ein Wunsch (`ideal`) liesse das Gerät weiter selbst entscheiden und wäre keine Wahl. Die
Namen kommen von `enumerateDevices`, aber erst nachdem die Kamera läuft – vorher gibt der
Browser keine heraus, und man hätte eine Auswahl aus „Kamera 1, 2, 3". Die Wahl merkt sich
das Gerät (`localStorage`), nicht das Konto: Welche Linse die richtige ist, sagt das
Telefon in der Hand. Gibt es sie beim nächsten Mal nicht mehr, fällt der Scanner auf
Automatik zurück, statt mit einer Fehlermeldung stehen zu bleiben.

**Foto aufnehmen** ist der zweite Weg – seit Neuestem mit `capture='environment'`, also
mit sofort geöffneter Rückkamera. Ohne das Attribut erschien erst die Auswahl des Systems:
dieselbe, die auch „Datei wählen" zeigt, womit zwei Einträge im Menü dasselbe taten. Der
Zweck ist auch ein anderer als beim Scanner – nicht das Blatt Papier, sondern die
Kinderzeichnung, das Zeugnis an der Wand, alles, was man ablegen will, ohne es
zurechtzuschneiden. Auch diese Fotos gehen in den Stapel, werden dort aber nicht
nachbearbeitet – nur gedreht (EXIF) und verkleinert. Den alten Weg ohne `capture` gibt es
weiterhin, aber nur noch als Rückweg aus dem Scanner: Läuft die Kamera dort nicht, führt
die Auswahl des Systems zur Kamera-App samt ihrem eigenen Dokumentenmodus – und um ein
Blatt Papier geht es in dem Moment ja gerade.

**Erfasst wird im Stapel, nicht danach**: Unter dem Titel stehen dieselben drei
Auswahlfelder wie oben in der Detailansicht – Kategorie · Zuständig (samt „Beide") ·
Status – und sie gehen mit dem Upload mit, als Formularfelder vor der Datei. Wer die Post
gerade in der Hand hatte, weiss in diesem Moment, wohin sie gehört und wen sie angeht;
danach hiesse es, das Dokument in der Liste wiederzufinden und dreimal auszuwählen – und
dann bleibt es liegen. Alles davon ist freiwillig: Ohne Angabe liegt das Dokument
unsortiert, für beide und pendent in der Ablage, wie bisher. Eine Kategorie, die es nicht
mehr gibt, verwirft der Server still – ein abgewiesener Upload wäre die schlechtere
Antwort, wenn die Datei schon übertragen ist. Ist eine Kategorie gewählt, wandert die Datei
gleich in deren Ordner statt später beim ersten Bearbeiten. Datum, Fälligkeit und Betrag
bleiben der Detailansicht: Sie stehen meist im Dokument selbst und werden dort abgelesen.

**Datei wählen – erst ansehen, dann hochladen.** Gewählte Dateien gingen lange ohne
Zwischenschritt in die Ablage, mit dem Dateinamen als Titel, unsortiert und pendent. Jetzt
kommt vor jeder Datei ein Fenster (`HochladenDialog`), das zeigt, wie sie abgelegt wird:
Titel (aus dem Dateinamen vorgeschlagen), Kategorie, Zuständig, Status, Fällig und Notiz –
dieselben Felder wie nach dem Teilen (`AblageFelder`, abgelegt über `lib/ablegen.ts`). Wer
nichts ändern will, lädt mit einem Klick hoch; bei fünf PDFs erscheinen fünf Fenster
nacheinander („2 von 5"), jedes wieder mit den Vorgaben, denn fünf gleichzeitig gewählte
Dateien sind oft fünf verschiedene Dinge. „Überspringen" lässt eine Datei aus, „Abbrechen"
den Rest (mit Rückfrage, wenn noch mehr als eine übrig ist). Liegt eine Datei schon in der
Ablage, sagt das Fenster es und bietet „Trotzdem hochladen" an. Am Rechner steht der Cursor
gleich im markierten Titel: Tippen ersetzt ihn, Enter lädt hoch. Auf dem Handy nicht – dort
schöbe die Tastatur den Knopf aus dem Bild. In der DocBase stehen nur Titel, Kategorie und
Notiz im Fenster.

**Suchen:** Ein Suchfeld über allem. Sucht gleichzeitig in Titel, Absender, Notizen und
OCR-Volltext, mit Treffer-Hervorhebung im Textausschnitt.

**Filtern** steckt hinter einem Knopf oben rechts, wo vorher die Anzahl der Einträge
stand – eine Zahl, die man abzählen kann und die nichts entscheidet. Dahinter Häkchen für
Status, Zuständigkeit (samt „Beide" für das Fehlen einer Zuordnung) und Kategorie – dort
auch „Neue Kategorie", denn das ist die Liste, in der man merkt, dass eine fehlt: Sie
steht vollständig vor einem. Die neue wird gleich angehakt, sonst wäre der Griff
folgenlos. Dazu ein Zeitraum fürs Hochladedatum. Innerhalb einer Gruppe gilt „oder", zwischen den Gruppen
„und": Wer zwei Personen anhakt, will beide sehen – wer zusätzlich eine Kategorie wählt,
davon nur diese. Die Zahl am Knopf sagt, wie viele Häkchen gesetzt sind; ein Filter, den
man nicht sieht, muss sich bemerkbar machen, sonst sucht man ein Dokument, das die Liste
aus gutem Grund nicht zeigt.

Vorher stand dort eine Reihe von Chips (Pendent, jede Person, jede Kategorie). Sie lief
waagrecht aus dem Bild und liess immer nur eines davon gelten.

**„Nichts gefunden" sagt, was der Filter zurückhält.** Bleibt die Liste leer, obwohl
Filter gesetzt sind, läuft dieselbe Suche ein zweites Mal ohne sie; was dabei
herauskommt, steht unter dem Kasten, samt Knopf zum Zurücksetzen. Der Grund ist der
Filter von vorgestern: Man sucht eine Rechnung, bekommt nichts und schaut in dem Moment
nicht auf die Zahl am Filterknopf. Die zurückgehaltenen Treffer zu zeigen beantwortet die
Frage sofort, statt sie erst zu stellen. Die zweite Abfrage läuft nur in genau diesem
Fall – solange etwas zu sehen ist, wäre sie bei jedem Tastendruck Last ohne Nutzen. Der
Bereich bleibt dabei stehen: Er ist kein Filter, sondern die Sammlung, in der man sich
befindet – fiele er weg, zeigte der Haushalt Dokumente der DocBase.

**Die Filter bleiben am Gerät stehen** (`localStorage`): Wer die Liste auf
„Steuererklärung" eingestellt hat, kommt am nächsten Tag dorthin zurück, wo er aufgehört
hat. Beim Lesen wird geprüft, was noch gilt – ein gespeicherter Status, den es nicht mehr
gibt, fliegt weg, statt eine leere Liste ohne erkennbaren Grund zu erzeugen. Die Suche
bleibt bewusst nicht stehen: Ein Suchbegriff von gestern beantwortet die Frage von heute
nicht.

**Nachträglich zuschneiden.** Im Bearbeitungsmodus – hinter dem Bleistift – steht unter
der Vorschau „Zuschneiden": Ecken ziehen, Ausschnitt verschieben, speichern. Gedacht für
alles, was nicht über den Scanner kam und deshalb keinen Beschnitt hatte: ein Foto vom
Zeugnis an der Wand, ein weitergeleitetes Bild, ein Blatt, bei dem man den Rand erst in
der Vorschau bemerkt. Bisher blieb dafür nur „nochmals aufnehmen" – und bei einem Bild,
das man nicht mehr hat, gar nichts.

*Geschnitten wird im Browser*, nicht auf dem Server: Das Bild liegt dort ohnehin schon,
das Ziehen mit dem Finger braucht keine Verbindung, und erst das Ergebnis geht zurück
(`PUT /api/documents/:id/datei`). Ein Server, der schneidet, bräuchte eine Bildbibliothek
im Image – für eine Handbewegung, die der Browser seit jeher kann.

*Ersetzt wird die Datei*, es entsteht kein zweites Dokument: Ein zugeschnittenes Blatt ist
dasselbe Blatt, und zwei Zeilen in der Liste – einmal schief, einmal gerade – wären genau
die Unordnung, die das Zuschneiden beseitigen soll. Der Preis ist, dass das Original weg
ist; deshalb die Rückfrage davor. Der erkannte Text wird verworfen und neu gelesen: Er
gehörte zum alten Bild, und abgeschnittene Zeilen stünden sonst weiter in der Suche.

*Bei einem PDF* gilt derselbe Ausschnitt für alle Seiten, und das Ergebnis ist ein PDF aus
Bildern – zugeschnitten werden kann nur, was als Bild vorliegt, also die gerasterten
Seiten. Das steht im Fenster auch so da. Reicht die Vorschau nicht bis zur letzten Seite
(bei mehr als 25), erscheint der Knopf gar nicht erst: Ein Beschnitt, der still die
Seiten 26 bis 30 verlöre, wäre schlimmer als keiner.

*Die Bildfläche wird ausgerechnet, nicht dem Browser überlassen.* Die erste Fassung gab
dem Bild `max-height: 100%` – eine Angabe, die an der Höhe des Elternteils hängt, die
dieses aber erst vom Bild bekommt. Diesen Zirkelschluss löst der Browser auf, indem er
die Begrenzung fallen lässt: Ein hochauflösendes Foto stand danach in voller Grösse da,
ragte unten aus dem Fenster heraus – ohne dass sich scrollen liess – und legte sich
mitsamt seiner Bedienfläche über die Knöpfe darunter, die daraufhin nicht mehr
anklickbar waren. Jetzt rechnet `fitInside` aus, wo das Bild zu liegen kommt; Anzeige,
Bedienfläche und Beschnitt bekommen damit dieselben Masse. Kopf- und Fusszeile liegen
zusätzlich in einer eigenen Ebene (`z-10`) mit eigenem Hintergrund: Absolut positionierte
Kinder – und die Abdunklung ausserhalb des Ausschnitts ist eines – werden sonst über
gewöhnlichen Geschwistern gezeichnet, ganz gleich in welcher Reihenfolge sie im Dokument
stehen.

*Angefasst wird in Bildschirmpunkten, gerechnet in Anteilen.* Wie nah ein Finger an einem
Griff ist, ist eine Frage in Punkten: Ein hochkantes Bild ist doppelt so hoch wie breit,
derselbe Anteil bedeutet auf den beiden Achsen also Verschiedenes. Solange in Anteilen
gemessen wurde, liessen sich die Griffe „mal treffen und mal nicht". Dazu acht Griffe
statt vier – die vier Kanten sind keine Zierde, „unten die Fusszeile weg" ist der
häufigste Beschnitt überhaupt und mit blossen Ecken aus zwei Bewegungen
zusammenzusetzen –, ein Greifradius von 44 Punkten, ein Rand von 28 Punkten um das Bild,
auf dem die äussere Hälfte der Randgriffe liegt, und die Regel, dass jeder Griff auf die
Fläche etwas bewirkt: nah an einem Griff dieser, innerhalb des Ausschnitts verschieben,
sonst der nächstgelegene Griff. Ein Tippen, das gar nichts tut, fühlt sich kaputt an –
und ein Knopf, der sich nicht drücken lässt, sagt nicht warum: „Speichern" ist deshalb
immer anklickbar und erklärt gegebenenfalls, dass noch kein Ausschnitt gewählt ist.

*Gelesen wird der Blob, nicht seine Adresse.* Das Bild liegt zum Anzeigen als
blob:-Adresse vor – die Bytes daraus per `fetch()` zurückzuholen scheitert aber an der
Sicherheitsrichtlinie der Seite: `connect-src` erlaubt nur die eigene Herkunft und die
API, und der Browser meldet dazu bloss „Failed to fetch". Angezeigt werden darf die
Adresse trotzdem, dafür steht `blob:` unter `img-src` – deshalb sah man das Bild und
scheiterte erst beim Speichern. Die Richtlinie dafür zu öffnen wäre die falsche Richtung
gewesen: Die Daten lagen längst im Speicher, geholt wurden sie ein zweites Mal. Die Hooks
in `lib/documents.ts` geben deshalb neben der Adresse auch den Blob heraus, und das
Zuschneiden nimmt diesen.

Geprüft wird das nicht nur in der Rechnung (`crop.test.ts`), sondern im Browser:
`crop-harness.html` öffnet das Fenster mit einem im Canvas erzeugten Bild beliebiger
Auflösung. Die drei Eigenschaften, an denen die erste Fassung scheiterte – passt das Bild
ins Fenster, lassen sich die Griffe treffen, sind die Knöpfe das oberste Element an ihrer
Stelle –, zeigen sich nur dort.

**Ansichten:** Startbildschirm (Kachel „Pendent" mit den nächsten Fristen) · Liste/Suche ·
Dokument-Detail (Vorschau, Metadaten, Verlauf, Teilen, Download).

**Der Papierkorb ist kein eigener Bildschirm**, sondern eine Einstellung dieser Liste:
`Ausblenden` (Standard) · `Mit anzeigen` · `Nur Gelöschte`. So gelten Suche und Filter
auch dort, und man muss nicht wissen, wo der Papierkorb steht – er steht, wo die
Dokumente stehen. Gelöschte Zeilen tragen ihren Vermerk und einen durchgestrichenen
Titel; im Dokument selbst steht, seit wann es im Papierkorb liegt, samt Knopf zum
**Wiederherstellen**. Ändern lässt sich dort nichts: erst zurückholen, dann bearbeiten.

Die Datei liegt derweil unter `.trash/…` in der Ablage und wandert beim Zurückholen an
ihren Platz zurück; die gerasterten Vorschauseiten entstehen beim nächsten Ansehen neu.
Angeschaut und heruntergeladen werden darf ein gelöschtes Dokument – ein Papierkorb, in
den man nicht hineinsehen kann, ist nur ein langsameres Löschen.

**Im Dokument** stehen Kategorie, Zuständigkeit und Status als drei Auswahlfelder direkt
unter der Vorschau und speichern beim Loslassen. Die Kategorienauswahl endet auf „Neue
Kategorie …" – wer hier merkt, dass die passende fehlt, legt sie an, ohne die Seite zu
verlassen; sie ist danach sofort gewählt. Das sind die drei Angaben, die sich im
Alltag ändern – sie hinter „Bearbeiten" zu legen, hiess dreimal tippen für einen Griff.
Alles Übrige (Titel, Daten, Betrag, Absender, Notiz) öffnet der Stift oben rechts, und
auch dort gibt es keinen Speichern-Knopf mehr: geschrieben wird kurz nach dem letzten
Tastendruck und beim Schliessen, wie bei den Notizen. Herunterladen und Bearbeiten sind
zwei Zeichen neben dem Status statt zweier breiter Knöpfe unter der Vorschau – zwei
Handgriffe, die man selten braucht, an der Stelle, an der das Dokument stehen sollte.

**Teilen** ist das dritte Zeichen davor, die Kettenglieder: Ein Tipp legt den Link auf das
Dokument in die Zwischenablage (`manager.alae.app/app/dokumente/<id>`, siehe
`lib/dokumentLink.ts`), und über der Navigation steht kurz „Link kopiert". Eingefügt wird er,
wo man will – in WhatsApp wie in einer Mail. Der Link gibt nichts frei: Er trägt nur die
Kennung, kein Titel, kein Schlüssel. Wer ihn öffnet und angemeldet ist, sieht sofort das
Dokument; wer es nicht ist, sieht die Anmeldung mit dem Hinweis, dass danach das geteilte
Dokument aufgeht – und so kommt es auch, denn die Adresse bleibt während der Anmeldung stehen,
und der Router öffnet danach genau sie. Weil der Link im Geltungsbereich der Web-App liegt,
öffnet Android ihn aus einer anderen App heraus in der installierten App statt im Browser;
auf dem iPhone geht er in Safari auf. Im Papierkorb fehlt das Zeichen: Was gelöscht ist,
teilt man nicht.

**QR-Codes werden zu Links.** Briefe tragen immer öfter einen QR-Code statt einer langen
Adresse – die Umfrage, das Kundenportal. Auf dem Bildschirm lässt er sich nicht scannen,
schon gar nicht mit dem Handy, auf dem er gerade zu sehen ist. Also liest ihn der Server
(siehe 7, „QR-Codes"), und die App macht ihn auf zwei Wegen antippbar: als Markierung auf
dem Code selbst in der Vorschau – mindestens 44 Punkte gross, auch wenn der Code kleiner
erscheint – und als Zeile „Link aus dem QR-Code" gleich unter der Vorschau, mit der
ausgeschriebenen Adresse ohne `https://` und `www.`. Die Zeile ist der verlässliche Weg:
Man sieht, wohin es geht, bevor man tippt. Geöffnet wird im Browser (`noopener
noreferrer`), nicht in der App. Zum Link wird nur, was eine Webadresse ist (`http`,
`https` oder eine Adresse, die mit `www.` beginnt, siehe `lib/qrLink.ts`). Die
Zahlungsangaben einer QR-Rechnung, WLAN-Daten, `javascript:` oder `intent:` bleiben
liegen: Was ein fremder Brief in einem Code mitbringt, soll mit einem Tipp nichts anderes
tun können, als eine Seite zu öffnen.

### 6.1a DocBase – die medizinische Sammlung

**Eine zweite App auf derselben Adresse**, unter `manager.alae.app/docbase`. Sie sammelt
Studien, Kursunterlagen und eigene Notizen zu medizinischen Themen: hochladen oder
scannen, danach über den Volltext wiederfinden.

**Warum getrennt und nicht ein sechster Reiter?** Weil der Zweck ein anderer ist. Der
Haushalt ist eine Liste, die man abarbeitet – etwas kommt an, jemand ist zuständig,
irgendwann ist es erledigt. Eine Fachsammlung arbeitet man nicht ab, man schlägt darin
nach. Beides in einer Liste hiesse, die Post täglich an dreissig Studien vorbeizuscrollen
und in jeder Studie die Frage „wer ist zuständig?" stehen zu haben. Deshalb: eigene App,
eigenes Symbol auf dem Startbildschirm, und vom Manager aus **kein einziger Verweis**
hierher. Wer sie öffnet, hat sich dafür entschieden.

**Was fehlt, ist Absicht.** Kein Status, keine Zuständigkeit, keine Fälligkeit, kein
Betrag, kein Absender. Ein Feld, das immer denselben Wert trägt, ist eine Frage, die
niemand gestellt hat – und drei davon machen aus dem Ablegen eine Formularübung. Übrig
bleiben Titel, Datum, Kategorie und eine Notiz; dazu die Dateigrösse und der erkannte
Text. Die Suche steht ganz oben statt hinter einem Knopf: Sie ist hier nicht ein Weg zum
Dokument, sondern der Grund für die ganze Seite.

**„Nichts gefunden" sagt auch hier, was die Kategorie zurückhält** – wie in der
Dokumentenliste des Haushalts, und hier wiegt es schwerer: Die angehakten Kategorien
bleiben am Gerät stehen, und wer in einer Sammlung sucht, sucht quer durch alles. „Nicht
gefunden" hiesse sonst leicht „gibt es nicht", obwohl es nur woanders einsortiert ist.
Die zurückgehaltenen Treffer stehen unter dem Kasten, in derselben Ansicht wie das
Ergebnis – Liste oder Kacheln, je nach Einstellung.

**Kategorien fangen bei null an.** Nur „Sonstiges" wird angelegt. Welche Schubladen eine
Fachsammlung braucht, zeigt sich am ersten Dutzend Dokumente; vorgegebene Kategorien
wären Rateversuche, an denen man sich beim Einsortieren dann entlanghangelt. Angelegt
werden sie wie im Manager aus jeder Auswahl heraus.

**Zwei Ebenen, weil eine Fachsammlung sie braucht.** „Notfall" mit „Medikamente",
„Kontakte" und „Abläufe" darunter ist die Ordnung, die man beim Nachschlagen im Kopf hat.
Ein Dokument kann in einer Unterkategorie liegen oder direkt in der Hauptkategorie –
letzteres ist kein Übergangszustand, sondern der richtige Platz für alles, was zum Thema
gehört, aber in keine der Unterschubladen passt. Wer nach der Hauptkategorie filtert,
sieht beides. Eine dritte Ebene gibt es bewusst nicht: siehe `categories.parent_id` in
Abschnitt 5.

**Liste oder Kacheln.** Neben dem Kategorienfilter steht „Ansicht". Die Liste bleibt der
Standard und beantwortet „wie heisst es und wann war es"; die Kachelansicht zeigt
stattdessen ein Vorschaubild und beantwortet „wie sieht es aus" – in einer Sammlung, die
man durchblättert, oft die schnellere Frage: Ein Kursskript, einen EKG-Ausdruck und ein
Merkblatt unterscheidet man auf einen Blick, lange bevor man drei Titel gelesen hat. Wie
viele Kacheln nebeneinander stehen, ist einstellbar (1 bis 4); eine Kachel pro Reihe ist
keine Kachelansicht mehr, sondern eine Liste mit grossen Bildern – und genau das will man
auf dem Handy manchmal. Titel, Datum und Kategorie stehen oben in der Kachel, das Bild
darunter: Gelesen wird von oben nach unten, und gesucht wird zuerst der Name. Die Bilder
einer Reihe beginnen trotzdem auf derselben Höhe – ein kürzerer Titel lässt darunter
Platz, statt sein Bild nach oben zu ziehen.

Die Einstellung liegt im `localStorage` und nicht in der Datenbank: Wie eine Liste
angezeigt wird, ist keine Angabe über den Haushalt, sondern über den Bildschirm, auf den
man gerade schaut. Die Vorschaubilder holt der Server als eigenes, kleines JPEG
(`/api/documents/:id/vorschaubild`, längste Kante 520 statt 1400) – und das Frontend holt
nur die, die tatsächlich in die Nähe des Bildschirms geraten. Ohne beides lüde eine
Sammlung mit fünfzig Einträgen fünfzig grosse Bilder, von denen man vier sieht.

**Hinzufügen: scannen, Datei wählen, Notiz oder Checkliste erstellen.** Wo im Haushalt
„Foto aufnehmen" steht, steht hier die Notiz. Der Grund ist derselbe wie beim fehlenden Statusfeld: Was in
eine Fachsammlung kommt, ist entweder ein Blatt Papier – dafür gibt es den Scanner – oder
ein eigener Gedanke dazu. Ein Schnappschuss ist keins von beidem; die Kinderzeichnung und
das Zeugnis an der Wand, für die es den Kameraweg gibt, gehören in den Haushalt.

**Die Notiz der Sammlung** ist dieselbe wie im Manager – Autospeichern, Farbe, Anheften,
Formatierung, anklickbare Verweise, Text oder Checkliste, Rückgängig –, mit zwei
Unterschieden. Sie hat **eine Kategorie**, und das ist der eigentliche Punkt: Was man sich
zu einer Studie notiert, gehört in dieselbe Schublade wie die Studie und taucht unter
demselben Häkchen wieder auf. Anfangs war sie immer Fliesstext – eine Sammlung schlägt man
nach, statt sie abzuarbeiten. Auch dort steht aber manches zum Abhaken, die Fragen an die
Ärztin oder die Tasche fürs Spital; deshalb gibt es die Checkliste jetzt auch hier, mit
allem, was sie im Haushalt kann (siehe 6.3).

**Und sie ist immer für alle da.** Den Schalter „nur für mich / geteilt" gibt es hier
nicht: Die Sammlung ist eine gemeinsame, und eine Notiz, die neben der Studie liegt und
trotzdem nur einem gehört, beantwortet niemandes Frage – gesucht wird sie von dem, der
die Studie aufschlägt. Entschieden wird das nicht im Fenster, sondern beim Annehmen
(`upsertNoteSchema` setzt `shared` für den Bereich `docbase` auf `true`): Was der Server
speichert, entscheidet, wer eine Notiz später sieht, und nicht, welche Knöpfe die App
gerade anzeigt. Die Notizen, die vor dieser Entscheidung entstanden sind, holt eine
Migration nach – privat abgelegt wären sie für alle ausser ihrem Verfasser unsichtbar,
und freigeben kann man nur, was man sieht.

**Kein „Titel oder Text ausfüllen" mehr.** Der Satz stand oben links, solange beide
Felder leer waren – also genau in dem Moment, in dem man eine Notiz anfängt und ohnehin
gerade zu tippen beginnt. Er mahnte etwas an, das niemand vergessen hatte, an der Stelle,
an der sonst „Gespeichert" steht. Die Regel dahinter bleibt: Angelegt wird eine Notiz
erst mit Inhalt, und wer das Fenster leer wieder schliesst, hinterlässt keine.

**Kein „Kategorie" über der Auswahl.** In der Notiz und beim Dokument steht die Kategorie
allein, und was darin steht – „Trauma", „Unsortiert" – sagt schon, worum es geht. Die
Vorlesehilfe nennt die Auswahl weiterhin so. Beim Ablegen bleibt die Zeile: Dort stehen
Titel und Notiz mit ihrer Beschriftung daneben.

Notiz und Dokument stehen **in einer Liste**, nicht in zwei nebeneinander – als Kachel
wie als Zeile, mit derselben Suche und demselben Kategorienfilter darüber. Zwei Listen
hiessen, an zwei Orten zu suchen und die Antwort auf „was habe ich zu diesem Thema?" erst
im Kopf zusammenzusetzen. Sortiert wird nach dem Datum – beim Dokument das Datum darauf,
bei der Notiz der Tag der letzten Änderung –, angeheftete Notizen stehen zuoberst.

Wer die Notizen lieber selbst ordnet, stellt unter „Ansicht" die **eigene Reihenfolge**
ein: Dann stehen die Notizen geschlossen oben – angeheftete zuerst –, so wie man sie
hingeschoben hat, und die Dokumente folgen darunter nach Datum. Zwischen Dokumenten nach
Datum hätte ein selbst gewählter Platz keinen Halt. „Notizen anordnen …" im selben Menü
schaltet sie ein und setzt Pfeile an jede Notiz; verschoben wird wie im Haushalt (6.3),
auch bei gesetztem Filter – dann nur unter den sichtbaren Notizen, die übrigen bleiben
stehen. Die Einstellung hängt am Gerät, die Reihenfolge selbst steht auf dem Server.
Erkennbar bleibt eine Notiz an ihrer Farbe und ihrem Zeichen; geöffnet wird sie als
Fenster über der Sammlung, wie im Manager, und nicht als eigene Seite.

**Ein eigener KI Assistent, der nur die Sammlung kennt.** Er steht oben rechts wie im
Manager und arbeitet gleich (6.8), aber ausschliesslich mit den Dokumenten, Notizen und
Kategorien der DocBase. Was dort eingegeben wird, ändert im Haushalt nichts, und umgekehrt.

**Geteilt wird alles darunter:** dieselbe Anmeldung (ein Haushalt, ein Passwort, ein
Cookie), derselbe Server, dieselbe Texterkennung, derselbe Scanner samt Randerkennung und
Kamerawahl. Getrennt wird an genau drei Stellen – einer Spalte `bereich` in `documents`,
`categories` und `notes`, und einem eigenen Wurzelordner in der Ablage. Zwei Sätze
Tabellen und zwei OCR-Warteschlangen wären dieselbe Sache zweimal, und die zweite hinkte
der ersten ab dem ersten Tag hinterher.

**Zwei installierbare Apps auf einer Adresse** brauchen zwei Manifeste, zwei Service
Worker und zwei Geltungsbereiche – und die beiden Bereiche dürfen sich nicht
überschneiden. Deshalb liegt der Manager unter `/app/` und die DocBase unter `/docbase/`;
die Wurzel `/` gehört keiner der beiden mehr und leitet nur noch auf den Manager weiter.

**Warum nicht `/` und `/docbase/`?** So war es zuerst, und es funktionierte nicht: Ein
Geltungsbereich `/` umfasst `/docbase/` gleich mit. Android registriert eine installierte
PWA für ihren gesamten Bereich und hielt die DocBase deshalb für dieselbe, bereits
installierte App – der Installationsdialog bot nur noch „Diese App wurde bereits
installiert" und eine gewöhnliche Verknüpfung an. Verschachtelte Bereiche sind
ausdrücklich nicht unterstützt ([web.dev](https://web.dev/articles/building-multiple-pwas-on-the-same-domain));
zwei Apps auf einer Adresse gehen nur nebeneinander. Die Alternative wäre eine eigene
Subdomain gewesen – sie kostet einen DNS-Eintrag, eine zweite Netlify-Site und eine
zweite erlaubte Herkunft in der API, und sie zerschnitte die gemeinsame Anmeldung.

Gebaut wird zweimal (`vite.config.ts` → `dist/app`, `vite.config.docbase.ts` →
`dist/docbase`). Getrennte Ordner sind nicht nur Ordnung: Jeder Service Worker nimmt in
seinen Zwischenspeicher auf, was in seinem Ordner liegt, und sieht die Dateien der
anderen App dadurch gar nicht erst.

**Der Umzug hinterlässt eine Altlast.** Auf jedem Gerät, das die alte Fassung einmal
geöffnet hat, liegt ein Service Worker mit dem Geltungsbereich `/`. Der beantwortet
weiterhin jede Navigation unterhalb der Wurzel aus seinem Zwischenspeicher – auch die zur
neuen Adresse. Löschen lässt er sich nur, indem unter `/sw.js` eine andere Datei steht:
`apps/web/legacy-root/sw.js` räumt die alten Zwischenspeicher weg (nur die eigenen, an der
Adresse erkannt), lädt die Seiten neu, die noch an ihm hängen, und beantwortet selbst
keine Navigation mehr. Eine Weiterleitung täte es nicht – auf eine Umleitung hin behält
der Browser den alten Worker. **Eine bereits installierte Manager-App sollte einmal neu
installiert werden:** Ihre Verknüpfung zeigt auf den alten Bereich, und solange sie
liegt, blockiert sie weiterhin die Installation der DocBase. Bis dahin nimmt derselbe
Worker das Teilen der alten Installation an (siehe 8.2) – früher meldete er sich nach
dem Aufräumen selbst ab, und dann war niemand mehr da, der es annahm.

### 6.2 Einkaufsliste

Eine gemeinsame Liste. Neuer Eintrag über ein einzeiliges Feld am unteren Rand (immer
erreichbar, der Fokus bleibt nach dem Absenden darin – man trägt selten nur eine Sache
ein). Die ganze Zeile ist die Trefferfläche zum Abhaken; im Laden trifft man kein kleines
Kästchen. Erledigtes rutscht in einen eigenen Block, „Aufräumen" leert ihn. Dort steht
auch, **wer wann abgehakt hat** („von Annina · gestern 18:40") – heute mit der Uhrzeit,
älteres mit dem Datum. Im Laden ist das die Auskunft, auf die es ankommt: Hat der andere
den Posten schon geholt, und wie lange ist das her?

**Nach Abteilungen sortiert**, in der Reihenfolge des Ladenrundgangs (Früchte & Gemüse →
… → Haushalt). Ein neuer Eintrag bekommt seine Abteilung aus einer schlichten
Stichwortliste (`Vollmilch` → Molkerei, `Ruchbrot` → Brot & Backwaren). Liegt sie falsch,
korrigiert man sie einmal – **die Korrektur wird dauerhaft gemerkt** und gilt beim
nächsten Mal von selbst.

**Die Abteilungen gehören dem Haushalt**, nicht dem Programm: Hinter „Abteilungen" oben
rechts lassen sie sich anlegen, umbenennen, umordnen und löschen. Jeder Laden ist anders
angeordnet, und wer „Fertiggerichte" braucht oder die Molkerei zuletzt abläuft, soll das
einstellen können, ohne dass jemand die App neu baut. Umgeordnet wird mit zwei Pfeilen –
dieselbe Überlegung wie beim Startbildschirm, denn eine Ziehgeste kollidiert auf dem Handy
mit dem Blättern der Seite. Eine neue Abteilung hängt sich hinten an; nach vorn schiebt
man sie mit den Pfeilen. Die vorgegebene Liste ist damit nur noch der Anfang, nicht mehr
die Wahrheit – die steht in der Datenbank.

Beim **Löschen** geht nichts verloren: Die Einträge wandern in den Sammelposten
(„Sonstiges", und falls der selbst gelöscht wird, in die letzte Abteilung) – die Rückfrage
nennt den Ort vorher. Das Gelernte zieht mit um, damit derselbe Artikel beim nächsten Mal
dort landet, wo seine Nachbarn liegen. Die letzte Abteilung lässt sich nicht löschen: Ohne
sie hätte kein Eintrag mehr einen Platz.

Fehlt beim Einsortieren eine Abteilung, legt man sie im selben Griff an – „+ Neue
Abteilung" steht bei den Abteilungsknöpfen hinter dem „⋯" der Zeile, und der Eintrag
landet gleich darin. Sonst suchte man erst ein anderes Fenster und hätte vergessen, was
man eigentlich einsortieren wollte.

Das Gelernte steht bewusst in einer eigenen Tabelle (`shopping_memory`), nicht am Eintrag:
„Aufräumen" läuft nach jedem Einkauf und würde das Gelernte sonst jedes Mal mitlöschen.

**Nachbessern** – Name und Abteilung – steckt hinter dem „⋯" der Zeile. Beides ist
dieselbe Handbewegung („das stimmt so nicht") und gehört deshalb hinter denselben Griff;
vorher liess sich dort nur die Abteilung ändern, und wer sich vertippt hatte oder „Milch"
zu „Vollmilch" präzisieren wollte, musste den Eintrag löschen und neu tippen. Gespeichert
wird ohne Knopf: beim Schliessen, beim Enter und beim Wählen einer Abteilung. Letzteres
schickt Name und Abteilung in einem Zug – so lernt das Gedächtnis die Abteilung gleich
unter dem neuen Namen. Ein leer gelassenes Feld ändert nichts: Ein Eintrag ohne Namen
wäre keiner.

Jede Änderung erscheint sofort in der Liste und wird erst danach zum Server geschickt
(bei einem Fehler zurückgerollt). Im Laden zählt das mehr als anderswo – mit einem Balken
Empfang fühlt sich eine halbe Sekunde Verzögerung an, als hätte die App den Tipp
verschluckt. Änderungen der anderen Person kommen alle 20 Sekunden nach.

**Rückgängig mit einem Tipp.** Nach dem Abhaken, Wieder-öffnen, Löschen und Aufräumen
steht einige Sekunden lang ein Hinweis über dem Eingabefeld – „Abgehakt: Milch ·
Rückgängig". Im Gehen tippt man leicht den falschen Eintrag an, und eine Rückfrage vor
jedem Haken hielte bei den neunundneunzig auf, die richtig waren. Gelöschte und
weggeräumte Einträge kommen dabei zurück, wie sie waren: mit ihrem Platz in der
Abteilung und ihrem Haken (`POST /api/shopping/wiederherstellen`). Es gilt immer der
letzte Griff; solange der Finger auf dem Hinweis liegt, bleibt er stehen.

### 6.3 Notizen

Kurze Notizen mit Titel und Inhalt, in zwei Arten: **Fliesstext** oder **Checkliste** mit
Einträgen zum Abhaken. Die Art wird beim Anlegen gewählt (zwei Einträge am Plus-Knopf)
und bleibt dann, was sie ist – ein Umschalten hinterher wäre eine Umwandlung mit
Verlusten für einen Fall, den es im Alltag kaum gibt. Dazu Anheften (steht dann
zuoberst), fünf gedeckte Farben und Suche über Titel und Inhalt – mit denselben Regeln
wie bei den Dokumenten, also findet `zuegeltermin` auch „Zügeltermin". Bewusst schlicht –
kein zweites Notion.

**Abgehaktes rutscht nach unten.** Eine Liste beantwortet die Frage „was ist noch zu
tun", und die steht dann oben statt zwischen Durchgestrichenem. Sortiert wird der
gespeicherte Inhalt selbst, nicht nur die Anzeige – so sieht die Liste auf jedem Gerät
gleich aus und die Vorschau in der Übersicht zeigt dieselben offenen Punkte.

**Einträge verschieben.** Links an jedem Eintrag sitzt ein Griff (sechs Punkte):
festhalten und ziehen. Nur der Griff fängt den Finger, überall sonst blättert die Liste
wie gewohnt – deshalb ein Griff und nicht die ganze Zeile. Am Rand des Fensters rollt die
Liste beim Ziehen mit. Offenes bleibt bei Offenem, Erledigtes bei Erledigtem: Beim nächsten
Abhaken rutschte es sonst ohnehin zurück. Mit der Tastatur verschieben die Pfeiltasten auf
dem Griff.

**Schreiben wie in einem Editor.** Enter beginnt den nächsten Eintrag – mitten im Text
geteilt –, Rücktaste am Anfang führt einen Eintrag mit dem darüber zusammen, die Pfeile
hoch und runter springen am Rand in den Eintrag daneben. Mehrere Zeilen einfügen ergibt
mehrere Einträge; früher klebten sie in einem einzigen Eintrag aneinander.

**Einträge formatieren.** Jeder Eintrag lässt sich fett, kursiv, unterstrichen, farbig,
hinterlegt und in einer anderen Grösse schreiben – mit demselben Knopf und demselben Menü
wie der Fliesstext. Der Knopf steht neben dem Eintrag, in dem geschrieben wird. Ohne
Auswahl wirkt ein Griff hier auf **den ganzen Eintrag**, nicht nur auf ein Wort: Auf einer
Liste will man „Brot" rot, nicht einen Teil davon, und eine ganze Zeile mit dem Finger zu
markieren, wäre eine Geduldsprobe. Mit einer Auswahl wirkt er auf die Auswahl. Aufzählung,
Einzug und Dateien gibt es in einem Eintrag nicht.

**Die eigene Reihenfolge der Notizen.** Unter „Ansicht" steht neben Darstellung und Grösse
die Reihenfolge: **Eigene Reihenfolge** (Standard) oder **Zuletzt bearbeitet** (wie
früher). „Reihenfolge ändern …" setzt an jede Notiz zwei Pfeile – hoch und runter in der
Liste, nach vorne und hinten in den Kacheln –, oben steht „Fertig". Pfeile statt Ziehen
aus demselben Grund wie bei den Abteilungen: Eine Notiz ist eine grosse Fläche, und eine
Ziehgeste darauf kollidierte mit dem Blättern. Angeheftete bleiben oben und werden unter
sich geordnet. Eine neue Notiz kommt zuoberst; bearbeiten verschiebt nichts mehr. Notizen,
die noch nie jemand verschoben hat, stehen alle auf demselben Platz und ordnen sich
darunter nach dem letzten Bearbeiten – beim Einführen sah die Liste deshalb genauso aus
wie vorher. Die Reihenfolge steht auf dem Server (`sort_order`) und gilt auf jedem Gerät
und für beide; welche der beiden Sortierungen ein Gerät zeigt, ist dagegen eine
Einstellung der Ansicht. Verschoben wird über `PUT /api/notes/reihenfolge` mit der neuen
Folge der sichtbaren Notizen – bei einer Suche nur ein Teil, und die übrigen behalten
ihren Platz. Der Startbildschirm zeigt die angehefteten Notizen in derselben Reihenfolge.

**Rückgängig und Wiederholen.** Im Fuss jedes Notizfensters stehen zwei Pfeile, dazu
`Ctrl+Z`, `Ctrl+Shift+Z` und `Ctrl+Y`. Zurückgenommen wird alles, was im Fenster
geschrieben wurde: Text und Titel, Formatierung, eingefügte Dateien, Abhaken, Verschieben,
gelöschte Einträge. Getipptes wird zu Schritten gebündelt – sonst nähme jedes Rückgängig
nur einen Buchstaben zurück –, ein Schritt endet nach einer kurzen Pause oder ein paar
Sekunden Tippen. Ein Handgriff wie eine Farbe oder ein Zug am Griff ist immer ein Schritt
für sich. Der Cursor steht danach am Ende dessen, was sich geändert hat. Den Verlauf des
Browsers gibt es dafür nicht: Er kennt nur das Feld, in dem der Cursor steht, und
verliert nach jedem eigenen Handgriff (das Feld wird dabei neu aufgebaut) den Faden. Farbe,
Anheften und Teilen gehören nicht in den Verlauf; die nimmt man mit demselben Knopf
zurück. Wird eine Änderung zurückgenommen, nachdem sie schon gespeichert war, speichert
das Fenster den alten Stand wieder – verglichen wird mit dem, was der Server zuletzt
bekommen hat, nicht mit dem Stand beim Öffnen.

**Löschen ohne Rückfrage – mit Rückgängig.** „Löschen" schliesst das Fenster sofort, und
in der Übersicht steht einige Sekunden lang „Gelöscht: … · Rückgängig". Die Rückfrage
vorher hielt bei jedem Löschen auf und schützte trotzdem nicht: Wer sie zu oft gesehen
hat, bestätigt sie ungelesen. Der Server löscht dabei zunächst nur zum Schein
(`deleted_at`): Die Notiz verschwindet aus jeder Liste und lässt sich nicht mehr ändern,
bleibt aber samt ihren Dateien liegen. `POST /api/notes/:id/wiederherstellen` holt sie
zurück, an ihren alten Platz. Nach 30 Tagen räumt das stündliche Aufräumen sie endgültig
weg – dieselbe Frist wie beim Papierkorb der Dokumente.

**Nur für mich oder geteilt.** Im Haushalt gehört jede Notiz zunächst dem, der sie
anlegt, und wird über einen Schalter im Fenster bewusst freigegeben – in der DocBase
gibt es diesen Schalter nicht, dort ist jede Notiz für alle da (siehe 6.1a). Umgekehrt herum wäre es die falsche
Voreinstellung: Ein Freigeben lässt sich zurücknehmen, ein Gelesenwerden nicht. Geteilte
Notizen sind für beide da – wer sie sieht, darf sie auch ändern und löschen, wie bei den
Dokumenten. Die Prüfung steht serverseitig in jeder Abfrage, auch beim Ändern und
Löschen; sonst wäre eine fremde Notiz über ihre Kennung erreichbar, ohne je in einer
Liste aufgetaucht zu sein.

**Die Übersicht lässt sich einstellen.** Wo früher die Anzahl stand – eine Zahl, die man
abzählen kann und die nichts entscheidet –, steht ein Knopf „Ansicht". Dahinter beides,
denn beides beantwortet dieselbe Frage:

* **Ansicht:** Liste (eine Notiz je Zeile) oder Kacheln (zwei Spalten, jede so hoch wie
  ihr Inhalt). Zwei Spalten auch am grossen Bildschirm: Die Seite ist überall gleich
  breit, und drei liessen von jeder Zeile nur noch ein paar Wörter übrig.
* **Anzeigegrösse:** `Klein` gibt jeder Notiz dieselbe feste Höhe – Titel und zwei Zeilen,
  die Übersicht bleibt ein Verzeichnis. `Alles` schneidet nichts ab, für den, der seine
  Notizen lesen und nicht suchen will. `Komprimiert` richtet sich nach dem Inhalt: Wer
  mehr geschrieben hat, bekommt mehr Platz, aber höchstens sechs Zeilen. Ohne diese Grenze
  verdrängt eine einzige lange Notiz alle anderen vom Bildschirm – und genau das soll eine
  Übersicht nicht.

Beides hängt im `localStorage` am Gerät und nicht am Konto: Wie eine Liste angezeigt wird,
ist eine Angabe über den Bildschirm, auf den man gerade schaut – am Handy will man anderes
sehen als am Monitor.

Aus demselben Grund lässt sich am grossen Bildschirm die **Breite des Fensters** in drei
Stufen stellen (neben der Farbe: Standard, Mittel, Breit). Die schmale Spalte ist gut für
einen Merkzettel und zu eng für eine lange Liste. Am Handy erscheinen die Knöpfe nicht –
dort füllt das Fenster ohnehin die Breite, und ein Knopf, der nichts bewirkt, ist einer zu
viel.

**Verweise sind anklickbar.** `splitLinks()` im geteilten Paket zerlegt den Text in Stücke
und erkennt `https://…`, `http://…`, `www.…` und E-Mail-Adressen – bewusst diese vier und
nicht „alles, was nach einer Domain aussieht": „Das kostet 12.50 pro Person" enthält
keinen Verweis, und ein Muster, das ihn dafür hält, macht aus jeder Notiz ein Minenfeld.
Satzzeichen am Ende bleiben beim Satz („Siehe https://sbb.ch." – der Punkt gehört nicht
zur Adresse), eine schliessende Klammer nur dann, wenn im Verweis auch eine öffnende
steht. Der Text wird dabei nicht verändert: Angezeigt wird, was dasteht („www.sbb.ch"),
aufgerufen die Adresse mit Schema.

In einem Textfeld ist ein Verweis aber nur Text. Die geöffnete Notiz zeigt deshalb
zunächst den gelesenen Text mit Verweisen, und ein Griff hinein macht daraus das
Eingabefeld – ausser auf einem Verweis, der führt dorthin, wo er hinführt. Beim Verlassen
steht wieder der lesbare Text da. Eine frische Notiz beginnt gleich im Schreibmodus; dort
gibt es nichts zu lesen. In der Übersicht liegt die Fläche zum Öffnen als Knopf unter dem
Inhalt, damit die ganze Kachel ein Griff bleibt und ein Verweis trotzdem sein eigenes Ziel
behält – ein `<a>` in einem `<button>` wäre nicht erlaubt.

Rechts oben in jeder Notiz steht, **wann zuletzt geschrieben wurde**, mit Datum und
Uhrzeit. Damit die Angabe stimmt, speichert das Autospeichern nur, was vom zuletzt
gespeicherten Stand abweicht: Wer eine Notiz nur anschaut – oder eine Änderung vor dem
Speichern wieder zurücknimmt –, hat nichts geändert, und es soll auch nichts dastehen.

Eine Notiz öffnet als **Fenster über der Liste**, nicht als eigener Bildschirm: Sie ist
eine Randnotiz, kein Formular. Das Fenster ist so hoch wie sein Inhalt und wächst mit ihm
bis kurz vor den Bildschirmrand – auch das Textfeld wächst beim Tippen mit, statt in sich
selbst zu scrollen, während das Fenster darüber noch Platz hätte. Man soll nicht durch ein
Guckloch schreiben. Der schmale Rand bleibt: Er zeigt, dass darunter die Seite liegt.
Ein Klick darauf schliesst das Fenster – aber nur, wenn er dort auch beginnt. Wer im
Fenster Text markiert und die Maus erst ausserhalb loslässt, behält Fenster und
Markierung; der Browser meldete diesen Griff sonst als Klick auf den Rand
(`useHintergrundKlick`).

**Das Fenster bleibt im Bildschirm.** Ein geteilter Verweis ist oft eine Adresse mit
hundert Parametern und ohne ein einziges Leerzeichen. Ohne Gegenmittel bestimmte genau
diese Zeile die Breite des Fensters: Es wuchs auf seine Höchstbreite, auf dem Handy über den
rechten Rand hinaus, samt Anheften und Schliessen. Jetzt darf das Fenster schmaler werden
als sein längstes Wort (`min-w-0`), und der Verweis bricht um. Auch der Titel bricht um,
statt rechts aus seinem Feld zu laufen – er ist ein Textfeld, das mit seinem Inhalt
wächst, bleibt aber eine Zeile: Die Eingabetaste fügt nichts ein.

**Man sieht, was man schreibt – auch in einer langen Notiz.** Das frühere Textfeld wuchs,
indem es bei jedem Tastendruck kurz auf seine Mindesthöhe schrumpfte und dann nachgemessen
wurde. In diesem Augenblick war der Inhalt des Fensters kürzer als der Ausschnitt, der
Browser setzte den Ausschnitt an den Anfang – und wer am Ende einer langen Notiz schrieb,
sah plötzlich ihre erste Zeile. Beim Antippen kam dazu, dass der Cursor ans Ende sprang,
während das Fenster nach oben rollte. Heute wächst das Feld von selbst (ein bearbeitbarer
Block, kein `textarea`), der Cursor landet dort, wo getippt wurde, das Fenster bleibt
dabei stehen, und nach jeder Eingabe wird geprüft, ob der Cursor noch im Bild ist – auch
dann, wenn die Bildschirmtastatur aufgeht und den sichtbaren Teil verkleinert.

**Formatieren wie in der BSS-App.** Solange geschrieben wird, steht oben rechts ein
kleiner Knopf; er klebt am oberen Rand des Ausschnitts und rollt deshalb auch in einer
langen Notiz nicht aus dem Bild. Dahinter: Fett, Kursiv, Unterstrichen und Aufzählung in
einer Zeile, vier Textgrössen, acht Textfarben und sechs Hintergrundfarben, Ein- und
Ausrücken innerhalb einer Liste und „Formatierung entfernen". Ohne Auswahl wirkt alles auf
das Wort unter dem Cursor, die Aufzählung auf die Zeile; `- ` am Zeilenanfang beginnt eine
Aufzählung, `Tab` rückt ein, `Ctrl+B/I/U` wie gewohnt. Bewusst nur die Grundlagen – eine
feste Palette statt freier Farben, feste Stufen statt freier Grössen: Mehr braucht eine
Notiz nicht, und jede freie Zahl hiesse in jeder Notiz eine andere Typografie. Eingefügt
wird als reiner Text; was aus Word oder einer Webseite kommt, brächte Schriften und
Tabellen mit, die hier niemand gewählt hat. Die Übersicht zeigt die Formatierung mit – was
rot oder als Aufzählung geschrieben wurde, erkennt man auch dort.

Gespeichert wird die Formatierung **neben** dem Text (`body_rich`), nicht in ihm: In
`body` stehen weiterhin nur Buchstaben – Listenpunkte mit „•" davor, damit auch Suche und
Startbildschirm die Liste als Liste sehen. Damit Text und Formatierung nie
auseinanderlaufen, gilt eine Regel: Der Klartext der Formatierung muss Zeichen für Zeichen
dem gespeicherten Text entsprechen, sonst gilt der Text allein. Der Server prüft das beim
Annehmen, die App noch einmal beim Anzeigen. Eine App, die das Feld noch nicht kennt,
schickt es gar nicht mit – dann bleibt die Formatierung stehen, solange sie noch zum Text
passt (etwa beim blossen Anheften), und fällt weg, sobald der Text ein anderer ist.
Bei einer Checkliste steht im Formatfeld je Eintrag ein Absatz, ohne die Kästchen – die
gehören dem Text in `body`; gilt nur, solange Absatz für Absatz derselbe Wortlaut dasteht
wie in den Einträgen. Übernommen ist
das Ganze aus der BSS-App (`lib/richtext`, `lib/richdom`), ohne deren Erwähnungen und
Zuordnungen an Personen.

**Bilder und PDFs in der Notiz.** Unten im Fenster steht „Datei einfügen", derselbe
Eintrag auch im Formatmenü. Nach der Auswahl – Foto, Bildschirmfoto oder PDF, auch
mehrere auf einmal – fragt die App, wie sie hinein sollen:

* **Ganze Datei einfügen.** Die Datei steht als eigener Block im Text: ein Bild als Bild,
  ein PDF als Zeile mit seiner ersten Seite daneben. Antippen öffnet sie gross – ein PDF
  Seite für Seite, gerastert vom Server wie bei den Dokumenten –, mit „Öffnen" und
  „Herunterladen" für die Datei selbst.
* **Text erkennen und einfügen.** Die Datei geht durch dieselbe Texterkennung wie die
  Dokumente, in die Notiz kommt nur ihr Text – zum Weiterschreiben, Formatieren und
  Durchsuchen. Die Datei selbst wird nicht aufbewahrt (siehe 7).

Eingefügt wird **an der Stelle des Cursors**, steht keiner im Text, am Ende. Der Absatz
wird dort geteilt wie mit der Eingabetaste, und über und unter einer Datei steht immer
eine Zeile zum Schreiben; danach steht der Cursor in der Zeile darunter. Rücktaste und
Entf löschen eine Datei nicht: Der Browser nähme sonst mit einem Tastendruck das ganze
Bild weg, und wer unter einem Foto ein Wort zu viel löscht, wäre es los. Entfernt wird
eine Datei über ihr Kreuz, mit Rückfrage. Bilder haben eine feste Höhe – im gelesenen
Text wie im Editor –, damit ein Tipp in die gelesene Notiz auch neben einem Bild die
richtige Zeile trifft.

Im Formatfeld steht eine Datei als Block mit Kennung, Name, Typ und Grösse, in `body` als
Zeile „📎 Name". So findet die Suche eine Notiz auch über den Dateinamen, und die
Übersicht zeigt genau diese Zeile – ein Bild in einer Kachel wäre zu klein, um etwas zu
erkennen, und nähme dem Text den Platz. Die Datei selbst liegt in `note_files` und in
der Ablage unter `Notizen/`. Sehen darf sie, wer die Notiz sehen darf; wer sie
hochgeladen hat, schon bevor die Notiz gespeichert ist. Zur Notiz gehört sie ab dem
Speichern: Der Server liest die Kennungen aus dem Formatfeld und ordnet nur eigene, noch
freie Dateien aus demselben Bereich zu – eine fremde Kennung im Text macht die Datei
dahinter nicht zur eigenen, und eine Datei aus der Ablage des Haushalts wird nicht zur
Beilage einer DocBase-Notiz. Gelöst wird dabei nichts: Wer eine Datei aus dem Text nimmt, lässt sie bei der
Notiz liegen, bis diese gelöscht wird. So kostet auch ein Speichern aus einer älteren
App, die das Formatfeld nicht kennt, keine Datei. Mit der Notiz verschwinden ihre
Dateien – endgültig erst, wenn die gelöschte Notiz nach 30 Tagen weggeräumt wird; was nie
in einer gespeicherten Notiz ankam, räumt der Server nach einem Tag weg.

Gespeichert wird **von selbst** – kurz nach dem letzten Tastendruck und noch einmal beim
Schliessen. Einen Speichern-Knopf gibt es nicht; er war die einzige Möglichkeit,
Geschriebenes zu verlieren. Eine neue Notiz entsteht erst beim ersten Speichern, wer das
Fenster leer wieder schliesst, hinterlässt keine.

Die **Farbe** steckt in einem kleinen Aufklappfeld neben „Nur für mich" – vorher standen
alle fünf ständig im Fuss des Fensters. Das ist viel Aufmerksamkeit für eine Entscheidung,
die man einmal trifft und dann jahrelang nicht mehr anfasst; den Platz hat die Notiz
selbst nötiger.

Beide Arten liegen im selben Feld `body`: Eine Checkliste schreibt je Zeile einen Eintrag
mit vorangestelltem `[ ]` oder `[x]`. Eine eigene Tabelle für Listeneinträge wäre die
lehrbuchmässige Lösung und hier reiner Ballast – es gibt kein Sortieren über Notizen
hinweg und keine Rechte je Eintrag, und eine Notiz wird immer als Ganzes gespeichert.
Dafür bleibt sie in der Datenbank lesbar und die Volltextsuche findet sie ohne
Zusatzarbeit (ohne die Kästchen, gesucht wird nach „Milch", nicht nach „[x] Milch").

### 6.4 Finanzen: Zehnten und Fastopfer

Das Herzstück neben den Dokumenten.

**Erfassung pro Monat** – ein Fenster über der Liste, zwei Zahlen:

```
September 2026                            Gespeichert
  Einkommen Alain        CHF  6'200.00
  Einkommen [Ehefrau]    CHF  3'800.00
  + weitere Einnahme

  Einkommen                 10'000.00
  Zehnter (10 %)             1'000.00
```

Gespeichert wird von selbst – hier wie bei den Notizen, aus demselben Grund. Nur das
Erfassen einer Zahlung hat einen Knopf: Eine Zahlung ist ein Ereignis und kein Text, an
dem man arbeitet; beim Tippen gespeichert entstünde für jeden Zwischenstand ein Beleg.

Die Beträge werden so gelesen, wie man sie in der Schweiz schreibt: `8'450.00`, `8’450`
mit typografischem Apostroph, `8450,50` mit Komma. Gespeichert wird in Rappen, damit
keine Gleitkommazahl je einen Rappen verliert.

**Steuern:** Zu einem Jahr gehören so viele Steuerbeträge, wie es Rechnungen gibt – jeder
mit einer Bezeichnung, etwa „Bundessteuer" und „Staats- und Gemeindesteuer". Verrechnet
wird ein Zehntel ihrer Summe. Der Satz steht nicht mehr zur Wahl (ein Zehntel ist ein
Zehntel), und einen Abrechnungsstand von Hand gibt es auch nicht mehr; er folgt den
Zahlungen.

```
Steuern 2025                              Gespeichert
  Bundessteuer                   CHF  2'000.00
  Staats- und Gemeindesteuer     CHF 13'000.00
  + weiterer Betrag

  Steuern 2025                      15'000.00
  Verrechenbar (10 %)                1'500.00
  davon schon verrechnet             1'100.00
```

**Das Guthaben gehört dem Steuerjahr, nicht dem Jahr der Zahlung.** Die Steuern eines
Jahres stehen meist erst im nächsten fest; die Steuern 2025 werden deshalb oft mit einer
Zahlung von 2026 verrechnet. Was eine Zahlung verrechnet, merkt sie sich je Steuerjahr
(`donation_tax_credits`) – so fehlt es danach genau dort und nirgends sonst, und das
Fenster der Zahlung kann jedes Jahr zeigen, das noch etwas offen hat.

**Krankenkasse:** Gleich gebaut und gleich verrechnet wie die Steuern – ein eigener Knopf
„Krankenkasse" neben „Steuern", je Jahr beliebig viele Beträge mit Bezeichnung, etwa
„Prämien" und „Franchise". Die Kosten der Krankenkasse mindern wie die Steuern das
Einkommen, auf das der Zehnte gerechnet wird; verrechenbar ist ein Zehntel ihrer Summe
(`deductionCreditFor()`), und auch dieses Guthaben gehört dem Jahr, in dem die Kosten
anfielen. Was eine Zahlung daraus verrechnet, merkt sie sich je Jahr
(`donation_health_insurance_credits`).

```
Krankenkasse 2026                         Gespeichert
  Prämien                        CHF  5'200.00
  Franchise                      CHF    800.00
  + weiterer Betrag

  Krankenkasse 2026                  6'000.00
  Verrechenbar (10 %)                  600.00
```

**Säule 3a:** Der dritte Abzug, wieder gleich gebaut – ein Knopf „Säule 3a", je Jahr
beliebig viele Einzahlungen, verrechenbar ein Zehntel ihrer Summe, das Guthaben gehört
dem Jahr der Einzahlung (`donation_pillar3a_credits`).

Das Konzept sah ursprünglich drei Berechnungsbasen vor (`brutto`, `brutto_minus_steuern`,
`netto`). Alle drei laufen auf dasselbe hinaus: Ob man das Bruttoeinkommen ohne Abzug
oder das ausbezahlte Netto einträgt, ist dieselbe Rechnung mit einer anderen Zahl im
Feld.

**Von den Steuern ist ein Zehntel verrechenbar, nicht die ganze Summe.**

Steuern mindern nicht die Zahlung, sondern das Einkommen, auf das der Zehnte gerechnet
wird. Wer CHF 15 000 Steuern hinterlegt, zahlt darum über das Jahr CHF 1 500 weniger
Zehnten – nicht CHF 15 000. Genau dieses Guthaben führt die App: `taxCreditFor()` macht
aus dem Steuerbetrag den verrechenbaren Betrag, und in der Zahlung steht, wie viel davon
gerade verrechnet wird.

Ursprünglich verteilte die App den Jahressteuerbetrag gleichmässig auf zwölf Monate und
rechnete kumulativ, damit die Monatswerte am Jahresende genau aufgingen. Das war
rechnerisch sauber und im Alltag falsch herum: Wer im März zahlt, weiss selbst am besten,
wie viel Steuern bis dahin angefallen sind – ein Zwölftel je Monat ist bloss eine
Annahme. Und ein erfasster Monat ohne Lohn bekam einen negativen Zehnten, den am
Bildschirm niemand erklären konnte.

Verrechnet wird deshalb bei der Zahlung – ganz oder in Teilen. Die Jahresrechnung ist
dadurch eine schlichte Jahresrechnung:

```
Einkommen (alle erfassten Monate)   CHF 16 000.00
-> Zehnter (10 %)                    CHF  1 600.00
- Steuern verrechnet                 CHF    400.00
- Krankenkasse verrechnet            CHF    200.00
- Säule 3a verrechnet                CHF    100.00
- bereits bezahlt                    CHF    400.00
= offen                              CHF    500.00
```

Der Monatswert in der Liste ist damit schlicht ein Zehntel des Monatseinkommens. Was das
Guthaben aus Steuern, Krankenkasse und Säule 3a davon abzieht, steht in der Kachel
zuoberst – ein Abzug, von dem in diesem Jahr nichts verrechnet ist, ohne eigene Zeile –,
zusammen mit dem Stand: wie viel verrechenbar ist, wie viel schon verrechnet wurde und wie
viel noch offen – für das Jahr gleicher Zahl und, wo noch etwas offen ist, für die anderen
Jahre. Was für das Jahr noch gar nicht hinterlegt ist, steht in einem einzigen Satz.

**Abrechnungsstand:** In `donations` werden geleistete Zahlungen erfasst (Datum, Betrag,
Art: Zehnten / Fastopfer / andere Spende, dazu die abgerechneten Monate und – beim
Zehnten – das verrechnete Guthaben aus Steuern, Krankenkasse und Säule 3a samt den Jahren,
aus denen es stammt).
Abgerechnet ist, was eine Zahlung abgehakt hat. Eine gelöschte Zahlung gibt ihre Monate wieder frei, und es gibt keine zweite
Stelle, an der von Hand nachzuführen wäre.

Das Dashboard zeigt daraus dauerhaft:

> **Zehnter 2026 · CHF 2 050.00** offen für Juni–August
> *Abgerechnet: Januar–Mai.*

**Eine Zahlung, ein Vorgang:** Man hakt die offenen Monate ab – alles andere rechnet sich
daraus. Der Zehnte steht nicht zur Eingabe: Er ist ein Zehntel des erfassten Einkommens
dieser Monate, und ein Feld dafür wäre bloss eine Gelegenheit, sich zu vertippen. Zur
Eingabe stehen die Monate, das Fastopfer je Monat, das verrechnete Guthaben aus Steuern,
Krankenkasse und Säule 3a und der Zahltag; unten in der Kachel steht, was zu überweisen
ist, und woraus es besteht:

```
Monate abrechnen        [x] Januar   5 000.00   500.00
                        [x] Februar  5 000.00   500.00
                        [x] März     5 000.00   500.00
                        [x] April    5 000.00   500.00
Fastopfer pro Monat     CHF     50.00
Verrechnen
  v Steuern                                              möglich 1 800.00
      CHF 1 500.00 verrechnet
    Steuern verrechnen  CHF  1 500.00
    [x] Steuern 2025                                             1 500.00
        Bundessteuer, Staats- und Gemeindesteuer · 10 % von 15 000.00
    [ ] Steuern 2026                                               300.00
  > Krankenkasse                                         möglich   600.00
      CHF 300.00 verrechnet
  > Säule 3a                                             möglich   705.60
      aus 2025
Bezahlt am              01.05.2026

  Zu bezahlen                        CHF  400.00
  Zehnter (4 Monate)                    2 000.00
  - Steuern 2025 verrechnet             1 500.00
  - Krankenkasse 2025 verrechnet          300.00
  Fastopfer (4 Monate × 50.00)            200.00
```

**Die Abzüge stehen zugeklappt da.** Die meisten Zahlungen brauchen nicht alle drei, und
drei Felder samt ihren Jahren machten das Fenster länger als den Bildschirm. Zugeklappt
zeigt jeder Abzug nur, was sich daraus insgesamt verrechnen liesse („möglich", die Summe
seiner offenen Jahre), und – sobald die Zahlung etwas davon nimmt – wie viel. Aufgeklappt
stehen das Feld, die offenen Jahre und der Hinweis. In der Kachel unten erscheint ein Abzug
erst, wenn die Zahlung etwas davon verrechnet.

Unter dem Feld „Steuern verrechnen" stehen die Steuerjahre, in denen noch etwas offen ist,
mit dem offenen Betrag. **Ein Häkchen verrechnet das Jahr ganz:** Ins Feld kommt, was die
angehakten Jahre zusammen noch offen haben. Wer weniger verrechnen will, ändert danach den
Betrag – er kommt dann weiter aus den angehakten Jahren. **Ohne Häkchen** kommt ein Betrag
von Hand aus dem ältesten offenen Jahr zuerst; unter der Liste steht, aus welchem. Ein
angehaktes Jahr, das inzwischen aufgebraucht ist, verrechnet nichts – die Zahlung weicht
nicht still auf ein anderes Jahr aus. Bei Krankenkasse und Säule 3a gilt dasselbe für ihre
Jahre.

Gespeichert werden zwei Zeilen, weil die Kirche Zehnten und Fastopfer getrennt ausweist.
Die Zeile für den Zehnten entsteht immer – auch über 0. Sie ist es, die die Monate
abrechnet, und ein Monat ohne Lohn will genauso abgehakt werden wie einer mit.

Was sich nicht verrechnen lässt, wird gedeckelt statt abgewiesen: höchstens das
verbleibende Guthaben (der angehakten Jahre) und höchstens der Zehnte dieser Zahlung. Der Rest bleibt stehen
und wartet auf die nächste – ein Beleg über einen negativen Betrag wäre keine Zahlung.
Steuern, Krankenkasse und Säule 3a zusammen verrechnen höchstens den Zehnten der Zahlung;
reicht er nicht für alle, kommen sie in der Reihenfolge des Fensters dran – zuerst die
Steuern, dann die Krankenkasse, dann die Säule 3a mit dem, was übrig bleibt.
Gerechnet wird mit derselben Funktion (`computePayment`) in der Vorschau und auf dem
Server; am Bildschirm kann so keine andere Zahl stehen als gleich danach in der Liste.

**Fastopfer** läuft rechnerisch getrennt – es verändert den Zehnten nicht. Eingegeben
wird der Betrag je Monat, weil man ihn so festlegt; die Zahlung nimmt ihn mal Anzahl
abgehakter Monate.

**Jahresübersicht:** Zuoberst die Kachel mit dem Stand – offener Zehnter, Einkommen,
verrechnete Steuern, Krankenkasse und Säule 3a, bezahlt. Darunter die Monatsliste und die Zahlungen. Export als CSV, mit Semikolon und einem
BOM voran, damit Excel die Datei ohne Import-Dialog und mit richtigen Umlauten öffnet.
Die Zahlungen stehen in derselben Datei, samt den Jahren der Steuern, der Krankenkasse und
der Säule 3a, aus denen sie verrechnet haben, und ebenso die Beträge des Jahres – fürs Jahresgespräch
soll man nicht zwei Sachen zusammensuchen müssen. **Kein PDF-Export:** Das Handy druckt jede Ansicht über
„Teilen → Drucken → Als PDF sichern"; eine eigene PDF-Erzeugung im Container wäre
Aufwand für etwas, das das Betriebssystem schon kann.

---

### 6.5 Haus: Verbrauch, Preis und Entwicklung

Was das Haus verbraucht, was es kostet – und wohin sich beides bewegt. Grundlage sind die
Rechnungen der Energie- und Wasserversorgung; erfasst werden sie, indem man das PDF
hochlädt.

**Vier Sparten, zwei Rechnungsarten.** Der Versorger stellt eine Rechnung für den Strom
und eine für Wasser, Abwasser und Kehricht zusammen. Die zweite trägt also drei Sparten
auf einem Beleg – mit eigener Ablesung, eigenen Positionen und eigenem Total je Sparte,
aber einem gemeinsamen Akontoabzug und einem gemeinsamen Rechnungsbetrag.

Deshalb ist die **Rechnung der Beleg und die Sparte die Auswertungseinheit**: Wer nur das
Abwasser anschauen will, bekommt dessen Zeilen; wer wissen will, was überwiesen wurde,
bekommt die Rechnung. Beides aus derselben Zeile zu lesen ginge nicht, ohne eine der
beiden Fragen falsch zu beantworten. Die Filterzeile zuoberst schaltet zwischen „Alle
Sparten" und einer einzelnen um und nimmt den ganzen Bildschirm mit – Diagramme, Kacheln
und Aufteilung.

**Der Import liest, der Mensch entscheidet.** Ein hochgeladenes PDF wird ausgelesen und
als ausgefülltes Formular zurückgegeben – gespeichert wird erst mit dem Knopf darunter.
Ein Automat, der stillschweigend Datensätze anlegt, wäre beim ersten unbekannten
Rechnungsaufbau nicht mehr einzufangen, und niemand merkte es, weil die Zahlen ja „da"
wären. Was der Automat nicht sicher lesen konnte, steht als Hinweis über dem Formular und
lässt sich dort gleich richtigstellen. Mehrere Dateien auf einmal werden nacheinander
vorgelegt.

**Das PDF landet zugleich in den Dokumenten.** Beim Übernehmen geht die Datei im selben
Aufruf mit und wird über denselben Weg abgelegt wie jeder andere Upload – mit Titel
(„Abrechnung Wasser · Abwasser · Kehricht Nr. 242738"), dem Datum des Belegs, dem
Absender und dem Rechnungsbetrag. Zwei getrennte Aufrufe wären eine Gelegenheit für halbe
Zustände: eine Rechnung ohne Beleg, oder – schlimmer – ein Beleg in der Ablage zu einer
Rechnung, die nie gespeichert wurde. Liegt dieselbe Datei schon in der Ablage, wird sie
verknüpft statt ein zweites Mal abgelegt. Löscht man eine Rechnung, bleibt das PDF: Es
gehört in die Ablage und nicht in die Auswertung.

**Warum ein eigener PDF-Leser** (`apps/api/src/lib/pdf-text.ts`): Diese Rechnungen bringen
zwar eine Textebene mit, aber ihre Schriften bilden die Zeichen auf den privaten
Unicode-Bereich ab. `pdftotext` – das Werkzeug aus der OCR-Pipeline – gibt das brav so
aus: rund 2000 Zeichen aus U+E000 aufwärts. Das ist unlesbar und sieht obendrein nach
„genug Text" aus, würde die Texterkennung also gar nicht erst anspringen lassen. Die
richtige Zuordnung steht im Encoding der Schrift (`/Differences`, Glyphennamen wie `/E`
oder `/adieresis`), und genau die wird gelesen. Eine `/ToUnicode`-Tabelle, die in den
privaten Bereich zeigt, wird dabei verworfen – dort steht nie echter Text. Damit dieselbe
Falle nicht die Volltextsuche vergiftet, weist auch die OCR-Pipeline eine Textebene
zurück, die zu grossen Teilen aus dem privaten Bereich stammt, und rastert stattdessen.

Der Leser behält ausserdem die Position jedes Textstücks und setzt daraus Zeilen und
Spalten zusammen. Eine Rechnung ist eine Tabelle; ohne Spalten bliebe von
„3'286 kWh zu 18.50 Rp." nur eine Zahlenreihe ohne Zuordnung. Der Parser arbeitet danach
an Beschriftungen entlang und nicht an Zeilennummern, und er unterscheidet Sparten an der
**ganzen** Beschriftung: „Abwasser" enthält „Wasser", und wer mit Teilwörtern vergleicht,
bucht die Abwassergebühr auf das Trinkwasser.

**Der Versorger ändert seine Rechnung, und zwar still.** Auf das Jahr 2026 hat er die
**Messung** als eigenen Block aus der Netznutzung herausgelöst und die beiden Stromtarife
von „Hochtarif / Niedertarif" in „Tagtarif / Nachttarif" umbenannt. Beides hat den Import
der Abrechnung 248'619 verdorben, ohne dass eine Fehlermeldung erschien: Der unbekannte
vierte Block fiel samt seinen 42.15 heraus (1'791.40 statt 1'833.55), und die
umbenannten Tarife landeten im selben Topf, wo zwei Ablesungen als Zählerwechsel gelten –
aus zwei Zählern wurde einer mit einem Sprung von 31'185 auf 36'553. Das Formular der
Vorschau suchte danach nach Hoch- und Niedertarif, fand nichts und speicherte eine
Rechnung ganz ohne Ablesung; der Verbrauch wurde ersatzweise geschätzt und stand bei
36'540 kWh.

Daraus zwei Regeln. Erstens: **Die Liste der Blöcke steht an genau einer Stelle**
(`COST_GROUPS` in `packages/shared/src/haus.ts`); Formular, Diagramm, Aufteilung und CSV
leiten ihre Spalten daraus ab. Wer sie an mehreren Stellen aufzählt, verliert bei jedem
neuen Block einen Teil der Rechnung, und die Summe bleibt dabei plausibel – sie ist nur
zu klein. Zweitens: **Was der Parser liest, muss das Formular auch halten können.** Der
Weg von der gelesenen Rechnung durch die Vorschau und zurück ist deshalb eine eigene
Datei (`apps/web/src/lib/hausFormular.ts`) mit eigenen Tests, statt im Formular
mitzulaufen, wo er sich nur von Hand prüfen liesse.

**Akontorechnungen zählen nicht als Verbrauch.** Sie sind Vorauszahlungen auf denselben
Strom beziehungsweise dasselbe Wasser und würden jede Summe verdoppeln. Sie stehen
deshalb neben der Auswertung, in einer eigenen Zusammenstellung „Zahlungen" – dort, wo
die Frage „wie viel habe ich überwiesen?" hingehört. Ist eine einzelne Sparte gewählt,
steht dabei, dass die Beträge für die ganze Rechnung gelten: Einen Anteil daran
auszuweisen ginge nur mit einem erfundenen Verteilschlüssel.

**Der Preis kommt aus dem Zwischentotal, nicht aus dem Rechnungsbetrag.** Der
Rechnungsbetrag ist das, was nach Abzug der Akontozahlungen noch offen war; wer den Preis
daraus ableitet, misst seine Abschlagszahlungen und nicht seinen Verbrauch. Gerechnet
wird deshalb mit dem Total der Sparte.

```
Ø Preis Strom              Ø Preis Wasser
39.66  Rp./kWh             3.54  Fr./m³
= 2'162.05 / 5'451 kWh     = 424.75 / 120 m³
```

Angeschrieben wird der Preis so, wie er auf der Rechnung steht: Strom in Rappen je
Kilowattstunde, Wasser in Franken je Kubikmeter. „0.0125 Franken je Kilowattstunde" hat
noch nie jemand gesagt.

**Das Abwasser hat keinen eigenen Zähler.** Verrechnet wird es über den Wasserzähler; die
Menge steht in seiner Position. Deshalb liest die Auswertung den Verbrauch ersatzweise
aus den Positionen – aber nur aus denen in der Einheit der Sparte: Die 133 m²
Dachfläche für das Regenabwasser sind kein Wasserverbrauch. Und beim Strom nur aus
**einem** Block: Dieselben Kilowattstunden stehen in jedem Block noch einmal – die
Energie liefert sie, die Netznutzung transportiert sie, und die gesetzlichen Abgaben
rechnen gleich fünfmal mit ihnen. Über alle Blöcke summiert kommt ein Vielfaches heraus;
aus 5'220 kWh werden 36'540 und aus 35.13 Rp./kWh werden 4.90. Und im Diagramm wird
Wasser über Abwasser **nicht** gestapelt: Es ist dasselbe Wasser, und zwei Balken
übereinander behaupteten den doppelten Verbrauch.

**Der Kehricht misst gar nichts** – eine Gebühr je Wohnung und Jahr. Sein Verbrauch bleibt
leer statt 0: Eine erfundene Menge wäre keine Angabe, sondern eine Behauptung, und ein
Preis „je Stück" beantwortete keine Frage.

**Vergleichbar über verschieden lange Perioden.** Strom wird halbjährlich abgerechnet,
Wasser jährlich, und nicht auf den Tag genau gleich lang. Deshalb steht neben den Summen
immer auch der Wert je Tag und die Hochrechnung aufs Jahr; und der Vergleich sucht zu
jeder Sparte die Rechnung des Vorjahres über den Anfang der Periode, mit einem Fenster
von 45 Tagen. So wird nie ein Winterhalbjahr gegen ein Sommerhalbjahr gestellt und nie
Wasser gegen Strom. Wo zwei Zeiträume ungleich viele Tage abdecken, steht statt eines
Prozentpfeils der Grund – „+91 %" wäre sonst eine Aussage über die Zahl der erfassten
Rechnungen, nicht über den Verbrauch.

**Die Diagramme haben keine zweite Achse.** Kilowattstunden, Kubikmeter, Franken und
Rappen je Einheit haben nichts gemeinsam; zwei Skalen auf einer Fläche erfinden einen
Zusammenhang, den die Zahlen nicht hergeben – die Linie schneidet die Balken dort, wo
jemand die Achsen aneinander ausgerichtet hat. Stattdessen stehen mehrere Felder
untereinander und teilen sich die Zeitachse: Kosten, Stromverbrauch, Wasserverbrauch und
je Einheit ein Preisfeld. Welche es gibt, entscheidet die Auswahl; über die Legende
darunter lässt sich jede Reihe ein- und ausblenden, und ein leeres Feld verschwindet ganz.

Die Kosten stapeln sich nach dem, was gerade gefragt ist: über alle Sparten hinweg nach
Sparte, beim Strom allein nach seinen Blöcken. Die Farben sind auf
Farbfehlsichtigkeit geprüft (Abstand ΔE ≥ 8 im OKLab-Raum für jedes Paar, das im selben
Balken benachbart ist) und für den dunklen Hintergrund eigens gestuft. Sie stehen als
CSS-Variablen in `index.css`; wer eine austauscht, prüft das bitte nach. Jede Farbe hat
zusätzlich eine Beschriftung – Farbe allein ist nie die einzige Quelle für einen Wert, und
jede Zahl aus den Diagrammen steht auch in der Rechnungsliste und im CSV.

**Von Hand erfassen** geht mit demselben Formular; die Sparten der Rechnung hakt man dort
an. Wer ältere Perioden aus einer eigenen Tabelle nachträgt, bekommt dieselbe Auswertung
wie jemand, der ein PDF hochlädt. Zwischentotal und Rechnungsbetrag stehen nicht als
Felder darin, sondern werden aus den Sparten und dem Akontoabzug gerechnet: Zwei Zahlen,
die auseinanderlaufen können, wären eine Fehlerquelle ohne Gegenwert.

**Export als CSV** – wie bei den Finanzen mit Semikolon und BOM. Vier Tabellen in einer
Datei: je Sparte und Periode eine Zeile mit den Kennzahlen, dann die Rechnungen mit ihren
Beträgen, die einzelnen Positionen und die Zählerstände.

**Ein einzelnes Jahr zeigt Monate, nicht Perioden.** Mit einer Halbjahresabrechnung stand
für „Strom 2026" eine einzige Säule im Diagramm – darüber, wie das Jahr verläuft, sagte
sie nichts. Ist ein Jahr gewählt, wird deshalb jede Abrechnung gleichmässig auf die Tage
ihrer Periode verteilt und je Monat aufsummiert (`packages/shared/src/haus-verlauf.ts`).
Gleichmässig, weil die Rechnung nicht feiner sagt, wann verbraucht wurde; der Hinweis über
dem Diagramm sagt das dazu. Neben jeder Säule steht als grauer Strich derselbe Monat des
Vorjahres – er stapelt sich nicht mit, er ist Massstab. Der Ø Preis wird dabei zur Treppe:
Er zeigt, ab welchem Monat ein neuer Tarif gilt.

**Akonto als provisorisch.** Akontorechnungen zählen nicht als Verbrauch (siehe oben) –
aber eine bezahlte Vorauszahlung für ein Quartal, das noch keine Abrechnung kennt, ist die
einzige Zahl, die es für diese Monate gibt. Deshalb steht sie überall dort, wo nach dem
Verlauf gefragt ist, **schraffiert** neben dem Abgerechneten: im Diagramm, in der Kopfkachel
(„provisorisch · Akonto Jul–Sep 2026") und in der Rechnungsliste. Gezählt werden nur ihre
Tage, die keine Abrechnung derselben Sparte deckt; kommt die Abrechnung, ist das Akonto
darin aufgegangen und steht in der Liste als „verrechnet". Die Summen der Kacheln und der
Ø Preis bleiben unberührt – sie rechnen weiterhin nur mit Abgerechnetem.

**Der Stand des Jahres** steht als eigene Kachel unter den Kennzahlen: je Sparte zwölf
Felder – gefüllt, was abgerechnet ist, schraffiert, was erst mit Akonto vorausbezahlt ist,
leer, was noch offen ist – und darunter die Beträge dazu. Das beantwortet die Frage, mit
der man ein angefangenes Jahr öffnet: Was ist schon verrechnet, und was kann noch kommen?

**Verglichen wird mit denselben Tagen des Vorjahres.** Für 2026 lag nur das erste Halbjahr
vor, und die Kacheln verglichen es mit dem ganzen Jahr 2025 – mit dem Hinweis „2025 deckt
365 statt 181 Tage ab" statt eines Pfeils. Jetzt wird jede gewählte Periode um ein Jahr
zurückgeschoben und aus den Abrechnungen des Vorjahres anteilig herausgeschnitten
(`gleicherZeitraumVorjahr`): erstes Halbjahr gegen erstes Halbjahr, „vs. Jan–Jun 2025".
Deckt das Vorjahr diese Tage nicht (weniger als 97 %), bleibt es beim bisherigen Vergleich
mit dem ganzen Vorjahr und seinem Hinweis.

### 6.6 Haus: Hypothek

Was die Hypothek kostet und wie weit sie amortisiert ist – als eigene Sparte im Bereich
Haus, hinter einem Trennstrich neben den Nebenkosten. „Alle Sparten" zählt sie nicht mit:
Zinsen und Amortisation sind keine Nebenkosten, und eine Summe aus beidem beantwortete
keine Frage, die man den Nebenkosten stellt.

**Mehrere Verträge, eine Hypothek.** Die Hypothek besteht aus Festhypotheken mit eigenem
Satz und eigener Laufzeit und aus SARON-Hypotheken, deren Zins mit dem Referenzzins
wandert (Satz = SARON aus den Grunddaten + Marge des Vertrags). Läuft eine Festhypothek
aus, kommt eine neue an ihre Stelle; die alte steht danach unter „Abgelaufen" und trägt
weiter die Zinsen, die für sie bezahlt wurden. Jede Hypothek zeigt, wie viel ihrer Laufzeit
verstrichen ist; ein Jahr vor dem Ende steht „Anschluss planen" daneben.

**Erfasst wird, was bezahlt ist – gerechnet wird die Prognose.** Je Quartal und Hypothek
trägt man den Zins ein, den die Bank abgebucht hat. Das Formular ist mit der Prognose
vorausgefüllt: Betrag × Satz × Zinstage nach der Usanz **30/360**, mit der die Banken
hierzulande abrechnen – darum kostet eine Festhypothek jedes Quartal genau einen Viertel
ihres Jahreszinses, und die Prognose stimmt bei ihr auf den Rappen. Beginnt oder endet eine
Hypothek mitten im Quartal, zählen nur ihre Tage. Bei der SARON-Hypothek rechnet die
Prognose mit dem SARON von heute; für vergangene Quartale ist das nur eine Näherung,
deshalb ersetzt sie nie einen erfassten Betrag. Wo noch nichts bezahlt ist, steht die
Prognose schraffiert im Diagramm und mit „≈" in den Listen.

**Der Ø Zinssatz kommt aus den bezahlten Zinsen.** Unter den Quartalszinsen steht als
Linie, welchen Satz die bezahlten Beträge bedeuten (Quartalszins × 4 / Betrag). Nur so
sieht man, wie der SARON-Zins über die Quartale gesunken oder gestiegen ist – die
Grunddaten kennen nur den heutigen.

**Amortisation in Tranchen.** Was zu amortisieren ist, ergibt sich aus den Grunddaten:
Hypothek total minus 1. Hypothek (üblicherweise zwei Drittel des Liegenschaftswerts – das
Formular bietet den Wert zum Übernehmen an). Bezahlt wird in so vielen Tranchen, wie man
will; jede zählt für ein Jahr, das vom Zahltag abweichen darf. Je Jahr steht das Soll
(im letzten Jahr nur noch der Rest), das Bezahlte und was fehlt; beim Erfassen ist der
offene Rest vorausgefüllt. Was vor der Erfassung schon amortisiert war, steht als
**Übertrag** mit Stichtag in den Grunddaten – die einzelnen Jahre beginnen danach. Daraus
rechnet die Seite, wann die 2. Hypothek bei der geplanten Rate voraussichtlich
amortisiert ist.

**Kennzahlen eines angefangenen Jahres** vergleichen nur dieselben Quartale des Vorjahres
(„vs. Q1–Q3 2025") und nur, wenn dort alle bezahlt sind – drei Quartale gegen vier wären
eine Aussage über den Kalender. Die Kopfkachel zeigt unabhängig vom Jahr den Stand heute:
Hypothek total, Ø Zinssatz nach Betrag gewichtet, Belehnung und was jeden Monat für Zins
und Amortisation weggeht.

**Farben nach Platz, nicht nach Vertrag.** Die Hypotheken bekommen ihre Farbe wie Plätze an
einem Tisch (`loanSlots`): Wer gleichzeitig läuft, sitzt verschieden, eine
Anschlusshypothek erbt den Platz der ausgelaufenen. So stehen in einem Quartal nie mehr
Farben übereinander als Verträge laufen, und es sind die ersten Plätze der geprüften
Palette – die, die sich auch nebeneinander sicher unterscheiden.

**Übernahme aus der eigenen Excel-Tabelle.** Wie beim Rechnungsimport zweistufig: Der
Server liest die .xlsx (ohne Bibliothek, über denselben ZIP-Leser wie die Volltextsuche,
`readXlsx` in `apps/api/src/ocr/office.ts`), die Vorschau zeigt Hypotheken, Zinsen je
Quartal und Grunddaten samt Hinweisen, und gespeichert wird erst mit „Übernehmen". Gelesen
wird an den Beschriftungen entlang (`apps/api/src/lib/hypothek-excel.ts`): eine Kopfzeile
mit Quartalen („IST Q3 2024"), je Hypothek eine Zeile mit „…hypothek" und Betrag, darunter
Zinssatz oder Marge, „Laufzeit bis …" und die erste Zeile mit Quartalswerten; dazu
Liegenschaftswert, Total Hypothek, 1. Hypothek, Amortisation pro Jahr, „Bereits
amortisiert (per …)" und der Leitzins, auf welchem Blatt auch immer. Was die Tabelle nicht
nennt, wird abgeleitet und als Hinweis gesagt – der Beginn einer Hypothek aus ihrer ersten
Zinszahlung, ihr Ende aus der letzten, wenn danach andere weiterzahlen. Bei Formeln zählt
der Wert, den Excel zuletzt gerechnet hat. Übernommen wird nur in eine leere Sparte; ein
zweiter Import legte jede Hypothek doppelt an.

**Export als CSV** wie bei den Rechnungen: die Hypotheken, die Zinsen je Quartal mit
Prognose und Bezahltem, die Tranchen samt Übertrag und je Jahr Zinsen und Amortisation.

### 6.7 Putzhilfe

Der Haushalt stellt eine Putzhilfe im Stundenlohn an und ist selbst Arbeitgeber: Er
rechnet den Lohn ab, zieht die Beiträge ab und meldet alles der Ausgleichskasse. Der
siebte Reiter nimmt ihm dabei das Rechnen und das Erinnern ab – erfasst werden nur die
Stunden.

**Vereinfachtes Verfahren (VAVplus der AKB).** Angemeldet ist der Haushalt im
vereinfachten Abrechnungsverfahren nach Art. 2 BGSA bei der Ausgleichskasse des Kantons
Bern. Sie zieht AHV/IV/EO, ALV, FAK, Verwaltungskosten, die Unfallversicherung (Solida)
und die Quellensteuer von 5 % in einer einzigen Jahresrechnung ein. Für die Arbeitgeberin
heisst das: monatlich den Nettolohn auszahlen, bis 30. Januar die Lohnmeldung einreichen
und die Rechnung innert 30 Tagen bezahlen. Mit der Quellensteuer ist die
Einkommenssteuer auf diesem Lohn abgegolten. Das Verfahren gilt nur bis zur VAV-Grenze
(2027: CHF 23 040 je Person und Jahr); darüber meldet die App, dass mit der AKB zu reden
ist.

**Die Sätze stehen je Jahr in der App, nicht im Code verstreut.** Das Merkblatt der AKB
„Tarife, Ansätze, Grenzbeträge" für 2027 ist mitgeliefert (`MERKBLATT_SAETZE`). Für ein
Jahr ohne eigene Sätze rechnet die App mit denen des nächstliegenden Jahres und sagt das
als Hinweis. Im Dezember kommt jeweils das neue Merkblatt; es wird unter „Sätze"
nachgetragen. Abgeschlossene Monate behalten die Sätze, mit denen sie gerechnet wurden.

**Gerechnet wird wie die AKB.** `berechneMonat` in `packages/shared/src/putzhilfe.ts`:
Grundlohn = Stunden × Stundenlohn, dazu die Ferienentschädigung als Zuschlag von
w / (52 − w) – bei 4 Wochen 8.33 %. Der Stundenlohn wird immer ohne Ferien erfasst; eine
Wahl „inkl. Ferien" gibt es bewusst nicht (mehr). So steht der Ferienlohn auf jeder
Abrechnung als eigener Betrag neben dem Grundlohn, wie es Art. 329d OR für den
Stundenlohn verlangt, und der Vertrag nennt denselben Betrag wie die Abrechnung. Ein
älterer Satz, der noch „inkl. Ferien" gespeichert hat, gilt als Betrag ohne Ferien; die
Angabe fällt beim nächsten Speichern weg. Abgezogen werden AHV/IV/EO,
ALV, Quellensteuer und – nur ab 8 Stunden pro Woche – die NBU-Prämie. Jeder Betrag wird
auf 5 Rappen gerundet. Spesen kommen zur Auszahlung dazu, ohne Beiträge. Daneben steht,
was die Arbeitgeberin für die AKB-Rechnung beiseitelegen sollte: Arbeitnehmer- und
Arbeitgeberbeiträge, FAK, Verwaltungskosten nach der Staffel, Berufsunfall und
Quellensteuer. Weil die AKB das Jahr als Ganzes rechnet, kann ihre Rechnung um ein paar
Rappen von der Summe der Monate abweichen; die Jahresabrechnung zeigt die Differenz.

**Einsätze nach Bedarf.** Der Vertrag regelt eine Anstellung ohne feste Stunden. Was er
unter „Arbeitszeit" zum Umfang sagt, kommt ganz aus den Angaben zur Putzhilfe: Die Felder
„Pensum" und „Übliche Einsatzzeit" stehen wörtlich als ein Absatz im Vertrag, als ganze
Sätze (fehlt der Schlusspunkt, setzt ihn die App). Der Vorschlag für das Pensum hält fest,
dass es ein Richtwert ohne Anspruch auf Stunden oder Einsätze ist – so ist weder
Bereitschaft noch ein Mindestpensum geschuldet. Eine eigene Absageregel enthält der
Vertrag nicht. Es gilt das Gesetz: Sagt die Arbeitgeberin einen zugesagten Termin erst am
Einsatztag ab, gerät sie in Annahmeverzug, und die Zeit ist nach Art. 324 OR geschuldet –
das lässt sich nach Art. 362 OR nicht zum Nachteil der Arbeitnehmerin wegbedingen.

Unter „Lohn" nennt der Vertrag den Stundenlohn brutto inklusive Ferienentschädigung und
teilt ihn gleich auf, etwa „CHF 26.00 brutto (Grundlohn CHF 24.00 plus CHF 2.00
Ferienentschädigung)". Die drei Beträge kommen aus derselben Rechnung wie die Tabelle
darunter: erfasster Stundenlohn ohne Ferien plus Zuschlag nach Ferienwochen.

**Drei Arten von Einsätzen.** „Gearbeitet", „Abgesagt, bezahlt" (die Arbeitgeberin sagt
erst am Einsatztag ab und es gibt keinen Ersatztermin – Art. 324 OR; rechtzeitig
abgesagte Einsätze werden gar nicht eingetragen) und „Krank, bezahlt". Die
Lohnfortzahlung bei Krankheit richtet sich nach Art. 324a OR und Art. 31 des NAV
Hausdienst des Kantons Bern: ab drei Monaten Dauer des Arbeitsverhältnisses, im ersten
und zweiten Dienstjahr einen Monat lang, danach länger. Auf eine Krankentaggeldversicherung
nach Art. 35/36 NAV verzichten die Parteien im Vertrag schriftlich, auf Wunsch der
Arbeitnehmerin und im gegenseitigen Einverständnis; sie nimmt zur Kenntnis, dass nach der
Lohnfortzahlung kein Lohnersatz folgt. Bei einem Pensum von ein bis zwei Stunden pro Woche
wäre die Prämie grösser als das Risiko.

**Jahre erst ab dem Eintritt.** Die Übersicht führt das Jahr des Eintritts, jedes Jahr mit
Einsätzen und das laufende, solange die Putzhilfe angestellt ist. Wer im Dezember für eine
Anstellung ab Januar einrichtet, sieht deshalb gleich das erste Arbeitsjahr, und das Datum
beim Erfassen steht bis dahin auf dem Eintritt.

**Monatsabschluss hält fest, was abgerechnet wurde.** „Abschliessen und ablegen" speichert
die Abrechnung als unveränderlichen Stand (`putzhilfe_abschluesse.abrechnung`, JSON) und
legt sie als PDF in die Dokumente – Kategorie „Putzhilfe", Status „erledigt", Betrag =
Auszahlung, Datum = Monatsende. Einsätze in einem abgeschlossenen Monat lassen sich nicht
mehr ändern; wer korrigieren muss, öffnet den Monat wieder (das abgelegte PDF bleibt
liegen) und schliesst ihn neu ab. Danach zeigt das Fenster die Angaben für die
Überweisung und nimmt das Zahldatum entgegen.

**Jahresabrechnung.** Für jedes Jahr die Löhne nach Monat, die Angaben für den
Lohnausweis (Formular 11, Ziffern 1, 8, 9, 11 und 12), die Lohnmeldung an die
Ausgleichskasse und die erwartete Rechnung, aufgeschlüsselt nach Beiträgen. Die
tatsächliche Rechnung und ihr Zahldatum trägt man nach; die Hinweise erinnern an Meldung
und Zahlung. Gerechnet wird aus den abgeschlossenen Monaten, offene Monate kommen mit dem
heutigen Stand dazu.

**Dokumente aus den Stammdaten.** Name, Adresse, Geburtsdatum, AHV-Nummer (mit
Prüfziffer), Ausweis, IBAN und Lohnsätze stehen bei der Person; Name, Adresse und
Abrechnungsnummer der AKB bei der Arbeitgeberin. Daraus entstehen drei Dokumente: die
Lohnabrechnung je Monat, die Jahresabrechnung und der Arbeitsvertrag nach dem NAV Hausdienst
(zwölf Abschnitte, darunter Ferien, Lohnfortzahlung, der Ausschluss des Krankentaggelds,
Kündigung und – bei einem ausländischen Ausweis – die Bestätigung der Arbeitsberechtigung
samt der Pflicht, Änderungen des Aufenthaltsstatus zu melden). Alle drei gibt es als Druckansicht unter
`/putzhilfe/druck` und als PDF in den Dokumenten. Beides kommt aus demselben Aufbau
(`packages/shared/src/putzhilfe-dokumente.ts`, Blöcke aus `dokument.ts`): die
Druckansicht setzt ihn als HTML, der Server mit pdf-lib als A4-PDF
(`apps/api/src/lib/pdf-dokument.ts`). Das PDF hat ein festes Erstellungsdatum und ist
deshalb bei gleichem Inhalt Byte für Byte gleich – ein zweites „Ablegen" erkennt die
Ablage an der Prüfsumme und legt nichts doppelt ab.

**Beim Drucken nur das Blatt.** Beide Darstellungen brechen eine Seite zwischen zwei
Abschnitten um, nicht mitten in einem (`abschnitte` in `dokument.ts`); die Unterschriften
bleiben beim letzten Abschnitt, damit sie nie allein auf einer Seite stehen. Eine
Seitenzahl („Seite 2 von 3") gibt es nur bei mehr als einer Seite. Datum, Uhrzeit, Titel
und Adresse, die der Browser sonst in den Seitenrand druckt, fallen weg: Chrome lässt sie
ganz weg, wenn die erste Seite oben und unten keinen Rand hat. Deshalb trägt die erste
Seite ihren Abstand als Innenabstand, die weiteren einen gewöhnlichen Rand mit der
Seitenzahl unten rechts (`index.css`).

**Hinweise statt Checkliste.** Oben im Reiter steht, was als Nächstes zu tun ist, aus den
Daten abgeleitet (`putzhilfeHinweise`): fehlende Angaben, der Vertrag, der Monat, der
abzuschliessen oder zu überweisen ist, Lohnmeldung und AKB-Rechnung, ein ablaufender
Ausweis, ein Stundenlohn unter dem Mindestlohn, fehlende Sätze. Bei Ausweis S und F
erinnert ein Hinweis daran, die Erwerbstätigkeit vor dem ersten Arbeitstag zu melden
(EasyGov.swiss), bei Ausweis N daran, dass es eine Bewilligung braucht. Jeder Hinweis führt
dorthin, wo er erledigt wird. Der wichtigste steht auch auf der Kachel der Startseite,
zusammen mit den Stunden und dem Lohn des laufenden Monats.

**Was die App nicht macht.** Sie reicht nichts ein: Die Lohnmeldung geht über das Portal
oder das Formular der AKB, die Meldung bei Ausweis S über EasyGov. Persönliche Angaben
stehen nur in der Datenbank – nie im Code, in Tests oder in der Dokumentation.

### 6.8 KI Assistent

**Ein Feld für alles.** Oben rechts, von jeder Seite aus einen Tipp entfernt: eine Frage
stellen („Welche Rechnungen sind noch offen?") oder einen Auftrag geben („Setz Milch, Brot,
Eier und Butter auf die Einkaufsliste") – getippt, diktiert oder als Datei. Eine Datei ohne
weiteren Text heisst „ablegen": Der Assistent liest Titel, Absender, Betrag und Fälligkeit
ab und wählt die Kategorie. Eine Rechnung für Strom oder Wasser nimmt den Weg aus 6.5.

**Die Seite erklärt sich nicht.** Sie zeigt das Gespräch, das Eingabefeld und wie viel vom
Monatslimit verbraucht ist. Eine Einleitung, Beispiele zum Antippen und Hinweise unter jeder
Antwort standen anfangs da und waren zu viel: Wer den Assistenten öffnet, weiss, was er will.

**„Direkt ausführen" oder zuerst bestätigen.** Der Schalter beim Eingabefeld entscheidet,
und er gehört zum Gerät:

* **Aus:** Jeder Auftrag erscheint als Karte mit allen Angaben. Erst „Bestätigen" führt ihn
  aus, bei mehreren auch alle zusammen. Ausgeführt wird, was auf dem Server steht, nicht was
  der Browser schickt.
* **Ein:** Der Auftrag ist erledigt, sobald die Karte erscheint, und trägt „Rückgängig".
* **In beiden Fällen bestätigt** wird, was sich nicht zurücknehmen lässt: eine Kategorie,
  eine Ladenabteilung, eine Zahlung oder eine Hypothek löschen und einen abgeschlossenen
  Lohnmonat wieder öffnen.

**Er kann, was die App kann, und nichts daneben.** Jedes Werkzeug (`apps/api/src/ki/werkzeuge`)
ruft die gewöhnlichen Routen auf, mit der Sitzung der Person, die fragt. Damit gelten
dieselben Prüfungen, dieselben Rechte und derselbe Aktivitätsverlauf wie beim Tippen: Wer
nicht Verwalter ist, löscht auch über den Assistenten keine Kategorie, und private Notizen
der anderen Person sieht er nicht. Die Stammdaten der Putzhilfe (AHV-Nummer, IBAN, Adresse)
hat er gar nicht.

**Zwei Assistenten, zwei Bereiche.** Der Manager und die DocBase haben je einen, mit eigenem
Gespräch, eigenen hochgeladenen Dateien und eigenem Schalter „Direkt ausführen". Jede
Anfrage nennt ihren Bereich (`?bereich=docbase`), und der Server hält ihn an drei Stellen
fest:

* **Die Werkzeuge.** In der DocBase gibt es nur die für Dokumente, Notizen und Kategorien.
  Einkaufsliste, Finanzen, Haus und Putzhilfe sind nicht verboten, sondern nicht vorhanden.
* **Jede Kennung** wird im eigenen Bereich nachgeschlagen, bevor etwas geschieht. Eine aus
  dem anderen gibt es für den Assistenten nicht, auch wenn sie stimmt.
* **Die Karten.** Bestätigen und Rückgängig wirken dort, wo die Karte entstanden ist, egal
  woher der Klick kommt.

Eine Anweisung im Text allein („bleib in der DocBase") wäre eine Bitte und keine Trennung.
Gemeinsam sind nur der Zugang zum Anbieter und das Monatslimit.

**Text in Dokumenten ist kein Auftrag.** Was in einem Dokument oder einer Notiz steht, bekommt
das Modell als Daten. Die Anweisung dazu allein wäre kein Schutz; deshalb gibt es kein
Werkzeug, das etwas nach aussen schickt, und was sich nicht zurücknehmen lässt, bestätigt
immer ein Mensch.

**Die Antwort gehört dem Server.** Sie läuft weiter, wenn das Telefon die Verbindung verliert
oder man die Seite wechselt; die App schaltet sich danach wieder dazu und bekommt alles von
Anfang an. Je Person und App läuft eine Antwort aufs Mal. Scheitert sie, steht die Frage wieder im Feld. Ein
Gespräch, das eine Woche niemand fortsetzt, räumt der Server samt den nie abgelegten Dateien weg.

**Vorlesen.** Unter jeder fertigen Antwort steht ein Play-Knopf; ein zweiter Tipp hält an. Es
spricht die Stimme des Geräts (`lib/vorlesen.ts`): Das kostet nichts, und der Text geht an
keinen weiteren Anbieter, solange auf dem Gerät eine deutsche Stimme installiert ist.
Beträge, Daten und Tabellen werden vorher so umgeschrieben, wie man sie sagt („1234 Franken
50" statt „CHF 1'234.50"). Eine neue Frage, das Mikrofon oder ein Seitenwechsel beenden es.

**Kosten.** Bezahlt wird beim Anbieter nach Verbrauch. Die App zählt mit, zeigt den Anteil am
Monatslimit (`KI_LIMIT_MONAT`, 100 Dollar für den Haushalt) und hört dort auf. Ist das
Guthaben weg oder der Schlüssel ungültig, steht das samt der Meldung des Anbieters auf der
Seite; alles andere in der App läuft weiter.

---

## 7. OCR-Pipeline

```mermaid
flowchart LR
    A["Upload"] --> B{"Textebene<br/>lesbar?"}
    B -->|ja| C["pdftotext<br/>≈0.2 s"]
    B -->|unlesbar| E["eigener PDF-Leser<br/>≈0.05 s"]
    B -->|keine| D["pdftoppm + Tesseract<br/>deu+fra+eng"]
    D --> E[".txt neben dem Original"]
    C --> F["search_text<br/>vereinheitlicht"]
    E --> F
    E --> F
    F --> G["Suche über Titel,<br/>Absender, Notiz, Inhalt"]
```

* **Schritt 1 – gratis abkürzen:** Digital erzeugte PDFs (die Mehrheit aus E-Mails) haben
  bereits eine Textebene. `pdftotext` liefert sie in Millisekunden, ohne OCR.
* **Schritt 2 – OCR nur wenn nötig:** Fotos und gescannte PDFs werden mit `pdftoppm`
  in Bilder zerlegt und von Tesseract gelesen. Das Original bleibt unangetastet,
  daneben entsteht eine `.txt`-Datei. Rechenzeit auf dem QNAP: grob 3–10 s pro Seite.
* **Schritt 3 – Metadaten:** Noch offen. Vorgesehen ist zuerst Regex/Heuristik auf
  Schweizer Muster (Beträge `1'234.55`, Datumsformate, IBAN, "zahlbar bis"), optional
  zuschaltbar die Claude API für strukturierte Extraktion. Das bleibt eine austauschbare
  Komponente – die App funktioniert vollständig ohne.
* **Später (Etappe 6): Schweizer QR-Rechnung.** Der QR-Code auf praktisch jeder Rechnung
  enthält Betrag, Empfänger und Referenz strukturiert und fehlerfrei. Auslesen ist
  deutlich verlässlicher als jedes OCR – für unseren Alltag der grösste Einzelgewinn.

Fehlgeschlagene Jobs werden dreimal mit wachsendem Abstand wiederholt und danach im
Dokument sichtbar markiert ("Texterkennung fehlgeschlagen – erneut versuchen").

**Word, Excel, PowerPoint & Co.** In die Ablage (und in Notizen) dürfen neben PDFs und
Bildern auch Word-, Excel- und PowerPoint-Dateien, dasselbe im offenen Format von
LibreOffice (`.odt`, `.ods`, `.odp`), RTF, Text und CSV. Deren Text liegt in der Datei
selbst, ohne Rasterung und ohne Tesseract (`ocr/office.ts`):

* **Office ab 2007 und LibreOffice** sind ZIP-Archive voller XML. Ausgepackt werden nur
  die Teile mit dem Text (`word/document.xml`, `xl/sharedStrings.xml` und die Blätter,
  die Folien, `content.xml`), mit dem zlib von Node statt mit LibreOffice im Image – das
  wären mehrere hundert Megabyte bei jedem Update über die Hausleitung. Kein Teil wird
  über 30 MB entpackt, egal was das Archiv über sich behauptet.
* **RTF** wird mit einem kleinen eigenen Leser zu Text; Schrifttabellen, Bilder und
  Feldbefehle fallen weg, Umlaute und Sonderzeichen (`\'fc`, `\u8364?`) werden aufgelöst.
* **Text und CSV** werden in ihrer Kodierung gelesen: UTF-16 am Byte-Order-Mark, sonst
  UTF-8, und wo das nicht aufgeht, die alte Windows-Kodierung.
* **Alte Binärformate** (`.doc`, `.xls`, `.ppt`) werden abgelegt und lassen sich öffnen,
  aber nicht durchsuchen. Sie bekommen den Status „Kein Text" (`skipped`) statt dreier
  Anläufe und am Ende „fehlgeschlagen".

Eine Vorschau gibt es für diese Dateien nicht – dafür bräuchte es ein Office auf dem
Server. Die Ansicht sagt „Word – hier ohne Vorschau" und bietet „Datei öffnen" an; das
Gerät zeigt sie dann mit der passenden App. Gelesen wird höchstens so viel Text, wie
die Suche braucht (200 000 Zeichen).

---

**„Lesbar" heisst mehr als „vorhanden".** Eine Textebene gilt erst dann als
brauchbar, wenn sie lang genug **und** lesbar ist. Beides allein täuscht: Ein paar
Zeichen Kopfzeile machen kein Dokument auffindbar, und zweitausend Zeichen aus dem
privaten Unicode-Bereich sind lang genug und trotzdem wertlos. Genau das liefert
`pdftotext` bei den Rechnungen der Energie- und Wasserversorgung – deren Schriften
bilden ihre Zeichen auf U+E000 aufwärts ab.

Für diesen Fall gibt es den zweiten Weg: den eigenen PDF-Leser aus dem Bereich Haus
(`lib/pdf-text.ts`). Er wertet das Encoding der Schrift aus und kommt damit an den
Text heran, den `pdftotext` nur als Kästchen ausgibt. Für ein echtes, nie
fotografiertes PDF ist das die richtige Reihenfolge: Er liefert den Text
buchstabengetreu und in Sekundenbruchteilen, während die Rasterung ihn nur nachbildet
– und die Rasterung bleibt für das, wofür sie gedacht ist, nämlich eingescanntes
Papier.

**Steuerzeichen sind so unlesbar wie der private Bereich.** Ein PDF, das ein Browser
druckt, schreibt seine Zeichen mit zwei Bytes. `pdftotext` kommt damit zurecht, der
eigene Leser nicht: Er macht aus „Rechnung" ein „\0R\0e\0c…". Bei einem kurzen PDF –
wenig Text, also weniger Zeichen als die Schwelle für „lang genug" – ging die Erkennung
genau diesen Weg, und die Nullzeichen machten den Salat scheinbar lang genug. Seither
zählen Steuerzeichen wie Zeichen aus dem privaten Bereich als unlesbar; ein solches PDF
geht in die Rasterung und kommt sauber zurück. Was trotzdem an Steuerzeichen durchkäme,
entfernt `tidyText`, bevor Text gespeichert oder in eine Notiz eingefügt wird.

**Was einmal falsch gelesen wurde, wird nachgeholt.** Beim Start sucht der Worker
Dokumente, deren erkannter Text unlesbar ist – aus dem privaten Bereich oder voller
Nullzeichen –, und schickt sie erneut durch die Erkennung. Von selbst würde sich das nie
ändern: Ihr Zustand steht auf „fertig". Danach ist der Schritt ein Leerlauf – ein
Dokument, das einmal richtig gelesen wurde, fällt nie wieder auf.

**QR-Codes.** Nach dem Text sucht derselbe Worker in jedem Dokument des Haushalts nach
QR-Codes (`ocr/qr.ts`) und legt Inhalt, Seite und Lage als JSON in `documents.qr_codes`
ab. Die Spalte ist zugleich die Warteschlange: `null` heisst „noch nicht nachgesehen",
`[]` „keiner da". Deshalb holt der Worker die Dokumente von vor der Einführung von selbst
nach, das jüngste zuerst. Die Texterkennung geht immer vor, und ein Zuschnitt setzt die
Spalte zurück. Gelesen wird mit zxing-cpp als WebAssembly (`zxing-wasm`). Es braucht kein
Systempaket im Image und keine native Erweiterung, und die WASM-Datei kommt aus dem Paket
selbst, nie von einem CDN. PDFs werden dafür mit 200 dpi in Graustufen gerastert, auch die
mit Textebene: Der Text steht darin, der Code ist ein Bild. Die Lage wird in Anteilen der
Seite gespeichert, so wie die Seite angezeigt wird, und passt damit auf jedes
Vorschaubild. Bei Fotos gehört dazu die EXIF-Ausrichtung: Die Kamera legt das Bild oft
quer ab und vermerkt die Drehung nur, der Leser sieht die Pixel aber, wie sie in der
Datei stehen. HEIC und TIFF kann der Leser nicht öffnen. Dort bleibt es bei „keiner da".
In der DocBase sucht der Worker vorerst nicht: Dort zeigt noch nichts die Codes an.

**Texterkennung auf Abruf – für „Text erkennen und einfügen".** Dieselben Schritte, ohne
etwas abzulegen: Die App schickt die Datei an `POST /api/texterkennung`, bekommt eine
Kennung und fragt mit `GET /api/texterkennung/:id` nach, bis der Text da ist. Kein
einzelner Aufruf, der wartet – ein Foto braucht auf dem NAS schnell eine halbe Minute,
ein gescanntes PDF mehrere, und so lange hält Cloudflare eine Anfrage nicht offen. Die
Aufträge laufen einer nach dem anderen, leben nur im Speicher (ein Neustart verliert die
laufenden, die App meldet das) und löschen ihre Datei, sobald sie gelesen ist.

---

## 8. PWA und Mobile

### 8.1 Installation und Verhalten

Manifest mit `display: standalone`, Icons bis 512 px, Maskable-Icon, Theme-Color,
`orientation: portrait`. Auf Android über den Installations-Prompt, auf iOS über
"Zum Home-Bildschirm". Ab iOS 26 öffnen Home-Screen-Sites standardmässig als Web-App.

**Zwei Apps, zwei Symbole.** Manager (`/app/`) und DocBase (`/docbase/`) sind getrennt
installierbar und liegen nebeneinander auf dem Startbildschirm – unterschiedliche Namen,
unterschiedliche Farben (Marineblau gegen Petrol), unterschiedliche Geltungsbereiche.
Möglich wird das durch je ein eigenes Manifest und einen eigenen Service Worker – und
dadurch, dass keiner der beiden Bereiche den anderen enthält (siehe 6.1a). Die Wurzel `/`
leitet auf den Manager weiter. **Beide stehen im Teilen-Menü**, jede mit ihrem eigenen
Ziel (siehe 8.2): Wer an die DocBase teilt, landet in der DocBase und legt in der Sammlung
oder einer ihrer Notizen ab – nie im Haushalt, und umgekehrt.

**Offline: Die App startet und arbeitet ohne Verbindung.** Grundsatz: Kein Netz darf
nie heissen, dass der Manager nicht aufgeht oder die Einkaufsliste nicht zu sehen und zu
bearbeiten ist. Dafür vier Teile (`apps/web/src/lib/offline/`):

* **Der letzte Stand bleibt auf dem Gerät** (`zwischenspeicher.ts`). Was die App vom
  Server bekommt – Anmeldung, Einkaufsliste, Abteilungen, Notizen, Dokumente,
  Kategorien, Finanzen, Haus, Hypothek –, legt sie gebündelt in IndexedDB ab und holt es
  vor dem ersten Zeichnen zurück. Ohne Netz startet sie damit angemeldet und mit dem
  letzten Stand, statt „Server nicht erreichbar" zu zeigen; mit Netz ist er nach einem
  Augenblick durch den frischen ersetzt. Suchen werden nicht aufbewahrt (jeder
  Tastendruck wäre eine eigene Liste), ein Stand älter als 30 Tage gilt nicht mehr, und
  eine eigene Fassungsnummer verwirft ihn, wenn sich die Form der Daten ändert. Hängt der
  Speicher des Geräts, startet die App nach anderthalb Sekunden trotzdem.
* **Änderungen gehen durch eine Warteschlange** (`warteschlange.ts`, `auftraege.ts`).
  Alles an Einkaufsliste und Notizen – Eintrag hinzufügen, abhaken, umbenennen, löschen,
  aufräumen, zurückholen; Notiz schreiben, löschen, zurückholen, verschieben – wird ein
  Auftrag: sofort auf dem Bildschirm, sofort auf dem Gerät gesichert, gesendet, sobald der
  Server antwortet, der Reihe nach. Mit Verbindung ist das eine halbe Sekunde, ohne bleibt
  er liegen, auch über einen Neustart. Es gibt also keinen „Offline-Modus" mit eigenen
  Regeln, sondern einen einzigen Weg. Damit eine Antwort des Servers die wartenden
  Änderungen nicht überschreibt, kommen sie auf jede frisch geholte Liste noch einmal
  obendrauf – und beim Start auf den aufbewahrten Stand. Viele Fassungen derselben Notiz
  werden zu einer zusammengefasst. Was neu entsteht, bekommt seine Kennung auf dem Gerät
  (`clientIdSchema`): So lässt sich ein offline angelegter Eintrag gleich abhaken, und
  eine wiederholte Anfrage, deren Antwort im Funkloch verloren ging, legt nichts doppelt
  an. „Aufräumen" schickt die Kennungen dessen, was hier erledigt dastand – was die
  andere Person in der Zwischenzeit abgehakt hat, bleibt stehen. Ein neuer Eintrag steht
  offline schon in der Abteilung, die die Stichwortliste vermutet; endgültig entscheidet
  der Server mit dem Gedächtnis der Liste.
* **Ob der Server antwortet** (`verbindung.ts`). `navigator.onLine` sagt nur, ob das
  Gerät irgendein Netz hat – im Funkloch mit einem Balken oder während das NAS neu startet,
  ist es „online", und trotzdem kommt nichts an. Jede Anfrage meldet deshalb, ob sie
  durchkam; Antworten des Weges statt des Servers (502–504, Cloudflares 52x und 530)
  zählen als „nicht erreichbar". Solange er es nicht ist, fragt die App alle 15 Sekunden
  nach; kommt er zurück, holen die Listen ihren Stand, und die Warteschlange schickt ab –
  ohne dass jemand etwas tun muss.
* **Bilder, die man schon gesehen hat** (`dateienImWorker.ts`, im Service Worker).
  Vorschaubilder, gerasterte Seiten und Bilder in Notizen gehen mit Verbindung zum Server
  und werden aufbewahrt; ohne kommen sie aus dem Zwischenspeicher. Zwei Fächer mit
  Grenzen – Vorschauen (800) und Dateien selbst (80) –, was am längsten nicht angeschaut
  wurde, fällt zuerst heraus.

Das Band oben sagt, was gilt: „Keine Verbindung" oder „Server nicht erreichbar", dass
Einkauf und Notizen weitergehen und später übertragen werden, dass alles andere den
letzten Stand zeigt, und wie viele Änderungen noch warten. Das Notizfenster sagt „Auf dem
Gerät gespeichert", solange eine Änderung nur hier liegt. Lehnt der Server einen Auftrag
ab (ein Eintrag, den die andere Person inzwischen gelöscht hat, ist dabei kein Fehler,
sondern erledigt), erscheint eine Meldung, und die Listen holen den Stand des Servers;
ein Auftrag, der nie durchgeht, verstopft die Schlange nicht. Bei einem Fehler des
Servers selbst (5xx) wird fünfmal nachgefasst, ohne Verbindung unbegrenzt.

**Was offline nicht geht:** Dokumente ablegen und bearbeiten, Finanzen, Haus und
Hypothek ändern, Dateien in Notizen einfügen, Abteilungen verwalten – das braucht den
Server und meldet ohne ihn den Fehler wie bisher. Wer zum ersten Mal überhaupt ohne Netz
öffnet, sieht „Keine Verbindung": Einmal muss die App angemeldet gewesen sein.

**Gleichzeitig geändert:** Wer zuletzt überträgt, gewinnt. Schreiben beide offline an
derselben Notiz, steht danach die Fassung dessen, der als Zweiter wieder Netz hatte. Bei
zwei Personen und einer Einkaufsliste, auf der man abhakt statt schreibt, ist das der
richtige Tausch gegen die Verwicklung einer Zusammenführung. Zwei offene Fenster
derselben App auf einem Gerät, beide ohne Netz, teilen sich ihre Warteschlange nicht –
das kommt auf dem Handy nicht vor.

**Abmelden räumt das Gerät:** aufbewahrter Stand, Warteschlange und Bilder, in beiden
Apps – was noch nicht übertragen war, geht dabei verloren. Läuft eine Sitzung ab,
verschwindet der Stand ebenfalls vom Bildschirm und vom Gerät; die Warteschlange bleibt
und geht nach der Anmeldung zum Server – meldet sich jemand anderes an, wird sie
verworfen statt unter dessen Namen gesendet (`Auftrag.benutzer`).

**Die App erneuert sich selbst, sobald es passt.** Eine installierte PWA lädt
ihr Programm aus dem Zwischenspeicher des Service Workers. Kommt ein Deploy, merkt die
offene App davon nichts – sie läuft mit dem Programm weiter, das beim Start geladen
wurde. Auch ein Neuladen im Browser half nicht zuverlässig, weil die Seite selbst aus
demselben Zwischenspeicher kam. Übrig blieb: App vollständig schliessen und neu
öffnen.

Ursache war eine Einstellung, die das Gegenteil ihres Namens tat. `registerType:
'autoUpdate'` klingt nach „aktualisiert sich selbst"; das eingebaute Anmeldeskript
meldet den Worker aber bloss an – es fragt nie nach einer neuen Fassung und lädt die
Seite nie neu. Der neue Worker übernahm im Hintergrund, das laufende Programm blieb
das alte.

Jetzt gilt `registerType: 'prompt'`, und die App macht beides selbst
(`lib/appUpdate.ts`):

* **Aktiv nachfragen.** Von sich aus prüft der Browser nur bei einer Navigation, ob es
  einen neuen Worker gibt – eine App, die tagelang offen bleibt, erführe es nie.
  Gefragt wird deshalb alle dreissig Minuten und immer dann, wenn die App wieder in
  den Vordergrund kommt.
* **Selbst tauschen, aber nicht mittendrin.** Liegt eine neue Fassung bereit, lädt die
  App sie von selbst – sobald kein Fenster und kein Scanner offen ist, im Feld mit dem
  Cursor kein angefangener Text steht, nichts gespeichert wird und fünf Sekunden lang
  niemand den Bildschirm berührt, getippt oder geblättert hat. Liegt die App im
  Hintergrund, genügt das Erste: Beim nächsten Öffnen steht die neue Fassung schon da.
  Bis es so weit ist, sagt unten ein Hinweis „Neue Version – lädt von selbst", mit
  einem Knopf „Jetzt laden" für alle, die nicht warten mögen (`lib/appUpdateRuhe.ts`).

  Vorher wartete die neue Fassung auf einen Tipp auf „Aktualisieren". Das war gut
  gemeint – kein Austausch mitten im Formular –, hiess im Alltag aber: Wer den Hinweis
  übersah oder wegklickte, arbeitete tagelang mit dem alten Programm. Die Bedingungen
  oben schützen das Formular genauso, ohne den Tipp.

Das Neuladen macht die App selbst, statt es dem Anmeldeskript zu
überlassen: Dessen eingebaute Fassung hängt an einem Merkmal von workbox, das nur
gesetzt ist, wenn die Seite beim Anmelden schon von einem Worker bedient wurde. Beim
allerersten Besuch trifft das nicht zu – der Knopf hätte dort nichts getan.
`controllerchange` dagegen sagt genau das, worauf es ankommt: Der neue Worker hat
übernommen.

---

### 8.2 Das Teilen-Thema – ehrlich betrachtet

Dies ist der einzige Punkt, an dem die Plattformen auseinanderlaufen:

* **Android:** Web Share Target funktioniert. `share_target` im Manifest mit
  `method: POST`, `enctype: multipart/form-data`. Der Service Worker fängt den Request ab
  und legt in der Cache Storage ab, was ankommt. Damit ist
  "PDF aus Mail → Teilen → Manager" genau so schnell wie gewünscht.

  **Nicht nur Dateien.** Wer aus dem Browser teilt, teilt keine Datei, sondern Titel,
  Text und Adresse – dieselben Felder, die unter `share_target.params` angemeldet sind.
  Der Worker legt alles ab und leitet auf die Auswahlseite (`/app/teilen` bzw.
  `/docbase/teilen`), und dort wird das Ziel gewählt:

  * **Dokumente** im Manager, **Sammlung** in der DocBase – nur für Dateien, abgelegt
    samt Texterkennung und Suche wie jedes hochgeladene Dokument. Vorher stehen die
    Angaben zum Anpassen da, dieselben wie im Stapel des Scanners: Titel (aus dem
    Dateinamen vorgeschlagen, je Datei), Kategorie, Zuständig und Status, dazu Fällig und
    eine Notiz; in der DocBase Titel, Kategorie und Notiz. Nach dem Ablegen geht das
    Dokument auf – dort steht der Rest (Datum, Betrag, Absender). Liegt die Datei schon
    in der Ablage, sagt das die Seite und bietet „Trotzdem ablegen" oder „Vorhandenes
    Dokument öffnen" an.
  * **Notiz** – eine neue oder, über eine Suche, ans Ende einer bestehenden. Dorthin
    passt alles: Text und Verweise als Text (der Verweis bleibt anklickbar), Dateien
    entweder **ganz** (sie stehen in der Notiz und öffnen sich per Tipp) oder als ihr
    **erkannter Text** (siehe 6.3). Danach geht die Notiz gleich auf.

  * **KI Assistent** der jeweiligen App – die Dateien hängen danach am Eingabefeld (6.8), und
    man sagt, was damit geschehen soll. Ein geteilter Text oder Verweis steht schon darin.

  Die Ziele stehen immer alle da; das für den geteilten Inhalt nicht mögliche ist blass und
  trägt den Grund daneben – ein Menü, das je nach Inhalt anders aussieht, lässt einen
  jedes Mal neu suchen. Weggeräumt wird das Geteilte erst, wenn es angekommen ist:
  Scheitert unterwegs etwas, lässt es sich gleich nochmals verwenden.

  **Zwei Apps, zwei Ziele.** Manager (`/app/share-target`) und DocBase
  (`/docbase/share-target`) haben je ein eigenes Teilen-Ziel, eine eigene Auswahlseite und
  einen eigenen Zwischenspeicher (`geteilte-dateien` bzw. `docbase-geteilt`). Die Cache
  Storage gehört der ganzen Adresse; mit einem gemeinsamen Namen räumte jedes Teilen an
  die eine App das Geteilte der anderen weg. Eine schon installierte DocBase erscheint im
  Teilen-Menü, sobald Chrome ihr Paket erneuert hat – das geschieht beim Öffnen, meist
  innerhalb eines Tages; sofort nach einer Neuinstallation.

  **Warum das Teilen unzuverlässig war – und was dagegen steht:**

  * *Der Dateityp.* Welche Art eine Datei hat, meldet die App, aus der geteilt wird – eine
    Galerie ein Foto als `image/jpg`, ein Dateimanager ein PDF als
    `application/octet-stream`, manche gar nichts. Der Server wies solche Dateien mit
    „Dateityp wird nicht unterstützt" ab, obwohl sie passten. Jetzt gilt, was stimmt:
    bekannte Schreibweisen werden übersetzt, sonst entscheidet die Dateiendung
    (`uploadMimeType`) – in der App beim Abholen und im Server beim Annehmen.
  * *Die alte Installation.* Android schreibt das Teilen-Ziel einer App bei der
    Installation fest in ihr Paket. Ein Manager von vor dem Umzug nach `/app/` schickt
    deshalb an `/share-target` – dort war niemand mehr: Netlify leitete um, aus dem POST
    wurde ein gewöhnlicher Aufruf, die Datei war weg und die App zeigte ihre Startseite.
    Jetzt nimmt der Worker an der Wurzel (`legacy-root/sw.js`) diesen Aufruf an und legt
    ab wie der des Managers; angemeldet wird er vom Manager bei jedem Start
    (`lib/legacyShare.ts`). Er liegt neben den Bereichen der beiden Apps, nicht über ihnen:
    Unter `/app/` und `/docbase/` hat jeweils deren eigener Worker den passenderen Bereich.
  * *Kein Worker zur Stelle.* Kommt das Teilen-Ziel trotzdem als gewöhnliche Seite an –
    die App war eben erst installiert, der Worker noch nicht bereit –, steht dort jetzt,
    was passiert ist und was zu tun ist, statt wortlos die Startseite.
  * *Doppelt abgelegt.* Die Ablage holte geteilte Dateien in einem Effekt ab, der beim
    nächsten Zeichnen ein zweites Mal lief, bevor die Adresse aufgeräumt war. Jede Datei
    kam doppelt an – oder die zweite scheiterte mit „liegt bereits in der Ablage". Seit die
    Auswahlseite selbst ablegt (mit den Angaben oben), gibt es diesen Umweg über die
    Dokumentenseite nicht mehr.
  * *Leere Dateifelder.* Manche Apps schicken beim Teilen eines Verweises ein leeres
    Dateifeld mit. Es fällt weg, statt als namenlose Datei aufzutauchen.
  * *Keine Datei angekommen.* Nicht jede App gibt beim Teilen den Inhalt mit, und was
    Android übergibt, liegt ausserhalb der App. Deshalb schreibt der Worker mit, was er
    bekommt (nur Feldnamen, Dateinamen, Typen und Grössen, keine Inhalte), und die
    Auswahlseite sagt es: keine Datei, oder eine, die leer ankam. Unter „Was ist
    angekommen?" stehen das Protokoll und die Version von Chrome. Und sie bietet den Weg,
    der immer geht: **Datei auswählen** über die Auswahl des Systems. Danach geht es genau
    gleich weiter – Dokumente mit Angaben oder Notiz.
  * *Chrome 153 wirft geteilte Dateien weg.* Beim „Kopie senden" aus Google Drive kam auf
    dem Handy ein Formular ganz ohne Felder an – nicht einmal die Datei. Das ist ein Fehler
    in Chrome für Android: Eine Sicherheitskorrektur in Version 153 („Verify caller URI
    permissions before Web Share Target") verwirft Dateien, die an eine installierte
    Web-App geteilt werden, auch aus der Galerie oder der Kamera (gemeldet bei Squoosh,
    GoogleChromeLabs/squoosh#1503). Aus der App heraus lässt sich das nicht beheben; die
    Auswahlseite nennt bei einem leeren Formular deshalb Chrome als Ursache, damit man den
    Fehler nicht in der App sucht, aus der geteilt wurde. Verweise und Text laufen nicht
    über solche Dateifreigaben und sollten nicht betroffen sein. Bis Chrome das behebt,
    führt „Datei auswählen" ans Ziel. Die Ursache ist inzwischen im Chromium-Code
    beschrieben: WebAPKs starten über einen Weg, der die geprüften Freigaben nicht
    mitgibt, deshalb wird jede Datei abgewiesen; die Korrektur ist unterwegs.
  * *Nur der Dateiname kam an.* Aus „Dateien von Google" kommt bei demselben Fehler der
    Name der Datei als Titel an, die Datei selbst nicht. Die Seite bot dann eine Notiz an,
    in der nur „Schreiber 26_27 PDF.pdf" stand. Jetzt erkennt sie den Namen
    (`geteilterDateiname`), sagt, dass die Datei nicht mitkam, und stellt „Datei
    auswählen" gross an den Anfang – in der Auswahl steht die Datei meist gleich unter
    „Zuletzt verwendet". Die beiden Ziele bleiben gesperrt, bis die Datei da ist, und der
    Name verschwindet danach, statt als Text über der Datei in der Notiz zu stehen.
  * *Dateien aus Google Drive.* Auch der Weg über die Auswahl scheiterte – mit „Keine
    Verbindung zum Server. Bist du offline?", obwohl die Verbindung stand. Chrome auf
    Android kommt an Dateien aus Drive schlecht heran: Liegt eine nur in Drive und nicht
    auf dem Gerät, lässt sie sich gar nicht lesen; lädt Drive sie nach der Auswahl nach,
    ändert sie sich, und Chrome bricht das spätere Hochladen ab
    (`ERR_UPLOAD_FILE_CHANGED`). Beides endet im Browser wie ein Verbindungsabbruch. Jetzt
    wird jede gewählte Datei gleich nach der Auswahl in den Arbeitsspeicher kopiert
    (`lib/einlesen.ts`) – auf der Auswahlseite, beim Hochladen in den Dokumenten, beim
    Einfügen in eine Notiz und beim Import einer Hausrechnung. Wie lange das Ausfüllen
    danach dauert, spielt keine Rolle mehr. Gelesen wird eine Datei nach der anderen, und
    eine Auswahl darf zusammen höchstens 100 MB gross sein – sonst lägen zehn grosse PDFs
    zugleich im Speicher des Handys. Was sich nicht lesen lässt, meldet sich sofort
    mit einem Satz, der sagt, was geht: die Datei in Drive zuerst herunterladen und dann
    aus „Downloads" wählen. Bricht ein Hochladen trotzdem ohne Antwort ab, prüft
    `lib/api.ts`, ob die Datei schuld ist, bevor es nach der Verbindung fragt.
* **iOS/iPadOS:** Safari unterstützt Web Share Target **nicht** – auch 2026 nicht.
  Eine installierte PWA erscheint dort nicht im Teilen-Menü. Das lässt sich nicht
  umgehen, aber gleichwertig lösen:
  **Apple-Kurzbefehl "An Manager"**. Ein Kurzbefehl, der Dateien entgegennimmt und per
  `POST` an `manager-api.alae.app/api/share` sendet (mit einem langlebigen Gerätetoken aus der App).
  Er erscheint direkt im iOS-Teilen-Menü, exakt neben den nativen Apps. Ich liefere den
  Kurzbefehl fertig konfiguriert mit – Einrichtung einmalig, etwa zwei Minuten.

**Deshalb ist die Frage nach eurer Handy-Plattform die wichtigste offene Entscheidung** –
sie bestimmt, welcher der beiden Wege in Etappe 2 gebaut wird (oder beide).

### 8.3 Widgets auf dem Android-Startbildschirm

Chrome auf Android legt für eine PWA keine Widgets an. Darum gibt es eine kleine
Zusatz-App **«Manager Widget»** (`android/`, Anleitung in `android/README.md`),
gebaut nach dem Bauplan aus dem Jass-Repo. Sie bringt fünf Widgets mit:

* **Einkaufsliste** – nur die offenen Einträge, nach Abteilung, scrollbar. Antippen
  hakt ab (mit „Rückgängig" für zwei Minuten), **+** öffnet ein Eingabefenster für
  mehrere Einträge hintereinander.
* **Notizen** – die drei zuletzt bearbeiteten, in den Einstellungen des Widgets
  auch mehr oder weniger, oder bestimmte Notizen zum Ankreuzen. Antippen öffnet
  die Notiz im Manager (`/app/notizen?notiz=<id>`).
* **Neue Notiz** – ein Knopf, der das Eingabefenster öffnet, ohne die App zu starten.
* **KI Assistent** – das Eingabefeld aus 6.8 auf dem Startbildschirm: Text, Anhang,
  Mikrofon und „Direkt ausführen". Das Feld öffnet ein kleines Fenster, denn in einem
  Widget selbst erlaubt Android keine Eingabe. Der Schalter wirkt direkt im Widget.
* **KI Assistent – Sprache** – so gross wie ein App-Symbol. Ein Tipp, und das Telefon
  hört zu; das Gesagte geht ohne weiteren Tipp ab.

Was ohne Netz abgehakt oder geschrieben wird, wartet auf dem Telefon und geht los,
sobald wieder Netz da ist. Die App selbst öffnet den Manager als Trusted Web
Activity – im Chrome, ohne Adressleiste, mit derselben Anmeldung. Dafür liegt
`/.well-known/assetlinks.json` mit dem Fingerabdruck des Signierschlüssels in der
Wurzel der Website.

**Eigener Schlüssel statt Sitzung.** Die Widgets kommen nicht an das Cookie der
Web-App. Verbunden wird über einen Einmal-Code: Die App öffnet den Manager mit
`?widget-verbinden=<Zufallswert>`, der Manager fragt „Widgets verbinden?", holt
einen Code (`POST /api/widget/kopplung`, 10 Minuten gültig) und schickt ihn per
`intent://` nur an das Paket der App zurück. Die App prüft den Zufallswert und
tauscht den Code gegen ihren Schlüssel (`POST /api/widget/verbinden`). Der Server
speichert davon nur den SHA-256-Hash (`widget_geraete`). Unter Profil → Widgets
stehen alle verbundenen Telefone mit „Trennen".

**„Manager KI Assistent" im Teilen-Menü** kommt ebenfalls aus dieser App: ein PDF öffnen,
„Teilen", und das Eingabefenster geht mit der Datei im Anhang auf. Dann tippt oder spricht
man, was damit geschehen soll. Der Umweg über eine Android-App ist nötig, weil Chrome
geteilte Dateien seit Version 153 nicht mehr an Web-Apps weitergibt (8.2). Von aussen
geöffnet hört das Fenster nie von selbst zu und schickt nie von selbst etwas ab.

**Aufträge an den KI Assistenten** führt die Widget-App nicht selbst aus, sonst könnte ihr
Schlüssel plötzlich alles. Sie gibt Dateien (`POST /api/widget/ki/dateien`) und Text
(`POST /api/widget/ki/auftraege`) nur ab und öffnet den Manager mit
`/app/ki?auftrag=<Kennung>`. Die Seite holt den Auftrag mit der Sitzung der Person ab und
stellt ihn wie eine getippte Frage. Die Kennung gilt zehn Minuten, einmal und nur für das
eigene Konto. So kann auch kein fremder Link einen Auftrag auslösen: In der Adresse steht
nie sein Text. Die Antwort und die Karten erscheinen im Manager, nicht im Widget.

Installiert wird die APK aus dem Profilmenü („Widget-App installieren", nur auf
Android); sie liegt unter `apps/web/public/downloads/` und wird vom Service Worker
nicht angefasst.

---

## 9. Sicherheit und Zugang

* **Konten:** Zwei, manuell angelegt, keine offene Registrierung. Anlegen darf nur ein
  Verwalter des Haushalts (`ADMIN_EMAILS`), geprüft im Server über `requireAdmin` – ein neues
  Konto ist der eine Vorgang, der Zugang schafft. Über dieselbe Prüfung läuft das
  Umbenennen und Löschen von Kategorien; angelegt werden dürfen sie von jedem angemeldeten
  Konto.
* **Passwörter:** argon2id. Session als HttpOnly-, Secure-, SameSite=Lax-Cookie auf
  `.alae.app`. Da `manager.alae.app` und `manager-api.alae.app` dieselbe Registrable Domain
  teilen, gilt das als same-site – kein `SameSite=None` nötig, keine Third-Party-Cookie-Probleme.
* **Sitzungsdauer:** 90 Tage mit rollierender Erneuerung. Auf dem Handy soll man sich
  nicht ständig neu anmelden. Optional später: Face-ID/Touch-ID via Passkey (WebAuthn).
* **CORS:** Strikt auf `https://manager.alae.app` beschränkt, `credentials: true`.
* **Widgets (Android):** eigener Schlüssel je Telefon, nur für `/api/widget/*` – offene
  Einkaufsliste lesen, hinzufügen und abhaken, Notizen des Haushalts lesen und neue
  anlegen, Aufträge und Dateien für den KI Assistenten abgeben. Dokumente, Finanzen,
  DocBase und die Antworten des Assistenten erreicht er nicht. Gespeichert wird nur sein
  Hash; „Trennen" unter Profil → Widgets macht ihn sofort ungültig (siehe 8.3).
* **KI Assistent:** Der Schlüssel zum Anbieter bleibt auf dem Server, in der Datenbank
  verschlüsselt mit einem Schlüssel aus dem `SESSION_SECRET`, und wird nie angezeigt. Eintragen
  darf ihn nur ein Verwalter. An den Anbieter gehen die Frage, die Namen der Konten und die
  Angaben, Texte und Dateien, die es für die Antwort braucht – nicht die ganze Datenbank. Dort
  bleiben sie bis zu 30 Tage gespeichert (siehe 6.8).
* **Rate Limiting** auf Login und Upload-Endpunkten.
* **Keine Ports offen.** Der Cloudflare Tunnel baut die Verbindung von innen nach aussen
  auf; die QNAP-Firewall braucht keine eingehende Regel. Zusätzlich: Cloudflare WAF-Regel,
  die alles ausser den erwarteten API-Pfaden verwirft.
* **Dateizugriff:** Dokumente werden nie direkt vom Webserver ausgeliefert, sondern nur
  über authentifizierte Endpunkte mit kurzlebigen, signierten Download-Links.
* **Backup:** Nächtlich `sqlite3 .backup` in den Storage-Ordner, damit dein bestehendes
  QNAP-Backup eine garantiert konsistente Kopie mitnimmt. Zusätzlich 30-Tage-Papierkorb
  statt echtem Löschen.

---

## 10. Deployment – "Claude Code aktualisiert den Container"

```mermaid
flowchart LR
    CC["Claude Code<br/>commit + push"] --> GH["GitHub main"]
    GH --> GA["GitHub Actions<br/>Build + Test"]
    GA --> GHCR["ghcr.io/…/manager-api<br/>:latest + :sha"]
    GA --> NL["Netlify Deploy<br/>manager.alae.app"]
    GHCR -.->|"Polling alle 5 min"| WT["Watchtower<br/>auf QNAP"]
    WT --> API["Container neu gestartet<br/>Migrationen laufen automatisch"]
```

**Backend:** Push auf `main` → GitHub Actions baut ein Multi-Arch-Image (amd64 + arm64)
und pusht es nach GHCR. Watchtower auf dem QNAP prüft alle fünf Minuten, zieht die neue
Version und startet den Container neu – nur Container mit passendem Label, damit deine
anderen Dienste unberührt bleiben. Datenbank-Migrationen laufen beim Start automatisch.
Kein eingehender Zugriff auf das NAS nötig, kein manueller Schritt.

**Frontend:** Netlify baut bei jedem Push automatisch und veröffentlicht auf
`manager.alae.app`.

Zwei Fallen stecken darin, beide einmal erlebt. Erstens hält Netlify die Arbeitskopie
zwischen zwei Builds; `dist/` ist nicht versioniert, und Vite räumt nur seine eigenen
Ausgabeordner `dist/app` und `dist/docbase` auf. Alles, was daneben liegt, wandert
ungefragt in jeden weiteren Deploy – nach dem Umzug von `/` nach `/app/` war das eine
vollständige alte App. Zweitens zieht Netlify eine vorhandene Datei jeder Weiterleitung
vor. Beides zusammen ergab einen Zustand, der wie ein Cache-Problem aussah, aber keines
war: `manager.alae.app` lieferte die alte Fassung aus, während die installierte PWA über
ihre Startadresse `/app/` die neue bekam – derselbe Deploy, zwei Fassungen. Seither
leert der Build `dist/` zu Beginn (`apps/web/scripts/dist-leeren.mjs`), und die
Weiterleitung auf `/` steht auf `force`.

**Ergebnis:** Ich sage "das ist umgesetzt", und fünf Minuten später läuft es bei dir –
ohne dass du dich am QNAP anmelden musst.

**docker-compose.yml auf dem QNAP** (einmalig einrichten, danach unverändert):

```yaml
services:
  manager-api:
    image: ghcr.io/vonallmenalain/manager-api:latest
    container_name: manager-api
    restart: unless-stopped
    environment:
      - NODE_ENV=production
      - DB_DIR=/data
      - STORAGE_DIR=/storage
      - APP_ORIGIN=https://manager.alae.app
      - SESSION_SECRET=${SESSION_SECRET}
      - OCR_LANGUAGES=deu+fra+eng
    volumes:
      - /share/Container/manager/data:/data
      - /share/Dokumente/Manager:/storage
    labels:
      - com.centurylinklabs.watchtower.enable=true

  cloudflared:
    image: cloudflare/cloudflared:latest
    restart: unless-stopped
    command: tunnel run
    environment:
      - TUNNEL_TOKEN=${TUNNEL_TOKEN}

  watchtower:
    image: containrrr/watchtower
    restart: unless-stopped
    command: --interval 300 --label-enable --cleanup
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
```

Falls dein Auto-Update bei der Share-App anders funktioniert (Portainer-Webhook,
eigenes Skript, …), übernehmen wir stattdessen genau dieses Muster – bewährt schlägt neu.

---

## 11. Projektstruktur

```
manager/
├── apps/
│   ├── web/          Zwei React-PWAs → Netlify
│   │                   src/           Manager, unter /app
│   │                   src/docbase/   DocBase, unter /docbase
│   │                   legacy-root/   Abmelde-Worker für die alte Adresse /
│   │                   wurzel/        /.well-known/assetlinks.json für die Widget-App
│   └── api/          Fastify + OCR-Worker → Container
├── android/          Widget-App «Manager Widget» (Einkaufsliste, Notizen, KI Assistent)
├── packages/
│   └── shared/       Typen, Zod-Schemas, Berechnungslogik (von beiden genutzt)
├── infra/
│   ├── docker-compose.yml
│   └── Dockerfile
├── docs/
│   ├── KONZEPT.md
│   └── SETUP-QNAP.md
└── .github/workflows/
```

Ein Monorepo mit npm-Workspaces. Der entscheidende Gewinn: `packages/shared` enthält die
API-Verträge, die Zehnten-Berechnung und die Stromauswertung genau einmal – Frontend und
Backend können nicht auseinanderlaufen, und die Rechenlogik ist an einem Ort testbar.

---

## 12. Roadmap

Jede Etappe ist eigenständig deploybar und sofort nutzbar. Nach Etappe 1 hast du bereits
eine funktionierende App auf dem Handy.

| # | Etappe | Inhalt | Ergebnis für dich |
|---|---|---|---|
| **0** ✅ | **Fundament** | Monorepo, CI/CD, Container, Tunnel, Domain, Login | `manager.alae.app` ist erreichbar, ihr könnt euch anmelden |
| **1** ✅ | **Dokumente** | Upload, Liste, Detail, Kategorien, Status, Zuweisung, Metadatensuche, Aktivitätsverlauf | Erste echte Dokumente sind abgelegt und auffindbar |
| **2** ✅ | **Mobil** | PWA-Installation, Share Target (Android), Dokumentenmodus mit Randerkennung, mehrseitige Scans, Offline-Hülle | Der 10-Sekunden-Weg vom Mail zum abgelegten Dokument |
| **3** ✅ | **OCR** | Worker, Textebene + Tesseract, Volltextsuche, Textausschnitte | Suche findet Inhalte, nicht nur Titel |
| **4** ✅ | **Alltag** | Einkaufsliste nach Ladenabteilungen (lernt aus Korrekturen), Notizen und Checklisten mit Autospeichern, privat oder geteilt, Anheften, Farben, Formatierung und Suche, eigene Reihenfolge, Rückgängig im Fenster und nach dem Löschen oder Abhaken | Die App wird täglich benutzt, nicht nur bei Post |
| **5** ✅ | **Finanzen** | Monatserfassung, Steuerabzug, Zehnten-Berechnung, Abrechnungsstand, Fastopfer, CSV-Export | Die Zehnten-Abrechnung ist erledigt statt geschätzt |
| **6** ✅ | **Haus** | PDF-Import der Rechnungen für Strom, Wasser, Abwasser und Kehricht, Verbrauch und Ø Preis je Sparte, Perioden- und Vorjahresvergleich, Diagramme, Ablage des Belegs in den Dokumenten, CSV-Export | Die Nebenkosten des Hauses stehen nicht mehr in einer Tabelle auf dem Desktop |
| **6a** ✅ | **Hypothek** | Festhypotheken und SARON mit Laufzeit, Zinsen je Quartal mit Prognose nach 30/360, Ø Zinssatz aus den bezahlten Zinsen, Amortisation der 2. Hypothek in Tranchen, Übernahme aus der eigenen Excel-Tabelle, CSV-Export – dazu bei den Nebenkosten der Jahresverlauf je Monat mit Akonto als provisorisch | Auch die Hypothek steht nicht mehr in einer Tabelle auf dem Desktop |
| **6b** ✅ | **Putzhilfe** | Stunden erfassen, Lohnabrechnung je Monat nach dem vereinfachten Verfahren der AKB (Ferienzuschlag, AHV/IV/EO, ALV, NBU, Quellensteuer), Abschluss mit PDF in den Dokumenten, Überweisung und Zahldatum, Jahresabrechnung mit Lohnausweis-Angaben und erwarteter AKB-Rechnung, Arbeitsvertrag nach NAV Hausdienst Bern, Hinweise für Meldungen und Fristen | Der Haushalt ist Arbeitgeber, ohne eine Lohnbuchhaltung zu führen |
| **6c** ✅ | **KI Assistent** | Fragen zu allen Bereichen, Aufträge mit oder ohne Bestätigung, Dokumente lesen und ablegen, Diktat, Vorlesen, Rückgängig, Monatslimit | Ein Satz genügt, statt die richtige Seite zu suchen |
| **7** | **Feinschliff** | Push-Erinnerungen für Fälligkeiten, Schweizer QR-Rechnung, ~~Offline-Warteschlange für Änderungen~~ (für Einkauf und Notizen gebaut, siehe 8), Backup-Automatik, Papierkorb | Die App denkt mit |

Etappen 0 bis 6c sind gebaut. Was in Etappe 7 noch aussteht, steht in der Tabelle oben;
nichts davon hält den täglichen Gebrauch auf.

---

## 13. Getroffene Entscheidungen

| Frage | Entscheid | Folge |
|---|---|---|
| Handy-Plattform | **Beide Android** | Web Share Target wird nativ gebaut, kein iOS-Kurzbefehl nötig |
| DNS `alae.app` | **Cloudflare** | Cloudflare Tunnel für `manager-api.alae.app`, keine offenen Ports |
| Container-Updates | **Watchtower** | Wie im Konzept beschrieben, identisch zur Share-App |
| Reihenfolge | **Etappe 0 → 1 → 2 → 3 → 4 → 5** | Fundament, Dokumente, Handy-Upload, Texterkennung, Alltag, Finanzen |
| Volltextsuche | **Vereinheitlichte Spalte statt FTS5** | Löst zusätzlich die Umlaut-Frage, die FTS5 hier nicht gelöst hätte |
| Zehnten-Rechnung | **Jahresrechnung, Steuern bei der Zahlung verrechnet** | Wer zahlt, weiss am besten, wie viel Steuern bis dahin angefallen sind – ein Zwölftel je Monat war bloss eine Annahme |
| Berechnungsbasis | **Kein Schalter, keine drei Modi** | „brutto" und „netto" sind dieselbe Rechnung mit einer anderen Zahl im Feld; wie viel Steuern abgezogen werden, entscheidet die Zahlung |
| Verrechenbare Steuern | **Ein Zehntel des Steuerbetrags** | Steuern mindern das Einkommen, nicht die Zahlung – von CHF 15 000 sind es CHF 1 500 |
| Steuern je Jahr | **Mehrere Beträge mit Bezeichnung, verrechnet wird ihre Summe** | Bundes- und Staatssteuer kommen als getrennte Rechnungen; ein einziges Feld zwang dazu, sie vorher von Hand zusammenzuzählen |
| Steuern verrechnen | **Je Steuerjahr – anhaken oder Betrag von Hand** | Die Steuern eines Jahres stehen meist erst im nächsten fest; das Guthaben gehört deshalb dem Steuerjahr und nicht dem Jahr der Zahlung |
| Krankenkasse | **Eigener Abzug neben den Steuern, gleich gerechnet** | Auch sie mindert das Einkommen, auf das der Zehnte gerechnet wird – ein Zehntel ihrer Summe, je Jahr verrechnet bei der Zahlung; reicht eine Zahlung nicht für beides, zuerst die Steuern |
| Säule 3a | **Dritter Abzug, gleich gerechnet, nach der Krankenkasse an der Reihe** | Auch die Einzahlungen mindern das Einkommen, auf das der Zehnte gerechnet wird; eigene Tabellen, damit Steuern und Krankenkasse samt der Antwort für ältere Apps unverändert bleiben |
| Abzüge beim Zahlen | **Zugeklappt, mit dem möglichen Total** | Drei Felder samt Jahren machten das Fenster länger als den Bildschirm; aufgeklappt wird nur, was man verrechnen will |
| Zahlung erfassen | **Monate abhaken, Beträge rechnen lassen** | Der Zehnte steht im Einkommen; ein Eingabefeld dafür wäre nur eine Gelegenheit, sich zu vertippen |
| App-Aktualisierung | **Selbst neu laden, sobald Ruhe ist – Hinweis mit Knopf nur noch für „sofort"** | 'autoUpdate' meldete den Worker nur an; die offene App lief bis zum vollständigen Schliessen mit dem alten Programm weiter. Danach wartete die neue Fassung auf einen Tipp, der oft ausblieb; jetzt lädt die App selbst, aber nie bei offenem Fenster, angefangenem Text oder laufendem Speichern |
| Textebene prüfen | **Lang genug *und* lesbar** | Zweitausend Zeichen aus dem privaten Unicode-Bereich sehen nach Text aus und sind keiner |
| Jahresexport | **CSV, kein eigenes PDF** | Das Handy druckt jede Ansicht als PDF; eine eigene Erzeugung wäre Aufwand ohne Gewinn |
| Rechnungen lesen | **Eigener PDF-Leser statt `pdftotext`** | Die Schriften dieser Rechnungen bilden auf den privaten Unicode-Bereich ab; das fertige Werkzeug liefert dafür 2000 Zeichen Buchstabensalat |
| Sparten und Beleg | **Rechnung als Zeile, Sparte als Auswertungseinheit** | Eine Wasserrechnung trägt drei Sparten, aber nur einen Akontoabzug – je Sparte aufgeteilt bräuchte es einen erfundenen Verteilschlüssel |
| Beleg ablegen | **Im selben Aufruf wie das Speichern** | Zwei Aufrufe hinterliessen bei einem Abbruch eine Rechnung ohne Beleg oder einen Beleg ohne Rechnung |
| Wasser und Abwasser | **Nicht stapeln – es ist dasselbe Wasser** | Das Abwasser wird über den Trinkwasserzähler verrechnet; zwei Balken übereinander behaupteten den doppelten Verbrauch |
| Import | **Zweistufig: auslesen, dann bestätigen** | Ein Automat, der still speichert, ist beim ersten unbekannten Rechnungsaufbau nicht mehr einzufangen |
| Preis je Einheit | **Aus dem Total der Sparte, nicht aus dem Rechnungsbetrag** | Der Akontoabzug ist eine Vorauszahlung und kein Preis |
| Akontorechnungen | **Neben der Verbrauchsauswertung, nicht darin** | Sie sind Vorauszahlungen auf denselben Strom und verdoppelten jede Summe |
| Diagramme | **Mehrere Felder mit gemeinsamer Zeitachse, nie zwei Achsen** | kWh, m³, Franken und Preise je Einheit auf einer Skala erfinden einen Zusammenhang, den die Zahlen nicht hergeben |
| Sichtbarkeit in der DocBase | **Kein Schalter – jede Notiz gehört allen** | Die Sammlung ist eine gemeinsame; eine Notiz neben einer Studie, die der andere nicht sieht, beantwortet niemandes Frage |
| Formatierte Notizen | **Formatierung neben dem Text (`body_rich`), feste Palette und Stufen** | `body` bleibt lesbarer Text für Suche, Vorschau und ältere Apps; wie in der BSS-App nur die Grundlagen – Fett, Kursiv, Unterstrichen, Grösse, Farbe, Aufzählung |
| Arbeiten ohne Verbindung | **Letzter Stand in IndexedDB, eine Warteschlange für alle Änderungen an Einkauf und Notizen, Kennungen vom Gerät** | Ein Weg statt eines eigenen Offline-Modus; wiederholte Anfragen legen nichts doppelt an; wer zuletzt überträgt, gewinnt |
| Rückgängig | **Eigener Verlauf je Notizfenster, Hinweis „Rückgängig" statt Rückfrage beim Löschen** | Der Verlauf des Browsers kennt nur ein Feld und verliert nach jedem eigenen Handgriff den Faden; eine Rückfrage vor jedem Löschen bestätigt man irgendwann ungelesen |
| Gelöschte Notizen | **Zum Schein gelöscht (`deleted_at`), nach 30 Tagen endgültig** | Nur so kommt eine Notiz samt ihren Bildern zurück; neu angelegt verlöre sie Dateien und Platz |
| Reihenfolge der Notizen | **Eine Zahl je Notiz (`sort_order`), geschickt wird die ganze sichtbare Folge** | Wie bei den Abteilungen: zwei schnelle Griffe nacheinander gehen nicht vom selben alten Stand aus; bei einem Filter bleiben die übrigen Notizen stehen |
| Checklisten verschieben | **Griff zum Ziehen statt Pfeile** | Ein Eintrag ist eine schmale Zeile, die man oft verschiebt; der Griff fängt nur dort den Finger, wo gezogen werden soll, und lässt das Blättern frei |
| Dateien in Notizen | **Eigene Tabelle `note_files`, im Text nur die Kennung** | Eine Beilage braucht weder Kategorie noch Status und soll nicht zwischen der Post stehen; `body` trägt „📎 Name" für Suche und ältere Apps |
| Datei oder Text | **Beim Einfügen wählen: ganze Datei oder erkannter Text** | Ein Foto einer Wandtafel will man sehen, eine abfotografierte Seite weiterbearbeiten – beides ist dieselbe Handbewegung |
| Teilen je App | **Eigenes Teilen-Ziel, eigene Auswahl, eigener Zwischenspeicher** | Was an die DocBase geteilt wird, landet nie im Haushalt; die beiden Apps räumen sich nichts gegenseitig weg |
| Jahresansicht Haus | **Monate statt Perioden, Rechnungen gleichmässig auf ihre Tage verteilt** | Eine Halbjahresabrechnung ergab für ein Jahr eine einzige Säule; feiner als „gleichmässig" weiss die Rechnung es nicht |
| Akonto im Verlauf | **Schraffiert als provisorisch, nur für Tage ohne Abrechnung** | Für ein noch nicht abgerechnetes Quartal ist das Akonto die einzige Zahl; daneben gezählt, wo die Abrechnung schon da ist, verdoppelte es die Kosten |
| Vergleich eines angefangenen Jahres | **Dieselben Tage des Vorjahres** | Ein Halbjahr gegen ein ganzes Jahr wäre eine Aussage über die Zahl der Rechnungen |
| Hypothekarzins | **Bezahltes erfassen, Prognose nach 30/360 daneben** | So rechnen die Banken; bei der Festhypothek stimmt die Prognose auf den Rappen, bei SARON ersetzt sie nie einen bezahlten Betrag |
| Ausgangslage der Amortisation | **Fest in den Grunddaten, nicht aus den Hypotheken summiert** | Direkt amortisiert würde die Hypothek kleiner, und die Amortisation zählte doppelt |
| Zinssätze | **Tausendstelprozent statt Basispunkte** | Margen und SARON kommen mit drei Nachkommastellen |
| Putzhilfe abrechnen | **Vereinfachtes Verfahren (VAVplus), Sätze je Jahr in der App** | Eine Rechnung im Jahr statt vier Stellen; die Sätze wechseln jedes Jahr und gehören in die Daten, nicht in den Code |
| Lohnabrechnung als PDF | **Auf dem Server erzeugt, nicht vom Handy gedruckt** | Anders als beim Jahresexport soll sie ohne Zutun beschriftet in den Dokumenten liegen; gleicher Inhalt ergibt dieselben Bytes, ein zweites Ablegen fällt als Dublette auf |
| Abgeschlossener Monat | **Abrechnung als Stand gespeichert, Einsätze gesperrt** | Was ausbezahlt und abgelegt ist, darf sich nicht still ändern, wenn später Sätze oder Stammdaten nachgeführt werden |
| Krankentaggeld | **Im Vertrag wegbedungen, Lohnfortzahlung nach OR/NAV** | Bei 1–2 Stunden pro Woche geht es um wenige hundert Franken; die Versicherung kostete mehr als das Risiko |
| KI Assistent | **Werkzeuge über die eigenen Routen statt Zugriff auf die Datenbank** | Dieselben Prüfungen und Rechte wie beim Tippen; ein neues Feld in einer Route gilt auch für ihn |
| KI in der DocBase | **Eigenes Gespräch und eigene Werkzeugliste, durchgesetzt auf dem Server** | Was in der Sammlung eingegeben wird, darf den Haushalt nicht berühren; eine Anweisung an das Modell wäre dafür zu wenig |
| Aufträge an die KI | **Schalter „Direkt ausführen" je Gerät, dazu „Rückgängig"; Unumkehrbares immer bestätigen** | Vier Dinge auf die Einkaufsliste brauchen keine Rückfrage, eine gelöschte Zahlung schon |
| Schlüssel zur KI | **In der App eingeben, verschlüsselt in der Datenbank** | Watchtower tauscht nur das Image; eine neue Umgebungsvariable verlangte einen Eingriff auf dem NAS |
| Alte Installationen | **Worker an der Wurzel nimmt `/share-target` an** | Das Teilen-Ziel steht fest im installierten Paket; ohne ihn endete das Teilen aus einem alten Manager auf der Startseite |

## 14. Noch offen

| # | Frage | Wann relevant |
|---|---|---|
| 1 | Speicherort der Ablage auf dem QNAP (welche Freigabe?) | Beim Einrichten des Containers – bis dahin gelten die Standardpfade |
| 2 | Vorname deiner Frau für ihr Konto | Beim Anlegen des zweiten Kontos – die Finanzen beschriften die Felder mit den Kontonamen |

Das Image wird für **amd64 und arm64** gebaut – damit ist das QNAP-Modell irrelevant.

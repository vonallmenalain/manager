# «Manager Widget» – Widgets für den Android-Startbildschirm

Chrome auf Android kennt keine Widgets für Web-Apps. Darum gibt es hier eine
kleine Zusatz-App «Manager Widget» neben der installierten Web-App «Manager».
Sie bringt fünf Widgets mit und öffnet https://manager.alae.app/app/ als
**Trusted Web Activity** (App-Symbol, Kopf eines Widgets, eine Notiz antippen):
im Chrome, ohne Adressleiste, mit derselben Anmeldung wie die Web-App.

Gebaut nach dem Bauplan aus dem Jass-Repo (`android/WIDGET-BAUPLAN.md` dort):
derselbe Aufbau, dieselben Stolperfallen, dieselbe Art zu testen.

## Die Widgets

- **Einkaufsliste** (3 × 3, frei grösser oder kleiner):
  - Zeigt nur die offenen Einträge, nach Ladenabteilung wie in der App, und lässt sich scrollen.
  - Einen Eintrag antippen hakt ihn ab. Er verschwindet sofort, und oben steht
    für zwei Minuten «Milch abgehakt · Rückgängig».
  - **+** öffnet ein kleines Eingabefenster. Es bleibt offen, damit man mehrere
    Einträge hintereinander eintippen kann. Die Abteilung errät der Server wie in der App.
  - **↻** holt den neuen Stand; der Kopf öffnet die Einkaufsliste im Manager.
- **Notizen** (3 × 2):
  - Zeigt die drei zuletzt bearbeiteten Notizen mit ihrer Farbe.
  - Lange drücken → Einstellungen: die letzten 1–10, oder **bestimmte Notizen** zum Ankreuzen.
  - Eine Notiz antippen öffnet genau diese Notiz im Manager; **+** schreibt eine neue.
- **Neue Notiz** (2 × 1, schmal nur der Stift):
  - Öffnet das Eingabefenster mit Titel, Text und «Mit dem Haushalt teilen».
  - Neue Notizen sind wie in der App zuerst nur für einen selbst.
- **KI Assistent** (4 × 2, in Breite und Höhe veränderbar):
  - Aufgebaut wie das Eingabefeld im Manager: Text, Anhang, Mikrofon, «Direkt ausführen».
  - Das Feld öffnet ein Fenster mit Tastatur. In einem Widget selbst erlaubt Android keine Eingabe.
  - Anhang: bis zu zehn Dateien, oder ein Foto aus der Kamera. Bilder bekommt der
    Assistent in derselben verkleinerten Fassung wie aus der Web-App (`KiBild`).
  - Der Schalter wirkt direkt im Widget und gilt auch für das Mikrofon und das kleine Widget.
- **KI Assistent – Sprache** (1 × 1, wie ein App-Symbol):
  - Ein Tipp, und die Spracheingabe des Telefons hört zu. Das Gesagte geht gleich ab.
  - Ohne das grosse Widget gilt der Schalter, der im Manager eingestellt ist.

**Im Teilen-Menü** heisst dieselbe Eingabe «Manager KI Assistent» (`.KiTeilen` im Manifest):
- Ein PDF oder Foto teilen, und das Fenster geht mit der Datei im Anhang auf. Dann tippen
  oder diktieren, was damit geschehen soll. Mehrere Dateien auf einmal gehen auch.
- Geteilter Text oder ein Link steht im Feld, mit Platz für den Auftrag darüber.
- Das geht auch dort, wo Chrome geteilte Dateien nicht an die Web-App weitergibt (seit Version 153).

Ein Auftrag öffnet den Manager, und dort steht die Antwort. Die App selbst führt
nichts aus: Sie gibt Text und Dateien beim Server ab und öffnet
`/app/ki?auftrag=<Kennung>` (`KiActivity`, Server: `apps/api/src/ki/auftraege.ts`).
Dafür muss die Web-App im Netz diese Adresse schon kennen.

**Ohne Netz:**
- Abhaken, neue Einträge und neue Notizen warten auf dem Telefon (`Warteschlange`).
- Sie gehen los, sobald wieder Netz da ist (`AbgleichJob`, JobScheduler).
- Das Widget zeigt so lange «Offline – 2 Änderungen warten».
- Ein Auftrag an den KI Assistenten wartet nicht. Der Text bleibt im Fenster stehen, bis man ihn nochmals schickt.

## Verbinden

Die Widgets fragen die API nicht mit der Sitzung der Web-App, sondern mit
einem eigenen **Schlüssel**. Er öffnet nur `/api/widget/*`: die offene
Einkaufsliste, die Notizen und das Abgeben von Aufträgen an den KI Assistenten,
nicht Dokumente, Finanzen oder DocBase. So läuft das Verbinden:

1. Die App öffnet den Manager mit `?widget-verbinden=<Zufallswert>`. Das
   geschieht beim ersten Öffnen vom App-Symbol aus, oder über «Verbinden» im Widget.
2. Der Manager fragt, angemeldet, «Widgets verbinden?». «Verbinden» holt
   einen Einmal-Code (10 Minuten gültig) und schickt Code und Zufallswert per
   `intent://verbinden?…;package=app.alae.manager` zurück, also nur an diese App.
3. Die App prüft den Zufallswert (`Verbindung.anfrageEinloesen`) und tauscht
   den Code gegen den Schlüssel (`POST /api/widget/verbinden`).

Ohne den Zufallswert könnte jede Webseite der App einen fremden Code
unterschieben – neue Notizen landeten dann im Konto eines anderen.

**Trennen:** Im Manager unter Profil → Widgets steht jedes verbundene
Telefon mit «Trennen». Danach antwortet die API dem Schlüssel mit 401, und die
Widgets zeigen wieder «Verbinden». Der Server speichert nur einen Hash des
Schlüssels. Gesichert oder auf ein neues Telefon übertragen wird nichts
(`res/xml/datensicherung.xml`); auf einem neuen Telefon verbindet man neu.

## Installieren

Ab Android 12.

1. Auf dem Telefon: Manager → Profil (der Kreis oben links) → «Widget-App installieren».
   - Die Adresse ist `https://manager.alae.app/app/downloads/manager-widget.apk`,
     sobald der Netlify-Deploy veröffentlicht ist.
   - Sonst geht es direkt von GitHub:
     `https://github.com/vonallmenalain/manager/raw/main/apps/web/public/downloads/manager-widget.apk`.
2. Die Datei öffnen, «Installation aus dieser Quelle» erlauben, installieren.
3. «Manager Widget» öffnen → anmelden, falls nötig → «Verbinden».
4. Startbildschirm lange drücken → Widgets → Manager Widget → Widget hinziehen.

Deinstallieren: nur «Manager Widget» entfernen – die Web-App «Manager» und
ihre Daten bleiben. Bietet Chrome danach an, die Daten von manager.alae.app zu
löschen, ablehnen: Das sind auch die Daten der Web-App.

Damit die App ohne Adressleiste läuft, prüft Chrome
`https://manager.alae.app/.well-known/assetlinks.json`
(aus `apps/web/wurzel/.well-known/`). Dort steht der Fingerabdruck des
Signierschlüssels. Solange die Datei nicht live ist (Netlify veröffentlicht
von Hand), zeigt die App oben eine schmale Adressleiste. Sonst funktioniert
alles.

## Bauen und testen

Braucht JDK 17+ und das Android-SDK (Plattform 36).

```sh
cd android
./gradlew testDebugUnitTest   # Widgets, Eingabe, KI Assistent, Verbinden, Start; Bilder in app/build/widget/
./gradlew lintRelease
./gradlew assembleDebug       # app/build/outputs/apk/debug/app-debug.apk
```

Robolectric führt Widgets und Activities auf der JVM aus:

- `FesterServer` ersetzt das Netz (`Api.transport`). Er kennt die
  Widget-Routen und lässt sich offline schalten.
- `Hilfe.aufbauen` setzt die zuletzt gezeichnete Ansicht in einen echten
  `AppWidgetHostView`. Nur so kommt die Liste mit (`RemoteCollectionItems`).
- `BilderTest` zeichnet die Widgets mit echter Android-Grafik als PNG nach
  `app/build/widget/`.
  - Die CI (`.github/workflows/android.yml`) legt die Bilder als Artefakt ab.
  - `vorschau_*.png` sind die Bilder für die Widget-Auswahl und gehören nach
    `app/src/main/res/drawable-nodpi/`.

Die App-Symbole erzeugt `python3 werkzeuge/icons.py`.

## Signieren und veröffentlichen

Der Schlüssel liegt **nie** im Repo (das Repo ist öffentlich). Ein Update lässt
sich nur über eine App mit demselben Schlüssel installieren – geht er verloren,
muss man die App einmal deinstallieren und mit dem neuen Schlüssel neu
installieren; dann gehört auch sein Fingerabdruck in `assetlinks.json`.

Fingerabdruck (SHA-256) des aktuellen Schlüssels (Alias `manager`):
`C6:88:3E:53:EC:A3:3A:B3:00:08:F1:EF:FC:7A:6C:42:2B:17:7F:A8:8F:4D:34:C0:12:DB:8D:64:BF:25:7E:17`

Er gilt seit Version 2 (26.12.2026). Version 1 trug einen anderen Schlüssel. Wer sie noch
installiert hat, bekommt beim Update «App nicht installiert»: einmal deinstallieren, neu
installieren und verbinden.

Eine neue Version:

1. `def versionNr` in `app/build.gradle` um eins erhöhen.
2. `MANAGER_KEYSTORE=/pfad/manager-widget.keystore MANAGER_KEYSTORE_PASSWORT=… ./gradlew assembleRelease`
3. `app/build/outputs/apk/release/app-release.apk` als
   `apps/web/public/downloads/manager-widget.apk` einchecken – von dort holt
   sie das Profilmenü.
4. Wahlweise zusätzlich als GitHub-Release:
   - Die Secrets `MANAGER_KEYSTORE_B64` (die Keystore-Datei in base64) und
     `MANAGER_KEYSTORE_PASSWORT` anlegen.
   - Dann unter Actions → «Android-Widget» → «Run workflow» starten.

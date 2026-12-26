# Einrichtung – QNAP, Cloudflare und Netlify

Einmalige Einrichtung. Danach genügt `git push`, alles Weitere passiert automatisch.

Rechne mit etwa 45 Minuten. Die Reihenfolge ist bewusst so gewählt, dass du am
Ende jedes Schritts etwas prüfen kannst, statt am Schluss vor einem stummen
System zu stehen.

---

## Übersicht

| Schritt | Wo | Dauer |
|---|---|---|
| 1 | GitHub: Image veröffentlichen und freigeben | 5 Min |
| 2 | Cloudflare: Tunnel anlegen | 10 Min |
| 3 | QNAP: Ordner anlegen | 5 Min |
| 4 | QNAP: Container starten | 10 Min |
| 5 | Cloudflare: `manager-api.alae.app` verbinden | 5 Min |
| 6 | Netlify: Frontend veröffentlichen | 10 Min |
| 7 | Erste Anmeldung und Installation aufs Handy | 5 Min |

---

## Schritt 1 – Image veröffentlichen und freigeben

Bevor das QNAP etwas herunterladen kann, muss es das Image überhaupt geben.
Beides ist einmalig nötig: **bauen** und **lesbar machen**.

### 1a) Image bauen lassen

Der Workflow *Container veröffentlichen* baut das Image und legt es unter
`ghcr.io/vonallmenalain/manager-api:latest` ab. Er läuft automatisch bei jedem
Push auf `main`.

Solange es noch keinen `main`-Branch gibt, einmalig von Hand anstossen:
**GitHub → Actions → „Container veröffentlichen" → Run workflow**, dabei den
Entwicklungs-Branch auswählen.

Erst wenn dieser Lauf grün ist, existiert das Image.

### 1b) Prüfen

Auf dem QNAP:

```sh
docker pull ghcr.io/vonallmenalain/manager-api:latest
```

Das muss durchlaufen, bevor du weitermachst. Da `manager` ein öffentliches
Repository ist, wird auch das daraus veröffentlichte Paket öffentlich lesbar –
das NAS braucht keine Zugangsdaten, und Watchtower kann ohne Anmeldung
aktualisieren.

> **Falls `denied` kommt:** GHCR unterscheidet für anonyme Abrufe nicht
> zwischen „gibt es nicht" und „darfst du nicht". Erst prüfen, ob der Lauf aus
> 1a wirklich grün war. Ist er es, dann steht das Paket auf privat:
> <https://github.com/vonallmenalain?tab=packages> → `manager-api` →
> **Package settings** → **Danger Zone** → **Change visibility → Public**.
>
> Wer das Paket bewusst privat halten will, meldet stattdessen das NAS an –
> mit einem Token (*Settings → Developer settings → Personal access tokens*,
> Berechtigung `read:packages`):
>
> ```sh
> echo '<TOKEN>' | docker login ghcr.io -u vonallmenalain --password-stdin
> ```
>
> Die Zugangsdaten landen in `~/.docker/config.json` und gelten auch für Watchtower.

---

## Schritt 2 – Cloudflare Tunnel anlegen

Der Tunnel baut die Verbindung **von deinem NAS nach aussen** auf. Dadurch
braucht die QNAP-Firewall keine eingehende Regel, dein Router kein
Port-Forwarding, und das Zertifikat für `manager-api.alae.app` verwaltet Cloudflare.

1. [Cloudflare Zero Trust](https://one.dash.cloudflare.com/) öffnen
2. **Networks → Tunnels → Create a tunnel**
3. Typ **Cloudflared** wählen, Name z.B. `qnap-manager`
4. Im nächsten Bildschirm den **Tunnel-Token** kopieren
   (die lange Zeichenkette nach `--token` im angezeigten Befehl)
5. Den Token bereithalten – er kommt in Schritt 4 in die `.env`

> Die Zuordnung zu `manager-api.alae.app` machen wir erst in Schritt 5, wenn der
> Container schon läuft. Andersherum zeigt Cloudflare eine Weile Fehler an.

---

## Schritt 3 – Ordner auf dem QNAP anlegen

In der **File Station** zwei Ordner anlegen:

| Ordner | Zweck | Hinweis |
|---|---|---|
| `/share/Container/manager/data` | Datenbank | Muss auf einem **lokalen** Volume liegen, nie auf einer eingebundenen NFS-/SMB-Freigabe |
| `/share/Dokumente/Manager` | Dokumentenablage | Frei wählbar. Am besten dort, wo dein Backup ohnehin schon greift |

Danach per SSH die Benutzer-ID des Besitzers ermitteln – die brauchen wir,
damit der Container in die Ordner schreiben darf:

```sh
ssh admin@<nas-ip>
id admin
# Beispielausgabe: uid=1000(admin) gid=100(everyone) ...
```

Die beiden Zahlen (`uid` und `gid`) notieren.

---

## Schritt 4 – Container starten

### 4a) Dateien ablegen

`infra/docker-compose.yml` und `infra/.env.example` aus diesem Repository nach
`/share/Container/manager/` kopieren, dann:

```sh
cd /share/Container/manager
cp .env.example .env
```

### 4b) `.env` ausfüllen

```sh
# Zufallswerte erzeugen:
openssl rand -base64 48   # → SESSION_SECRET
openssl rand -hex 16      # → SETUP_TOKEN
```

Alle Werte eintragen:

```ini
SESSION_SECRET=<die 48-Byte-Zeichenkette>
SETUP_TOKEN=<die 16-Byte-Zeichenkette>
TUNNEL_TOKEN=<Token aus Schritt 2>
DATA_PATH=/share/Container/manager/data
STORAGE_PATH=/share/Dokumente/Manager
PUID=1000
PGID=100
```

`PUID`/`PGID` sind die Zahlen aus Schritt 3.

### 4c) Starten

In der **Container Station → Anwendungen → Erstellen** den Inhalt der
`docker-compose.yml` einfügen, oder per SSH:

```sh
cd /share/Container/manager
docker compose up -d
```

### 4d) Prüfen

```sh
docker compose logs -f manager-api
```

Erwartet wird eine Zeile wie:

```
Manager API bereit  version=... dbDir=/data storageDir=/storage
```

Und der Test von innen:

```sh
docker exec manager-api node -e \
  "fetch('http://127.0.0.1:8080/api/health').then(r=>r.text()).then(console.log)"
# → {"status":"ok","version":"...","uptime":12}
```

> **Bei `FEHLER: '/storage' ist für UID … nicht beschreibbar`:**
> `PUID`/`PGID` in der `.env` stimmen nicht mit dem Besitzer der Ordner überein.
> Auf dem NAS prüfen mit `ls -ldn /share/Dokumente/Manager` und die Werte anpassen.

---

## Schritt 5 – `manager-api.alae.app` mit dem Tunnel verbinden

Der Tunnel steht jetzt zwar (*Status: Healthy*), weiss aber noch nicht, wohin
er Anfragen schicken soll – die Übersicht zeigt **Routes: 0**. Das ändern wir:

1. Im Tunnel `qnap-manager` auf **+ Add route** (oder Reiter **Routes → Add route**)
2. Subdomain: `manager-api` · Domain: `alae.app` · Path: leer lassen
3. **Service URL:** `http://manager-api:8080`
4. **Add route**

> **Vorher prüfen, ob der Hostname frei ist.** Ein Hostname darf nur zu *einem*
> Tunnel gehören – der DNS-Eintrag ist ein CNAME auf genau eine Tunnel-ID.
> Trägt man einen bereits vergebenen Namen ein, biegt Cloudflare den Eintrag
> stillschweigend um, und der bisherige Dienst ist ohne Vorwarnung tot.
> Unter *Networks → Tunnels* zeigt jeder Tunnel seine Routen; auf `alae.app`
> liegen bereits `api` (foto-app) und `share-api` (share-app). Daher hier
> `manager-api` – dem Muster von `share-api` folgend.

Zwei Fallstricke im Service-URL-Feld:

* **Das Protokoll muss mit.** Ohne `http://` weist die Oberfläche die Eingabe
  ab („Invalid service URL format").
* **`manager-api`, nicht `localhost`.** Der Platzhalter im Feld schlägt
  `https://localhost:8080` vor – hier doppelt falsch: Der `cloudflared`-Container
  hat sein eigenes `localhost`, dort läuft nichts. Beide Container hängen im
  selben Docker-Netzwerk und finden sich über den Container-Namen. Und intern
  wird unverschlüsselt gesprochen; das TLS nach aussen übernimmt Cloudflare.

Den DNS-Eintrag für `manager-api.alae.app` legt Cloudflare dabei selbst an, ebenso das
Zertifikat. Ein Blick in die DNS-Einstellungen ist nicht nötig.

Prüfen – jetzt von aussen, z.B. vom Handy im Mobilfunknetz:

```
https://manager-api.alae.app/api/health
```

Es muss `{"status":"ok","version":"…","uptime":…}` erscheinen.

| Antwort | Bedeutung |
|---|---|
| `{"status":"ok",…}` | Alles richtig, weiter zu Schritt 6 |
| Fehler **1033** | Route zeigt ins Leere – meist `http://localhost:8080` statt `http://manager-api:8080` |
| Fehler **502** | Route stimmt, aber `manager-api` läuft nicht: `docker compose logs manager-api` |
| `{"error":{"code":"not_found"…}}` | Die API antwortet, nur der Pfad ist falsch – es muss `/api/health` sein |

---

## Schritt 6 – Netlify

1. Auf [netlify.com](https://app.netlify.com) → **Add new site → Import an existing project**
2. Das Repository `vonallmenalain/manager` verbinden
3. Build-Einstellungen kommen aus `netlify.toml` und müssen nicht angepasst werden
4. Unter **Site configuration → Environment variables** eintragen:

   | Variable | Wert |
   |---|---|
   | `VITE_API_URL` | `https://manager-api.alae.app` |

   > Wichtig: Vite backt diesen Wert beim Bauen fest ein. Wird er nachträglich
   > geändert, muss ein neuer Deploy angestossen werden.

5. Unter **Domain management** die Domain `manager.alae.app` hinzufügen
6. In Cloudflare DNS den von Netlify genannten CNAME anlegen –
   **grau (DNS only)**, nicht orange: Netlify liefert das Zertifikat selbst,
   ein zusätzlicher Cloudflare-Proxy davor führt nur zu Zertifikatskonflikten

Prüfen: `https://manager.alae.app` zeigt den Einrichtungsbildschirm.

---

## Schritt 7 – Erste Anmeldung

1. `https://manager.alae.app` auf dem Handy öffnen
2. Der Bildschirm **Ersteinrichtung** erscheint, weil noch kein Konto existiert
3. Name, E-Mail, Passwort und den **SETUP_TOKEN** aus der `.env` eingeben
4. Nach dem Anlegen bist du direkt angemeldet
5. Auf dem Dashboard unter *Haushalt* → **+ Mitglied hinzufügen** das Konto
   deiner Frau anlegen
6. In Chrome: **Menü → App installieren** – ab jetzt liegt Manager als
   eigenständige App auf dem Startbildschirm

### Beide Apps installieren

Manager und DocBase sind zwei getrennte Apps mit je eigenem Symbol. Damit
Android sie auch als zwei Apps behandelt, liegen sie in getrennten Bereichen:

| App | Adresse |
| --- | --- |
| Manager | `https://manager.alae.app/app/` (`https://manager.alae.app` leitet dorthin) |
| DocBase | `https://manager.alae.app/docbase/` |

Jede Adresse einzeln öffnen und über **Menü → App installieren** ablegen.

> **Wenn der Manager schon vor dem Umzug installiert war**, zeigt Chrome beim
> Installieren der DocBase „Diese App wurde bereits installiert". Die alte
> Verknüpfung beansprucht noch die gesamte Adresse. Einmal aufräumen:
> Manager-Symbol vom Startbildschirm entfernen (deinstallieren, nicht nur die
> Verknüpfung löschen), dann `…/docbase/` installieren, danach `…/app/`.
> Anmeldung und Daten bleiben dabei erhalten – beide Apps teilen sich
> Konto und Server.

**Danach aufräumen:** Die Zeile `SETUP_TOKEN=` in der `.env` löschen und
`docker compose up -d` erneut ausführen. Der Endpunkt ist zwar ohnehin
gesperrt, sobald ein Konto existiert – aber ein nicht vorhandenes Geheimnis
kann auch nicht verloren gehen.

---

## Schritt 8 – KI Assistent einrichten (freiwillig)

Ohne diesen Schritt läuft alles ausser dem KI Assistenten.

1. Auf [platform.claude.com](https://platform.claude.com) anmelden und unter *Billing*
   Guthaben aufladen; abgerechnet wird nach Verbrauch. Im Claude-Abo Max sind 100 Dollar im
   Monat inbegriffen (Stand Dezember 2026), sobald man das Konto auf claude.ai unter
   *Einstellungen → Abrechnung → API credits* verknüpft. Nicht Gebrauchtes verfällt
2. Unter *API keys* einen Schlüssel erstellen und kopieren
3. In der App als Verwalter oben rechts **KI Assistent → Einrichten**, den Schlüssel
   einfügen und speichern. Er wird dabei beim Anbieter geprüft

Am NAS ist nichts zu tun: Der Schlüssel steht verschlüsselt in der Datenbank und nicht in
der `.env`. Verschlüsselt ist er mit dem `SESSION_SECRET` – wer das ändert, gibt danach
auch den Schlüssel neu ein.

**Monatslimit:** Für den ganzen Haushalt gelten höchstens 100 Dollar im Monat. Gezählt wird
nur, was der Manager verbraucht; andere Schlüssel desselben Kontos gehen vom selben Guthaben
ab, ohne dass er es sieht. Ein anderer
Betrag steht als `KI_LIMIT_MONAT` in der `.env`; in einer älteren `docker-compose.yml`
fehlt die Zeile dazu, sie steht in [infra/docker-compose.yml](../infra/docker-compose.yml).

---

## Wie Aktualisierungen ab jetzt ablaufen

```
git push auf main  →  GitHub Actions baut  →  GHCR  →  Watchtower zieht (max. 5 Min)  →  läuft
```

Für das Frontend baut Netlify parallel und veröffentlicht direkt.

> **Voraussetzung: ein `main`-Branch.** Die Entwicklung läuft auf
> Feature-Branches, veröffentlicht wird nur von `main`. Sobald der erste
> Branch dorthin zusammengeführt ist, greift die Automatik. Bis dahin lässt
> sich jeder Build von Hand anstossen (Actions → *Container veröffentlichen*
> → **Run workflow**).

**Kontrolle, ob eine Änderung angekommen ist:** `https://manager-api.alae.app/api/health`
zeigt `version` (der Git-SHA des laufenden Standes) und `uptime` (Sekunden
seit dem letzten Neustart). Nach einem Deploy steht die `uptime` wieder bei
fast null.

Ein Deploy sofort erzwingen, statt auf Watchtower zu warten:

```sh
docker compose pull && docker compose up -d
```

---

## Sicherung

Zwei Dinge müssen gesichert werden:

| Was | Wo | Wie |
|---|---|---|
| Dokumente | `/share/Dokumente/Manager` | Hybrid Backup Sync oder Snapshots |
| Datenbank | `/share/Container/manager/data` | Ebenfalls einschliessen |

Für eine garantiert konsistente Kopie der Datenbank – SQLite schreibt während
des Betriebs – eine nächtliche Aufgabe im QNAP-Aufgabenplaner einrichten:

```sh
docker exec manager-api node -e "
  const Database = require('better-sqlite3');
  const db = new Database('/data/manager.sqlite', { readonly: true });
  db.backup('/storage/.backup/manager-' + new Date().toISOString().slice(0,10) + '.sqlite');
"
```

Damit landet ein sauberer Abzug im Storage-Ordner und wird vom normalen
Dokumenten-Backup mitgenommen.

---

## Fehlersuche

| Symptom | Wahrscheinliche Ursache |
|---|---|
| `docker pull` meldet `denied` | Das Image existiert noch nicht (Workflow aus Schritt 1a nie gelaufen) **oder** das Paket ist noch privat (Schritt 1b). GHCR unterscheidet die beiden Fälle für anonyme Abrufe nicht – die Meldung ist immer `denied` |
| `manager-api.alae.app` nicht erreichbar | `cloudflared`-Container läuft nicht, oder Public Hostname zeigt auf `localhost` statt `manager-api:8080` |
| Anmeldung klappt, nach dem Neuladen wieder abgemeldet | `COOKIE_DOMAIN` ist nicht `.alae.app`, oder `VITE_API_URL` zeigt auf eine andere Domain als das Cookie |
| `permission denied` im Log | `PUID`/`PGID` passen nicht zum Besitzer der Ordner (Schritt 3) |
| Frontend zeigt „Keine Verbindung zum Server" | `VITE_API_URL` in Netlify fehlt oder ist falsch – nach Änderung neu deployen |
| Watchtower aktualisiert nicht | Label `com.centurylinklabs.watchtower.enable=true` fehlt am Container |
| Container Station zeigt bei der Anwendung „Others" statt „Running" | Kosmetisch. Container Station kennt für Anwendungen nur „alle laufen" oder „alle stehen". `manager-api` und `watchtower` melden zusätzlich einen Gesundheitszustand, `cloudflared` nicht – diese Mischung landet unter „Others". Massgeblich ist `docker ps`: Steht dort überall `Up`, ist alles in Ordnung |
| App kurz nach einem Deploy nicht erreichbar | Watchtower tauscht den Container aus und stoppt dabei kurz den alten. Nach ein bis zwei Minuten von selbst behoben – `docker ps` zeigt dann eine niedrige Laufzeit bei `manager-api` |
| Anmeldebildschirm statt Ersteinrichtung, obwohl noch kein Konto existiert | Die App erreicht das Backend nicht. Prüfen mit `curl -H "Origin: https://manager.alae.app" https://manager-api.alae.app/api/setup/status` – kommt dort `{"needsSetup":true}` samt `access-control-allow-origin`, liegt es an `VITE_API_URL` in Netlify |
| Browser zeigt eine alte Fassung, die installierte PWA aber die neue | Im Ausgabeordner lag eine Datei auf `/` (z. B. ein `index.html` aus der Zeit vor dem Umzug nach `/app/`). Netlify zieht eine vorhandene Datei jeder Weiterleitung vor – `manager.alae.app` lieferte sie aus, statt auf `/app/` umzuleiten. Die PWA startet direkt auf `/app/` und war deshalb aktuell. Der Ausgabeordner wird seither vor jedem Build geleert, und die Weiterleitung auf `/` steht auf `force` |
| Nach einem Merge erscheint die neue Fassung nicht | In Netlify unter **Deploys** steht „Auto Publishing Locked". Netlify baut dann zwar weiter, veröffentlicht aber nur den festgehaltenen Deploy. Über **Unlock to start auto publishing** lösen |
| KI Assistent meldet „in der App deaktiviert" | Der Anbieter lehnt ab, darunter steht seine Meldung: Guthaben aufgebraucht, Schlüssel gelöscht oder Limit beim Anbieter erreicht. Nach dem Beheben **Nochmals versuchen** antippen |
| Den Schlüssel zur KI wechseln | Den alten auf platform.claude.com löschen. Beim nächsten Auftrag meldet sich der KI Assistent ab und bietet dem Verwalter **Zugang ändern** an |
| KI Assistent ist plötzlich wieder „nicht eingerichtet" | Das `SESSION_SECRET` hat geändert, der gespeicherte Schlüssel lässt sich damit nicht mehr lesen. Neu eingeben |
| Setup-Bildschirm erscheint erneut | Das `data`-Volume ist nicht korrekt gemountet – die Datenbank landet sonst im Container und ist nach jedem Update weg |

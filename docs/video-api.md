# Video-System anbinden (Treffererkennung)

Diese Seite beschreibt, wie ein Kamera- oder Videosystem mit automatischer Treffererkennung
an Oche angebunden werden kann. Eingebaut ist das **Smartphone als Kamera** (Weg C). Für andere
Systeme gibt es zwei weitere Wege:

| Weg | Status | Wann sinnvoll |
|-----|--------|---------------|
| **A. Browser-Plugin** (`window.Oche`) | ✅ vorhanden | Erkennung läuft auf demselben Gerät wie die App oder kann per lokalem Netz/WebSocket an den Browser senden |
| **C. Smartphone** (`/cam`) | ✅ vorhanden (Testversion) | Ein Smartphone neben der Scheibe, ohne Installation, verbunden per QR-Code oder Link |
| **B. Server-API** (`/api/video/v1/…`) | 📝 geplant (nur Spezifikation) | Erkennung läuft auf einem anderen Gerät (z.B. Raspberry Pi mit Kamera am Board) und soll direkt mit dem Server reden |

Für den Anfang reicht fast immer **Weg A**. Weg B ist hier als Vertrag festgehalten, damit
später nichts umgebaut werden muss.

---

## Begriffe

| Feld | Bedeutung |
|------|-----------|
| `n`  | Zahl 1–20, `25` = Bull, `0` = daneben |
| `m`  | Multiplikator: `0` daneben, `1` Single, `2` Double, `3` Triple (Bull: 1 = 25, 2 = 50) |
| `r`  | Ring (optional): `in` = Single innen (zwischen Bull und Triple), `out` = Single aussen, `T`, `D`, `miss` |
| `x`, `y` | Position auf der Scheibe (optional), Mittelpunkt = 0/0, Radius Double-Ring aussen = 170 (mm, wie eine echte Steeldart-Scheibe) |
| `conf` | Sicherheit der Erkennung 0–1 (optional) |
| `src` | Herkunft, z.B. `kamera`. Die App zeigt so, ob ein Wurf getippt oder erkannt wurde |
| `game` | ID des laufenden Spiels. Gleich wie die ID des gespeicherten Spiels in der Statistik |

Beispiel-Wurf: `{ "n": 20, "m": 3, "r": "T", "conf": 0.97, "src": "kamera" }` = Triple 20.

---

## Weg C: Smartphone als Kamera (vorhanden)

```
 Smartphone /cam#<code> ──(WebSocket)──▶ Durable Object CamRoom ──(WebSocket)──▶ Tablet mit Oche
   cam.html + cam-detect.js                worker/src/cam.js                       index.html, camMsg()
```

- **Zugang:** vorerst nur für Admins (`camOk()` in der App, `adminOnly()` im Server).
- **Kopplung:** Das eingeloggte Tablet öffnet mit `POST /api/cam/<code>` einen Raum und zeigt den Link als
  QR-Code. Der Code (20 Hex) ist der Schlüssel fürs Smartphone, das Tablet hat zusätzlich einen eigenen
  Schlüssel (`k`). «Trennen» macht den Link ungültig, sonst verfällt er 60 Tage nach der letzten Nutzung.
- **Homescreen:** `/cam.webmanifest?c=<code>` (vom Worker) macht aus der Seite die App «Oche Remote». Der Code steckt in
  der Startadresse, weil Homescreen-Apps auf dem iPhone einen eigenen Speicher haben. Gilt der Link nicht mehr, scannt
  man den neuen QR-Code direkt in der App (`web/lib/jsqr.js`, Apache 2.0).
- **Nachrichten** (`t`): Smartphone → Tablet `dart` (`id, n, m, r, x, y` in mm, `conf`, `pic`), `takeout`, `fell`,
  `unknown` (etwas Neues, aber kein Dart erkannt), `st` (Status), `save` (Profil). Tablet → Smartphone `profs`, `saved`, `err`, `empty`. `fix`/`sample` (Lernbild, siehe unten).
  Der Raum reicht nur weiter und speichert nichts.
- **Lernen:** Wird ein Kamera-Dart am Tablet geändert (antippen, oder «Zurück» und neu tippen), schickt das Smartphone den
  Ausschnitt vor und nach dem Wurf, und das Tablet speichert ihn mit dem richtigen Feld: `PUT /api/cam-samples/<id>`,
  Tabelle `cam_samples` (nur Admins, höchstens 200 pro Verein). `GET`/`DELETE /api/cam-samples` = zählen/alle löschen.
- **Gerät:** Das Smartphone misst Rechenzeit und Bildgrösse und meldet `w` = `slow` oder `res` im Status.
- **Erkennung** (`web/cam-detect.js`, läuft ganz auf dem Smartphone): Die Scheibe wird am rot-grünen Ring gefunden
  und auf die Drähte eingerastet. Danach wird jedes ruhige Bild mit dem Bild vor dem Wurf verglichen, Schatten
  werden abgezogen, ein Pfeil-Modell eingepasst und die Spitze in Millimeter auf der Scheibe umgerechnet.
  Unter `conf` 0.75 zeigt das Tablet ein «?».
- **Profile:** Tabelle `cam_profiles` pro Verein, `GET /api/cams`, `PUT`/`DELETE /api/cams/<id>`.
- **Unruhiges Bild:** Flackern (auch in Streifen), Rauschen und leichtes Wackeln werden ausgeglichen. Kommt das Bild
  länger als 5 s nicht zur Ruhe, meldet das Smartphone `unruhig`. «Bild zur Fehlersuche» teilt vorher, nachher,
  Unterschied und Messwerte als ein Bild, nur auf Knopfdruck.
- **Grenzen:** gemessen mit gerechneten 3D-Bildern und einem bearbeiteten Foto einer echten Scheibe. Schwierig sind Kamera von oben oder gerade
  davor, verdeckte Pfeile, dunkles Licht und eine unsichtbare Spitze.

---

## Weg A: Browser-Plugin (vorhanden)

Ausführlich in [`erweiterungen.md`](erweiterungen.md). Kurz:

1. Plugin-Datei anlegen, z.B. `web/plugins/video.js`.
2. In `web/config.js` eintragen: `window.OCHE_PLUGINS = ['plugins/video.js'];`
3. Im Plugin Treffer weitergeben:

```js
// web/plugins/video.js – Beispiel: Erkennung schickt Treffer per WebSocket im lokalen Netz
const ws = new WebSocket('wss://kamera.local:8443/darts');      // Adresse des Erkennungs-Geräts
ws.onmessage = ev => {
  const msg = JSON.parse(ev.data);
  if (msg.type === 'dart') Oche.throwDart({ n: msg.n, m: msg.m, r: msg.r, src: 'kamera' });
  if (msg.type === 'takeout') Oche.next();                     // Darts gezogen = Aufnahme fertig
};
// Anzeige im Spielbildschirm
Oche.addPanel(() => `<div class="box"><small>Kamera: ${ws.readyState === 1 ? '🟢 verbunden' : '🔴 getrennt'}</small></div>`);
ws.onopen = ws.onclose = () => Oche.rerender();
// Korrekturen in der App an die Kamera melden (z.B. für Training der Erkennung)
Oche.on('undo', e => ws.readyState === 1 && ws.send(JSON.stringify({ type: 'undo', game: e.game })));
```

`Oche.throwDart` läuft durch dieselbe Spiellogik wie ein Tipp auf den Bildschirm
(Bust, Checkout, Statistik, alle Spiele). Rückgabe `true` = angenommen, `false` = gerade kein
Wurf möglich (z.B. Aufnahme schon voll oder kein Spiel offen).

**Hinweis https:** Die App läuft nur über https. Ein Browser erlaubt von dort aus nur
`wss://`-Verbindungen (nicht `ws://`). Das Erkennungs-Gerät braucht also ein Zertifikat, oder
die Verbindung läuft über Weg B.

---

## Weg B: Server-API (geplant)

> Noch **nicht gebaut**. Diese Spezifikation ist der Vertrag für später. Alle Pfade beginnen mit
> `/api/video/v1`. Antworten sind JSON. Fehler wie im Rest der API: `{ "error": "code", "message": "Text" }`.

### Idee

```
 Kamera/PC ──(HTTPS + WebSocket)──▶  Cloudflare Worker  ──(WebSocket)──▶  Tablet mit Oche
             Würfe, Status                 Durable Object «Board»            zeigt und zählt
```

Pro Board gibt es ein Durable Object (Cloudflare). Es hält die Verbindungen von Kamera und
Tablet und leitet Würfe in beide Richtungen weiter. Das Spiel selbst wird weiter in der App
gerechnet. Der Server prüft nur Format und Berechtigung.

### Anmeldung eines Geräts

Ein Admin des Vereins erzeugt in der App unter Admin einen **Geräte-Token** für ein Board.
Das Gerät schickt ihn bei jeder Anfrage mit:

```
Authorization: Device <token>
```

Ein Geräte-Token gehört zu genau einem Verein und einem Board, kann nur Würfe senden und
Status lesen und kann jederzeit widerrufen werden. Keine Benutzer-Passwörter auf dem Gerät.

| Methode | Pfad | Zweck |
|---------|------|-------|
| `POST` | `/api/video/v1/devices` | (App, Admin) Neues Gerät anlegen → `{ id, token, board }`. Token wird nur einmal angezeigt |
| `GET` | `/api/video/v1/devices` | (App, Admin) Geräte des Vereins auflisten |
| `DELETE` | `/api/video/v1/devices/{id}` | (App, Admin) Gerät widerrufen |

### Status und laufendes Spiel

| Methode | Pfad | Zweck |
|---------|------|-------|
| `GET` | `/api/video/v1/board` | (Gerät) Aktueller Stand: `{ board, game, gameType, player, round, dartsInTurn, targets }` oder `{ game: null }` |

`targets` = Felder, die gerade zählen (wie die Markierung auf der Scheibe in der App),
z.B. `[{ "n": 20, "m": 3 }]`. Damit kann die Erkennung unsichere Treffer besser einordnen.

### Würfe senden

| Methode | Pfad | Zweck |
|---------|------|-------|
| `POST` | `/api/video/v1/darts` | (Gerät) Einen Wurf melden |
| `POST` | `/api/video/v1/turn` | (Gerät) Aufnahme beenden (Darts gezogen) |
| `POST` | `/api/video/v1/undo` | (Gerät) Letzten Wurf zurücknehmen |

Body für `/darts`:

```json
{ "id": "kam-000123", "game": "abc123", "n": 20, "m": 3, "r": "T", "x": 2.1, "y": -101.4, "conf": 0.97, "t": 1797530000000 }
```

- `id` vom Gerät vergeben (eindeutig). Gleiche `id` zweimal = wird nur einmal gezählt.
- `game` optional. Fehlt sie, gilt der Wurf für das gerade laufende Spiel am Board.
- Antwort: `{ "ok": true, "accepted": true }` oder `accepted: false` mit Grund (`no_game`, `turn_full`, `game_over`).
- Unter einer einstellbaren Sicherheit (z.B. `conf < 0.8`) fragt die App nach, statt den Wurf direkt zu zählen.

### Live-Verbindung (WebSocket)

```
GET /api/video/v1/live      (Upgrade: websocket, Authorization: Device <token> oder Benutzer-Token)
```

Nachrichten sind JSON mit `type`:

| `type` | Richtung | Inhalt |
|--------|----------|--------|
| `dart` | Gerät → App | wie Body von `/darts` |
| `turn` | Gerät → App | `{ game }` Aufnahme fertig |
| `undo` | beide | `{ game }` |
| `state` | App → Gerät | wie `GET /board`, nach jeder Änderung |
| `status` | Gerät → App | `{ camera: "ok" \| "kein Bild" \| "kalibrieren", fps, temp }` |
| `ping` / `pong` | beide | alle 20 s |

### Video und Highlights (optional, später)

| Methode | Pfad | Zweck |
|---------|------|-------|
| `POST` | `/api/video/v1/clips` | (Gerät) Clip anmelden: `{ game, from, to, url, kind: "180" \| "checkout" \| "highlight" }` |
| `GET` | `/api/video/v1/clips?game=…` | (App) Clips zu einem Spiel |

Die Videos selbst liegen nicht in der D1-Datenbank, sondern z.B. in Cloudflare R2 oder auf
dem Gerät. In Oche wird nur der Link mit Spiel-ID und Zeitpunkt gespeichert. Die Zeitpunkte
passen zu den Ereignissen `dart` und `turn` (Feld `t`, Millisekunden).

### Datenbank (geplant)

```sql
-- worker/migrations/00xx_video.sql (noch nicht angelegt)
CREATE TABLE devices (id TEXT PRIMARY KEY, club TEXT NOT NULL, board TEXT NOT NULL, name TEXT,
  token_hash TEXT UNIQUE NOT NULL, created INTEGER NOT NULL, last_seen INTEGER);
CREATE TABLE clips (id TEXT PRIMARY KEY, club TEXT NOT NULL, game TEXT NOT NULL, t_from INTEGER,
  t_to INTEGER, kind TEXT, url TEXT NOT NULL, created INTEGER NOT NULL);
```

---

## Mit einem AI-Agenten umsetzen

Ein Coding-Agent (z.B. Claude Code) kann die Anbindung mit dieser Doku bauen. Vorgehen:

1. Agent auf das Repo `nullkru/oche` ansetzen und auf diese Datei und `CLAUDE.md` verweisen.
2. Erst Weg A bauen lassen (ein Plugin), das läuft ohne Server-Änderung.
3. Testen mit einem **Simulator** statt echter Kamera (siehe Prompt), danach echte Kamera.
4. Erst wenn nötig Weg B: Agent soll genau die Pfade oben umsetzen, als neue Migration und
   im Worker, und den Changelog nachführen.

Beispiel-Prompt:

> Lies `docs/video-api.md`, `docs/erweiterungen.md` und `CLAUDE.md` im Repo nullkru/oche.
> Baue ein Plugin `web/plugins/video.js` nach «Weg A», das sich per WebSocket mit
> `<Adresse der Erkennungs-Software>` verbindet und erkannte Würfe mit `Oche.throwDart`
> einträgt. Die Erkennungs-Software sendet `<Format beschreiben oder Beispiel einfügen>`.
> Baue zusätzlich einen kleinen Simulator (Node-Skript), der zufällige Würfe im gleichen
> Format sendet, damit ich ohne Kamera testen kann. Zeig im Spielbildschirm mit
> `Oche.addPanel` an, ob die Kamera verbunden ist. Keine Änderungen an der Spiellogik.

Für Weg B:

> Setze in `worker/` die geplante Server-API aus `docs/video-api.md` («Weg B») um:
> Migration für `devices`, Geräte-Token im Admin-Bereich (nur Admins des Vereins),
> `POST /api/video/v1/darts` und die WebSocket-Verbindung über ein Durable Object pro Board.
> Würfe müssen pro Verein getrennt sein (Spalte `club`, siehe `docs`/Migration 0007).

## Mit Programmierkenntnissen umsetzen

- **Erkennung:** Fertige Systeme wie Autodarts (Kameras + Software) liefern Treffer über eine
  eigene Schnittstelle. Eine kleine Brücke wandelt deren Format in das Format oben um.
  Eigene Erkennung ist möglich (z.B. OpenCV, 2–3 Kameras, Differenzbild vor/nach dem Wurf),
  aber deutlich aufwändiger.
- **Lokal testen:** `cd worker && npx wrangler dev`, App auf `http://localhost:8787`,
  Plugin in `web/config.js` eintragen. In der Browser-Konsole geht auch direkt
  `Oche.throwDart({ n: 20, m: 3, src: 'test' })`.
- **Regeln im Repo:** Direkt auf `main`, jeder Push deployt. Schema nur als neue Datei in
  `worker/migrations/`. Sichtbare Änderungen in `web/changelog.json`.

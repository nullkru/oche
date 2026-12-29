# Oche – Dart Scorer

Ein einziger Cloudflare Worker liefert alles aus:

- `web/` – die App (statische Dateien, Workers Static Assets)
- `worker/` – API + Login unter `/api/*`, Daten in D1 (SQLite)
- `worker/migrations/` – Datenbank-Schema, wird mit `wrangler d1 migrations apply` eingespielt
- `docs/erweiterungen.md` – Schnittstelle für Plugins (z.B. ein Kamera-/Videosystem)
- `docs/video-api.md` – Video-System mit Treffererkennung anbinden: Plugin-Weg, geplante Server-API, Anleitung für AI-Agenten

Kostet im Free-Plan nichts. Du brauchst Node.js, kein sudo.

## Spiele

X01, Cricket, 10erlä, Golf, Killer (2/3/5/7 Leben), Halve-It (Split Score), Shanghai, Around the Clock, High Score.

Training: Bob's 27, Checkout 121, Doubles-Jagd, Scoring.

## Benutzer und Admins

- Registrieren geht nur mit dem Einladungscode (`INVITE_CODE`).
- **Der erste registrierte Benutzer wird automatisch Admin.** Admins sehen oben den Knopf «Admin»
  und können dort andere Benutzer zum Admin machen, umbenennen, ein Foto setzen oder löschen.
- Jeder kann unter seinem Avatar oben rechts Anzeigename, Foto und Passwort ändern.
- Spieler (für Spiele und Statistik) sind unabhängig von den Logins. Unter «Spieler → Bearbeiten»
  gibt es Name, Farbe und Foto.

## 1. Erstes Deployment (lokal, ca. 10 Minuten)

```sh
cd worker
npx wrangler login                 # öffnet den Browser, mit deinem Cloudflare-Konto anmelden
npx wrangler d1 create oche        # zeigt eine database_id an
```

Die `database_id` in `worker/wrangler.toml` eintragen und committen. Dann:

```sh
npx wrangler d1 migrations apply oche --remote
npx wrangler d1 execute oche --remote --file seed.sql   # optional: eure bisherigen Spieler + Spiele
npx wrangler deploy                                     # zeigt die URL an: https://oche.<konto>.workers.dev
openssl rand -hex 32 | npx wrangler secret put PEPPER
npx wrangler secret put INVITE_CODE                     # Code für deine Kumpels, lang wählen
```

`PEPPER` danach nie ändern, sonst funktionieren die Passwörter nicht mehr.
`seed.sql` steht in `.gitignore`, eure Namen landen also nicht im Repo.

Danach die URL öffnen, als Erster registrieren: du bist Admin.

## 2. Automatisch deployen bei jedem Push (optional)

Der Workflow `.github/workflows/deploy.yml` spielt bei jedem Push auf `main` die Migrationen ein und deployt.
Ohne Secrets wird er einfach übersprungen.

1. Cloudflare Dashboard → **My Profile → API Tokens → Create Token → Vorlage «Edit Cloudflare Workers»**,
   zusätzlich die Berechtigung **Account → D1 → Edit** hinzufügen.
2. Im GitHub-Repo: **Settings → Secrets and variables → Actions**
   - `CLOUDFLARE_API_TOKEN` = der Token
   - `CLOUDFLARE_ACCOUNT_ID` = Account ID (rechts auf der Workers-Übersichtsseite)

## 3. Eigene Domain (optional)

Dashboard → Workers & Pages → `oche` → **Settings → Domains & Routes → Add → Custom Domain**,
z.B. `dart.deinedomain.ch` (die Domain muss bei Cloudflare liegen).

## TV-Anzeige

Zahnrad → «TV-Anzeige». Der TV zeigt `web/tv.html` (Adresse `/tv`), das Tablet schickt den Spielstand über den Worker
(`worker/src/tv.js`, ein Durable Object pro gekoppeltem TV, im Gratis-Plan enthalten). Gekoppelt wird per Google Cast oder per Code.
Fürs Casten wird der öffentliche Empfänger DashCast benutzt (`OCHE_CAST_APP` in `web/config.js`), der nur die Adresse der TV-Seite bekommt.

## 4. Google-Login (optional)

1. https://console.cloud.google.com/auth/clients → OAuth-Client vom Typ **Web application**.
2. **Authorized JavaScript origins**: die URL deiner App, z.B. `https://oche.<konto>.workers.dev`
3. Client-ID in `wrangler.toml` bei `GOOGLE_CLIENT_ID` eintragen und deployen.

## Changelog

Die Änderungen stehen in `web/changelog.json` und erscheinen in der App unter «Admin». Bei jeder sichtbaren Änderung oben einen Eintrag ergänzen.

## Lokal entwickeln

```sh
cd worker
printf 'PEPPER=dev\nINVITE_CODE=dev\n' > .dev.vars
npx wrangler d1 migrations apply oche --local
npx wrangler dev        # http://localhost:8787
```

## Betrieb

```sh
# Backup
npx wrangler d1 export oche --remote --output backup.sql

# Jemanden zum Admin machen, falls kein Admin mehr Zugriff hat
npx wrangler d1 execute oche --remote --command "UPDATE users SET admin=1 WHERE login='pw:<name klein>'"
```

Passwort vergessen: ein Admin setzt unter «Admin → Bearbeiten» ein neues Passwort. Das alte wird nie angezeigt.

## Gut zu wissen

- Alle eingeloggten Benutzer sehen und bearbeiten dieselben Spieler und Statistiken.
- Es können mehrere Spiele gleichzeitig laufen, sie stehen im Menü unter den Spielmodi.
  Laufende Spiele liegen auf dem Gerät. Fertige Spiele gehen in die zentrale DB,
  ohne Netz werden sie nachgereicht.

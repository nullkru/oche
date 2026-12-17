# Oche – Dart Scorer

- `web/` – die App, läuft auf GitHub Pages
- `worker/` – API + Login, läuft auf Cloudflare Workers, Daten in D1 (SQLite)

Setup dauert ca. 15 Minuten. Du brauchst Node.js, kein sudo.

## 1. Backend

```sh
cd worker
npx wrangler login
npx wrangler d1 create oche
```

Die angezeigte `database_id` in `wrangler.toml` eintragen, dort auch `ALLOWED_ORIGIN`
auf `https://<dein-github-name>.github.io` setzen. Dann:

```sh
npx wrangler d1 execute oche --remote --file schema.sql
npx wrangler d1 execute oche --remote --file seed.sql   # eure bisherigen Spieler + Spiele
npx wrangler deploy
openssl rand -hex 32 | npx wrangler secret put PEPPER
npx wrangler secret put INVITE_CODE                     # Code für deine Kumpels, lang wählen
```

`PEPPER` danach nie ändern, sonst funktionieren die Passwörter nicht mehr.

## 2. Frontend

1. In `web/config.js` die Worker-URL eintragen (zeigt `wrangler deploy` an).
2. Neues GitHub-Repo `oche` anlegen und pushen:
   ```sh
   cd ..
   git init -b main
   git add .
   git commit -m "Oche dart scorer"
   git remote add origin git@github.com:<dein-github-name>/oche.git
   git push -u origin main
   ```
3. Im Repo: **Settings → Pages → Source: GitHub Actions**. Unter **Actions** den Workflow einmal starten.
4. Fertig: `https://<dein-github-name>.github.io/oche/`

`seed.sql` steht in `.gitignore`, eure Namen landen also nicht im Repo.

## 3. Google-Login (optional)

1. https://console.cloud.google.com/auth/clients → OAuth-Client vom Typ **Web application**.
2. **Authorized JavaScript origins**: `https://<dein-github-name>.github.io`
3. Client-ID in `wrangler.toml` bei `GOOGLE_CLIENT_ID` eintragen, `npx wrangler deploy`.

Ein Client-Secret braucht es nicht. Ohne Client-ID erscheint einfach kein Google-Button.

## Betrieb

```sh
# Backup
npx wrangler d1 export oche --remote --output backup.sql

# Benutzer anzeigen
npx wrangler d1 execute oche --remote --command "SELECT name, login FROM users"

# Jemanden rauswerfen (danach INVITE_CODE ändern)
npx wrangler d1 execute oche --remote --command "DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE name='X'); DELETE FROM users WHERE name='X';"
```

Passwort vergessen: Benutzer löschen und neu registrieren lassen. Spieler und Statistiken bleiben.

## Gut zu wissen

- Alle eingeloggten Benutzer sehen und bearbeiten dieselben Spieler und Statistiken.
- Ein laufendes Spiel liegt auf dem Gerät. Fertige Spiele gehen in die zentrale DB,
  ohne Netz werden sie nachgereicht.

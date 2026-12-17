# Oche – Hinweise für Claude

- Direkt auf `main` pushen, kein PR. Jeder Push deployt automatisch auf Cloudflare (GitHub Action).
- Texte in der App und im Changelog: Deutsch (Schweiz, kein ß), einfach und für Spieler verständlich.
- **Changelog pflegen:** Bei jeder Änderung, die Benutzer bemerken, oben in `web/changelog.json` einen
  Eintrag ergänzen (`d` = Datum JJJJ-MM-TT, `t` = Titel, `x` = Liste kurzer Sätze). Der Changelog
  erscheint im Admin-Bereich unter den Benutzern. Reine Technik-Änderungen ohne sichtbare Wirkung
  brauchen keinen Eintrag.
- Schema-Änderungen nur als neue Datei in `worker/migrations/` (werden beim Deploy eingespielt).
- `seed.sql` enthält echte Namen und bleibt in `.gitignore`.

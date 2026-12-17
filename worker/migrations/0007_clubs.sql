-- Vereine: jeder Verein hat eigene Benutzer, Spieler, Spiele und eigenes Aktivitätslog.
-- Alles Bestehende gehört zum Verein «oche-420» (Einladungscode wie bisher aus dem Secret INVITE_CODE).
CREATE TABLE IF NOT EXISTS clubs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  code_hash TEXT UNIQUE,   -- HMAC des Einladungscodes
  code_enc TEXT,           -- Einladungscode verschlüsselt, damit der Besitzer ihn anzeigen kann
  created INTEGER NOT NULL
);
INSERT OR IGNORE INTO clubs (id, name, created) VALUES ('420', 'oche-420', 0);
ALTER TABLE users ADD COLUMN club TEXT NOT NULL DEFAULT '420';
-- Gemeinsames Vereinskonto («oche» für 420, «oche-<verein>» für neue Vereine)
ALTER TABLE users ADD COLUMN shared INTEGER NOT NULL DEFAULT 0;
UPDATE users SET shared = 1 WHERE login = 'pw:oche';
ALTER TABLE players ADD COLUMN club TEXT NOT NULL DEFAULT '420';
ALTER TABLE matches ADD COLUMN club TEXT NOT NULL DEFAULT '420';
ALTER TABLE log ADD COLUMN club TEXT NOT NULL DEFAULT '420';
CREATE INDEX IF NOT EXISTS users_club ON users(club);
CREATE INDEX IF NOT EXISTS players_club ON players(club);
CREATE INDEX IF NOT EXISTS matches_club ON matches(club);
CREATE INDEX IF NOT EXISTS log_club ON log(club, id);

-- Vollständiges Protokoll pro Spiel (alle Eingaben), getrennt von matches, damit der Sync klein bleibt.
-- Bestehende Spiele bleiben unverändert (kein Protokoll).
CREATE TABLE IF NOT EXISTS match_logs (id TEXT PRIMARY KEY, club TEXT NOT NULL DEFAULT '420', data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS match_logs_club ON match_logs(club);

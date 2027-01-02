-- Lernbilder der Kamera: bei einer Korrektur die Scheibe vor und nach dem Wurf und das richtige Feld. Neue Tabelle, bestehende Daten bleiben unverändert.
CREATE TABLE IF NOT EXISTS cam_samples (id TEXT PRIMARY KEY, club TEXT NOT NULL, at INTEGER NOT NULL, data TEXT NOT NULL, a TEXT NOT NULL, b TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS cam_samples_club ON cam_samples(club, at);

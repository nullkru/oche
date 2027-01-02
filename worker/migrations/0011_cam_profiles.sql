-- Kamera-Profile pro Verein (Aufstellung, Linse, Zoom, Kalibrierung des Smartphones). Bestehende Daten bleiben unverändert.
CREATE TABLE IF NOT EXISTS cam_profiles (id TEXT PRIMARY KEY, club TEXT NOT NULL DEFAULT '420', data TEXT NOT NULL, updated INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS cam_profiles_club ON cam_profiles(club);

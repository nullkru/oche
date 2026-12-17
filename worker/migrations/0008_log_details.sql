-- Aktivitätslog: mehr Details für Admins (IP, Ort, Gerät)
ALTER TABLE log ADD COLUMN ip TEXT;
ALTER TABLE log ADD COLUMN place TEXT;
ALTER TABLE log ADD COLUMN ua TEXT;

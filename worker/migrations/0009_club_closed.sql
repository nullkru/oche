-- Vereine: Einladungen können gesperrt werden (closed=1). Bestehende Vereine bleiben offen.
ALTER TABLE clubs ADD COLUMN closed INTEGER NOT NULL DEFAULT 0;

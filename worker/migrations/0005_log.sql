-- Aktivitätslog für Admins: wer hat wann was gemacht (ohne Passwörter)
CREATE TABLE IF NOT EXISTS log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  t INTEGER NOT NULL,
  uid TEXT,
  who TEXT,
  ref TEXT,
  txt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS log_t ON log(t);

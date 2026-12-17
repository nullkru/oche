-- Admin-Rolle und Profilfoto für Benutzer
ALTER TABLE users ADD COLUMN admin INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN photo TEXT;
-- Gibt es noch keinen Admin, wird der älteste Benutzer Admin
UPDATE users SET admin = 1
 WHERE id = (SELECT id FROM users ORDER BY created LIMIT 1)
   AND NOT EXISTS (SELECT 1 FROM users WHERE admin = 1);

-- Gemeinsames Konto «oche»: Passwort zusätzlich verschlüsselt, damit Admins es anzeigen können
ALTER TABLE users ADD COLUMN pw_enc TEXT;
-- «oche» ist nie Admin
UPDATE users SET admin = 0 WHERE login = 'pw:oche';

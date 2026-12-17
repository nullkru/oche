-- Jeder Benutzer (ausser dem gemeinsamen Konto «oche») bekommt einen verknüpften Spieler.
-- 1) Unverknüpften Spieler mit gleichem Namen übernehmen
UPDATE users SET player_id = (
  SELECT p.id FROM players p
  WHERE lower(json_extract(p.data, '$.name')) = lower(users.name)
    AND p.id NOT IN (SELECT player_id FROM users WHERE player_id IS NOT NULL)
  LIMIT 1)
WHERE player_id IS NULL AND login <> 'pw:oche';
-- 2) Sonst neuen Spieler anlegen (id = 'u' + Benutzer-id)
INSERT OR IGNORE INTO players (id, data)
SELECT 'u' || id, CASE WHEN photo IS NULL
  THEN json_object('name', name, 'color', '#4ea8ff', 'adj', json_object(), 'since', 0)
  ELSE json_object('name', name, 'color', '#4ea8ff', 'adj', json_object(), 'since', 0, 'photo', photo) END
FROM users WHERE player_id IS NULL AND login <> 'pw:oche';
UPDATE users SET player_id = 'u' || id WHERE player_id IS NULL AND login <> 'pw:oche';
-- Besitzer (Mirko) ist immer Admin
UPDATE users SET admin = 1 WHERE login = 'pw:mirk';

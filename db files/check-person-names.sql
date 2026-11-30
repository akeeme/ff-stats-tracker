-- Read-only: live player rows whose name differs from their person's name. Expect 0 rows.
-- A row here is either a deliberate per-season name or a pre-fix rename that never reached people.name.
-- ssh keemlab 'docker exec -i supabase-db psql -X -U supabase_admin -d postgres' < "db files/check-person-names.sql"
SELECT p.id AS player_id, p.season, p.name AS player_name, pe.id AS person_id, pe.name AS person_name
FROM statstracker.players p
JOIN statstracker.people pe ON pe.id = COALESCE(p.canonical_player_id, p.id)
WHERE NOT p.is_deleted AND p.name <> pe.name
ORDER BY pe.id, p.season;

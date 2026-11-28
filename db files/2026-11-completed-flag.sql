-- One-time data fix: mark already-played games as completed.
-- Manual, reviewed script (NOT run at startup). Run on prod only after akeeme approves:
--   docker exec -i supabase-db psql -X -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < "db files/2026-11-completed-flag.sql"
--
-- Rule: a non-deleted game counts as played if completed is already true, OR either score is non-zero, OR it has a
-- winner. Every such game with completed = false/NULL gets completed = true. Nothing else changes: scores, winners
-- and teams stay as they are. A real 0-0 game with no winner can't be told apart from an unplayed one, so it stays open
-- (prod has none today).
-- The app doesn't depend on this: it reads "played" with the same rule. This makes the stored flag match.

-- 1) dry run: the rows that will change
SELECT id, season, week, team1_score, team2_score, winning_team_id, completed
FROM statstracker.games
WHERE NOT is_deleted AND completed IS NOT TRUE
  AND (COALESCE(team1_score, 0) <> 0 OR COALESCE(team2_score, 0) <> 0 OR winning_team_id IS NOT NULL)
ORDER BY season, week, id;

BEGIN;
UPDATE statstracker.games
SET completed = true, version = version + 1
WHERE NOT is_deleted AND completed IS NOT TRUE
  AND (COALESCE(team1_score, 0) <> 0 OR COALESCE(team2_score, 0) <> 0 OR winning_team_id IS NOT NULL);

-- 2) checks, both must be 0 before COMMIT. A failed check raises an error and rolls everything back.
DO $$
DECLARE left_open int; bad_winner int;
BEGIN
  SELECT count(*) INTO left_open FROM statstracker.games
  WHERE NOT is_deleted AND completed IS NOT TRUE
    AND (COALESCE(team1_score, 0) <> 0 OR COALESCE(team2_score, 0) <> 0 OR winning_team_id IS NOT NULL);
  -- the winner must match the scores on every completed game (no change made here, just a guard)
  SELECT count(*) INTO bad_winner FROM statstracker.games
  WHERE NOT is_deleted AND completed
    AND winning_team_id IS DISTINCT FROM CASE WHEN team1_score > team2_score THEN team1_id WHEN team2_score > team1_score THEN team2_id END;
  IF left_open <> 0 OR bad_winner <> 0 THEN
    RAISE EXCEPTION 'check failed: % still open, % winners not matching scores', left_open, bad_winner;
  END IF;
END $$;
COMMIT;

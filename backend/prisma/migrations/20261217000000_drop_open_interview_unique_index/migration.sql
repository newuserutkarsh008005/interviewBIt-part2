-- Keep fresh and upgraded databases aligned with the application-level advisory lock.
-- Existing users may have multiple historical open interviews, so this partial unique index
-- cannot be a database invariant.
DROP INDEX IF EXISTS "Interview_one_open_per_user";

-- For the daily job that adds sessions to series without an end. Nobody is signed
-- in then, so app_user couldn't. What this one may do is in 0011 and 0012.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_scheduler') THEN
    CREATE ROLE app_scheduler NOLOGIN;
  END IF;
END
$$;--> statement-breakpoint
GRANT app_scheduler TO CURRENT_USER;--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO app_scheduler;

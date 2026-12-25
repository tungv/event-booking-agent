-- For what Shopify says about payments. A webhook and a daily job work for nobody
-- in particular, so app_user couldn't. What this one may do is in 0016 and 0017.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_payments') THEN
    CREATE ROLE app_payments NOLOGIN;
  END IF;
END
$$;--> statement-breakpoint
GRANT app_payments TO CURRENT_USER;--> statement-breakpoint
GRANT USAGE ON SCHEMA public, app TO app_payments;

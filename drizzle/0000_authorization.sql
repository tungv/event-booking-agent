-- The app connects as Neon's owner role, which has BYPASSRLS. Every request
-- therefore switches to this role inside its transaction (see src/db/client.ts).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    CREATE ROLE app_user NOLOGIN;
  END IF;
END
$$;--> statement-breakpoint
GRANT app_user TO CURRENT_USER;--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS app;--> statement-breakpoint
GRANT USAGE ON SCHEMA app TO app_user;--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO app_user;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_user;--> statement-breakpoint

-- The app only says who is asking and which store they are in. It never says
-- what they are allowed to do: the role is looked up here.
CREATE FUNCTION app.current_user_id() RETURNS text
LANGUAGE sql STABLE SET search_path = ''
AS $$ SELECT nullif(current_setting('app.user_id', true), '') $$;--> statement-breakpoint

CREATE FUNCTION app.current_store_id() RETURNS uuid
LANGUAGE sql STABLE SET search_path = ''
AS $$ SELECT nullif(current_setting('app.store_id', true), '')::uuid $$;--> statement-breakpoint

-- plpgsql, because its body is not checked until first use and the tables do
-- not exist yet. SECURITY DEFINER, so that policies on store_accounts can call
-- these without recursing into themselves.
CREATE FUNCTION app.current_account_id() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  RETURN (
    SELECT id FROM public.store_accounts
    WHERE store_id = app.current_store_id() AND user_id = app.current_user_id()
  );
END
$$;--> statement-breakpoint

CREATE FUNCTION app.is_staff() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public.store_accounts
    WHERE store_id = app.current_store_id() AND user_id = app.current_user_id()
      AND role IN ('owner', 'staff')
  );
END
$$;--> statement-breakpoint

CREATE FUNCTION app.is_owner() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public.store_accounts
    WHERE store_id = app.current_store_id() AND user_id = app.current_user_id()
      AND role = 'owner'
  );
END
$$;

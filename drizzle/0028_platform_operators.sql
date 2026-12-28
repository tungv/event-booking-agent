CREATE TABLE app.platform_operators (user_id text PRIMARY KEY CHECK (user_id <> ''));
--> statement-breakpoint
REVOKE ALL ON app.platform_operators FROM PUBLIC, app_user, app_scheduler, app_payments;
--> statement-breakpoint
CREATE FUNCTION app.is_operator() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT FROM app.platform_operators WHERE user_id = app.current_user_id())
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.is_operator() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.is_operator() TO app_user;

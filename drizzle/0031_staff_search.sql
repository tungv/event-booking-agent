CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA public;
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;
--> statement-breakpoint
-- Pin the dictionary for expression indexes. Reindex if its rules change.
CREATE FUNCTION app.search_text(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = ''
AS $$ SELECT lower(public.unaccent('public.unaccent'::regdictionary, normalize(value))) $$;
--> statement-breakpoint
CREATE INDEX store_accounts_name_search ON store_accounts USING gin (app.search_text(name) public.gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX store_accounts_email_search ON store_accounts USING gin (app.search_text(email) public.gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX hosts_name_search ON hosts USING gin (app.search_text(name) public.gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX hosts_title_search ON hosts USING gin (app.search_text(title) public.gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX events_title_search ON events USING gin (app.search_text(title) public.gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX bookings_reference_search ON bookings USING gin (app.search_text(reference) public.gin_trgm_ops);

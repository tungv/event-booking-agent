-- One bounded row per identity and assistant, shared by all stores and chats.
CREATE TABLE app.assistant_usage (
  person text NOT NULL,
  assistant public.agent_name NOT NULL,
  day_utc date,
  daily integer NOT NULL DEFAULT 0,
  recent timestamptz[] NOT NULL DEFAULT '{}',
  leases jsonb NOT NULL DEFAULT '{}',
  PRIMARY KEY (person, assistant)
);
--> statement-breakpoint
REVOKE ALL ON app.assistant_usage FROM PUBLIC, app_user, app_scheduler, app_payments;
--> statement-breakpoint
CREATE FUNCTION app.admit_assistant(kind public.agent_name)
RETURNS TABLE (lease uuid, reason text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  who text := app.current_user_id();
  staff boolean := kind = 'event';
  usage app.assistant_usage%ROWTYPE;
  at_time timestamptz;
  today date;
BEGIN
  IF app.current_account_id() IS NULL OR (staff AND NOT app.is_staff()) THEN
    RAISE EXCEPTION 'Assistant unavailable' USING ERRCODE = '42501';
  END IF;
  INSERT INTO app.assistant_usage (person, assistant) VALUES (who, kind)
    ON CONFLICT DO NOTHING;
  SELECT * INTO STRICT usage FROM app.assistant_usage
    WHERE person = who AND assistant = kind FOR UPDATE;
  at_time := clock_timestamp();
  today := (at_time AT TIME ZONE 'UTC')::date;
  IF usage.day_utc IS DISTINCT FROM today THEN usage.daily := 0; END IF;
  SELECT ARRAY(SELECT ts FROM unnest(usage.recent) ts
    WHERE ts > at_time - interval '1 minute') INTO usage.recent;
  SELECT coalesce(jsonb_object_agg(key, value), '{}') INTO usage.leases
    FROM jsonb_each_text(usage.leases) WHERE value::timestamptz > at_time;

  reason := CASE
    WHEN usage.daily >= (CASE WHEN staff THEN 300 ELSE 100 END) THEN 'day'
    WHEN cardinality(usage.recent) >= (CASE WHEN staff THEN 20 ELSE 10 END) THEN 'minute'
    WHEN (SELECT count(*) FROM jsonb_object_keys(usage.leases)) >=
      (CASE WHEN staff THEN 2 ELSE 1 END) THEN 'concurrent'
  END;
  IF reason IS NULL THEN
    lease := gen_random_uuid();
    -- Outlive the route's 60/120 second deadline if its worker dies.
    UPDATE app.assistant_usage SET day_utc = today, daily = usage.daily + 1,
      recent = array_append(usage.recent, at_time),
      leases = usage.leases || jsonb_build_object(lease::text,
        at_time + CASE WHEN staff THEN interval '125 seconds' ELSE interval '65 seconds' END)
      WHERE person = who AND assistant = kind;
  END IF;
  RETURN NEXT;
END $$;
--> statement-breakpoint
CREATE FUNCTION app.release_assistant(kind public.agent_name, lease uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  UPDATE app.assistant_usage SET leases = leases - lease::text
    WHERE person = app.current_user_id() AND assistant = kind AND leases ? lease::text
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admit_assistant(public.agent_name), app.release_assistant(public.agent_name, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.admit_assistant(public.agent_name), app.release_assistant(public.agent_name, uuid) TO app_user;

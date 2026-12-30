-- Trace writes are best effort and can arrive after the booking commits.
-- Keep a receipt in the booking transaction without requiring a trace row.
CREATE TABLE app.booking_receipts (
  booking_id uuid PRIMARY KEY REFERENCES public.bookings(id) ON DELETE CASCADE,
  step_id uuid NOT NULL
);
--> statement-breakpoint
CREATE INDEX booking_receipts_step ON app.booking_receipts(step_id);
--> statement-breakpoint
REVOKE ALL ON app.booking_receipts FROM PUBLIC, app_user, app_scheduler, app_payments;
--> statement-breakpoint
CREATE FUNCTION app.record_booking_receipt() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  step uuid := nullif(current_setting('app.booking_step', true), '')::uuid;
BEGIN
  IF step IS NOT NULL AND current_setting('app.booking_source', true) = 'support' THEN
    INSERT INTO app.booking_receipts VALUES (NEW.id, step);
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER booking_receipt AFTER INSERT ON public.bookings
FOR EACH ROW EXECUTE FUNCTION app.record_booking_receipt();
--> statement-breakpoint
-- Only current statuses leave this boundary, even for an all-store operator.
CREATE FUNCTION app.booking_outcome(step uuid) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT array_agg(b.status::text ORDER BY b.status)
  FROM app.booking_receipts p
  JOIN public.agent_steps s ON s.id = p.step_id
  JOIN public.agent_runs r ON r.id = s.run_id AND r.store_id = s.store_id
  JOIN public.agent_conversations c ON c.id = r.conversation_id AND c.store_id = r.store_id
  JOIN public.bookings b ON b.id = p.booking_id AND b.store_id = c.store_id AND b.account_id = c.account_id
  WHERE p.step_id = step AND s.kind = 'tool' AND s.tool = 'bookSeats'
    AND c.agent = 'support' AND app.is_operator()
    AND (app.current_store_id() IS NULL OR c.store_id = app.current_store_id())
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.booking_outcome(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.booking_outcome(uuid) TO app_user;

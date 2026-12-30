-- Event DELETE is already staff-only. Keep direct booking DELETE revoked.
-- Any remaining booking blocks the session cascade via bookings_session_fk
-- and rolls back the entire deletion, including the rows removed here.
CREATE FUNCTION app.delete_cancelled_bookings() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  DELETE FROM public.bookings b USING public.event_sessions s
  WHERE s.store_id = OLD.store_id AND s.event_id = OLD.id
    AND b.store_id = s.store_id AND b.session_id = s.id
    AND b.status = 'cancelled'
    AND b.payment_id IS NULL
    AND b.payment_status IN ('unpaid', 'not_required');
  RETURN OLD;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.delete_cancelled_bookings() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER delete_cancelled_bookings BEFORE DELETE ON public.events
FOR EACH ROW EXECUTE FUNCTION app.delete_cancelled_bookings();

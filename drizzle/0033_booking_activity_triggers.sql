-- Only the trigger owner can write. Runtime roles cannot edit the history.
REVOKE INSERT, UPDATE, DELETE ON public.booking_activity FROM app_user;--> statement-breakpoint

CREATE FUNCTION app.log_booking_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := app.current_account_id();
  origin text;
  delta jsonb;
BEGIN
  origin := CASE
    WHEN current_setting('role') = 'app_payments' THEN 'shopify'
    WHEN actor IS NULL THEN 'system'
    WHEN current_setting('app.booking_source', true) IN ('support', 'mcp') THEN current_setting('app.booking_source')
    WHEN app.is_staff() THEN 'staff'
    ELSE 'customer'
  END;

  IF TG_TABLE_NAME = 'event_sessions' THEN
    INSERT INTO public.booking_activity (store_id, booking_id, actor_id, source, changes)
    SELECT b.store_id, b.id, actor, origin,
           jsonb_build_object('previousStart', OLD.starts_at, 'start', NEW.starts_at,
                              'previousEnd', OLD.ends_at, 'end', NEW.ends_at)
    FROM public.bookings b
    WHERE b.store_id = NEW.store_id AND b.session_id = NEW.id
      AND b.status IN ('pending', 'confirmed');
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    delta := jsonb_build_object('created', true, 'seats', NEW.seats);
  ELSE
    delta := jsonb_strip_nulls(jsonb_build_object(
      'status', CASE WHEN OLD.status <> NEW.status THEN NEW.status END,
      'payment', CASE WHEN OLD.payment_status <> NEW.payment_status THEN NEW.payment_status END,
      'seats', CASE WHEN OLD.seats <> NEW.seats THEN NEW.seats END,
      'previousSeats', CASE WHEN OLD.seats <> NEW.seats THEN OLD.seats END,
      'totalMinor', CASE WHEN OLD.total_minor <> NEW.total_minor THEN NEW.total_minor END,
      'refundedMinor', CASE WHEN OLD.refunded_minor <> NEW.refunded_minor THEN NEW.refunded_minor END,
      'refundStarted', CASE WHEN OLD.refund_key IS NULL AND NEW.refund_key IS NOT NULL THEN true END
    ));
    IF OLD.session_id <> NEW.session_id THEN
      delta := delta || jsonb_build_object(
        'previousStart', (SELECT starts_at FROM public.event_sessions WHERE store_id = OLD.store_id AND id = OLD.session_id),
        'start', (SELECT starts_at FROM public.event_sessions WHERE store_id = NEW.store_id AND id = NEW.session_id)
      );
    END IF;
  END IF;
  IF delta <> '{}'::jsonb THEN
    INSERT INTO public.booking_activity (store_id, booking_id, actor_id, source, changes)
    VALUES (NEW.store_id, NEW.id, actor, origin, delta);
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.log_booking_change() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER booking_activity AFTER INSERT OR UPDATE ON public.bookings
FOR EACH ROW EXECUTE FUNCTION app.log_booking_change();--> statement-breakpoint
CREATE TRIGGER booking_rescheduled AFTER UPDATE ON public.event_sessions
FOR EACH ROW WHEN (OLD.starts_at IS DISTINCT FROM NEW.starts_at OR OLD.ends_at IS DISTINCT FROM NEW.ends_at)
EXECUTE FUNCTION app.log_booking_change();

-- RLS decides which rows someone can touch. These triggers decide which changes
-- they can make to them. Errors use the message as a stable code that
-- src/db/errors.ts turns into a sentence.

-- Whoever creates a store owns it.
CREATE FUNCTION app.stores_add_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.store_accounts (store_id, user_id, role)
  VALUES (NEW.id, NEW.created_by, 'owner');
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER stores_add_owner AFTER INSERT ON stores
FOR EACH ROW EXECUTE FUNCTION app.stores_add_owner();--> statement-breakpoint

CREATE FUNCTION app.store_accounts_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NEW.store_id <> OLD.store_id OR NEW.user_id <> OLD.user_id THEN
    RAISE EXCEPTION 'ACCOUNT_IMMUTABLE';
  END IF;
  IF NEW.role <> OLD.role THEN
    IF NOT app.is_owner() THEN
      RAISE EXCEPTION 'OWNER_ONLY';
    END IF;
    IF OLD.role = 'owner' THEN
      -- Serialise owner changes, so two owners cannot demote each other at once.
      PERFORM 1 FROM public.stores WHERE id = OLD.store_id FOR UPDATE;
      IF NOT EXISTS (
        SELECT 1 FROM public.store_accounts
        WHERE store_id = OLD.store_id AND role = 'owner' AND id <> OLD.id
      ) THEN
        RAISE EXCEPTION 'LAST_OWNER';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER store_accounts_guard BEFORE UPDATE ON store_accounts
FOR EACH ROW EXECUTE FUNCTION app.store_accounts_guard();--> statement-breakpoint

CREATE FUNCTION app.bookings_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  staff boolean := app.is_staff();
  target record;
  previous record;
  moved boolean := false;
  resized boolean := false;
BEGIN
  -- Locking the event (not the session) makes a concurrent "cancel event" wait
  -- for this booking, and then include it. Locking the session here as well
  -- would deadlock with the seat count update below.
  SELECT s.starts_at, s.status AS session_status, s.event_id,
         e.status AS event_status, e.price_minor
  INTO target
  FROM public.event_sessions s
  JOIN public.events e ON e.id = s.event_id
  WHERE s.id = NEW.session_id AND s.store_id = NEW.store_id
  FOR SHARE OF e;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_NOT_FOUND';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.id <> OLD.id OR NEW.store_id <> OLD.store_id
       OR NEW.account_id <> OLD.account_id OR NEW.reference <> OLD.reference THEN
      RAISE EXCEPTION 'BOOKING_IMMUTABLE';
    END IF;
    moved := NEW.session_id <> OLD.session_id;
    resized := NEW.seats <> OLD.seats;
  END IF;

  IF TG_OP = 'INSERT' OR moved OR resized THEN
    IF target.event_status <> 'published' OR target.session_status <> 'scheduled' THEN
      RAISE EXCEPTION 'SESSION_UNAVAILABLE';
    END IF;
    IF target.starts_at <= now() THEN
      RAISE EXCEPTION 'SESSION_STARTED';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.status := 'pending';
    NEW.total_minor := target.price_minor * NEW.seats;
    NEW.payment_status := CASE WHEN NEW.total_minor = 0
      THEN 'not_required' ELSE 'unpaid' END::public.payment_status;
    RETURN NEW;
  END IF;

  IF moved OR resized THEN
    IF OLD.status NOT IN ('pending', 'confirmed') THEN
      RAISE EXCEPTION 'BOOKING_CLOSED';
    END IF;
    SELECT s.event_id, s.starts_at INTO previous
    FROM public.event_sessions s WHERE s.id = OLD.session_id;
    IF previous.event_id <> target.event_id THEN
      RAISE EXCEPTION 'DIFFERENT_EVENT';
    END IF;
    IF NOT staff AND previous.starts_at <= now() THEN
      RAISE EXCEPTION 'SESSION_STARTED';
    END IF;
    -- A change the customer makes needs to be accepted again.
    IF NOT staff THEN
      NEW.status := 'pending';
    END IF;
  END IF;

  IF resized THEN
    IF OLD.payment_status NOT IN ('unpaid', 'not_required') THEN
      RAISE EXCEPTION 'SEATS_LOCKED';
    END IF;
    NEW.total_minor := target.price_minor * NEW.seats;
    NEW.payment_status := CASE WHEN NEW.total_minor = 0
      THEN 'not_required' ELSE 'unpaid' END::public.payment_status;
  ELSE
    NEW.total_minor := OLD.total_minor;
  END IF;

  IF NEW.status <> OLD.status THEN
    IF NOT (
      (OLD.status IN ('pending', 'confirmed') AND NEW.status = 'cancelled')
      OR (OLD.status = 'confirmed' AND NEW.status = 'pending' AND (moved OR resized))
      OR (staff AND OLD.status = 'pending' AND NEW.status IN ('confirmed', 'rejected'))
    ) THEN
      RAISE EXCEPTION 'STATUS_NOT_ALLOWED';
    END IF;
    IF NOT staff AND NEW.status = 'cancelled' AND target.starts_at <= now() THEN
      RAISE EXCEPTION 'SESSION_STARTED';
    END IF;
  END IF;

  IF NEW.payment_status <> OLD.payment_status AND NOT resized THEN
    IF NOT (
      (OLD.payment_status = 'paid' AND NEW.payment_status = 'refund_requested'
        AND NEW.status IN ('cancelled', 'rejected'))
      OR (staff AND OLD.payment_status = 'unpaid' AND NEW.payment_status = 'paid'
        AND NEW.status IN ('pending', 'confirmed'))
      OR (staff AND OLD.payment_status = 'refund_requested'
        AND NEW.payment_status IN ('refunded', 'refund_declined'))
    ) THEN
      RAISE EXCEPTION 'PAYMENT_NOT_ALLOWED';
    END IF;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER bookings_guard BEFORE INSERT OR UPDATE ON bookings
FOR EACH ROW EXECUTE FUNCTION app.bookings_guard();--> statement-breakpoint

-- Keeps event_sessions.seats_taken equal to the seats of its open bookings.
-- The row lock taken by UPDATE queues concurrent bookings for one session, and
-- the event_sessions_not_oversold constraint rejects the one that doesn't fit.
CREATE FUNCTION app.bookings_count_seats() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  old_session uuid;
  new_session uuid;
  old_seats integer := 0;
  new_seats integer := 0;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    old_session := OLD.session_id;
    IF OLD.status IN ('pending', 'confirmed') THEN old_seats := OLD.seats; END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    new_session := NEW.session_id;
    IF NEW.status IN ('pending', 'confirmed') THEN new_seats := NEW.seats; END IF;
  END IF;

  IF old_session = new_session THEN
    IF old_seats <> new_seats THEN
      UPDATE public.event_sessions
      SET seats_taken = seats_taken + new_seats - old_seats
      WHERE id = new_session;
    END IF;
    RETURN NULL;
  END IF;

  -- Always lock in the same order, so two people swapping sessions can't deadlock.
  -- NO KEY, because the foreign key check on bookings.session_id has already taken
  -- a KEY SHARE lock on the new session. A plain FOR UPDATE conflicts with that
  -- lock, so two bookings for one session would wait for each other.
  PERFORM 1 FROM public.event_sessions
  WHERE id IN (old_session, new_session) ORDER BY id FOR NO KEY UPDATE;

  IF old_seats > 0 THEN
    UPDATE public.event_sessions SET seats_taken = seats_taken - old_seats
    WHERE id = old_session;
  END IF;
  IF new_seats > 0 THEN
    UPDATE public.event_sessions SET seats_taken = seats_taken + new_seats
    WHERE id = new_session AND status = 'scheduled';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'SESSION_UNAVAILABLE';
    END IF;
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
CREATE TRIGGER bookings_count_seats AFTER INSERT OR UPDATE OR DELETE ON bookings
FOR EACH ROW EXECUTE FUNCTION app.bookings_count_seats();--> statement-breakpoint

-- Column privileges for what no request should ever write directly.
REVOKE UPDATE ON event_sessions FROM app_user;--> statement-breakpoint
GRANT UPDATE (starts_at, ends_at, capacity, status) ON event_sessions TO app_user;--> statement-breakpoint
REVOKE DELETE ON bookings, store_accounts, stores FROM app_user;--> statement-breakpoint
REVOKE UPDATE ON stores FROM app_user;--> statement-breakpoint
GRANT UPDATE (name, tagline) ON stores TO app_user;

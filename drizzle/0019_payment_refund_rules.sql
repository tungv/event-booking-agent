-- One booking of a payment can be refunded on its own, and a payment that came too
-- late goes back by itself. app_payments writes down how much Shopify gave back.
GRANT SELECT (refunded_minor), UPDATE (refunded_minor) ON bookings TO app_payments;--> statement-breakpoint
GRANT UPDATE (shopify_variant_id, refund_due) ON payments TO app_payments;--> statement-breakpoint

-- Seats that nobody paid for in time. They're free to book, although their bookings
-- are only cancelled once someone wants them, or once a day. A customer can't see
-- other people's bookings, so this only says how many there are.
CREATE FUNCTION app.lapsed_seats() RETURNS TABLE (session_id uuid, seats integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT b.session_id, sum(b.seats)::integer
  FROM public.payments p
  JOIN public.bookings b ON b.store_id = p.store_id AND b.payment_id = p.id
  WHERE p.store_id = app.current_store_id()
    AND p.status = 'open' AND p.expires_at <= now()
    AND b.payment_status = 'unpaid' AND b.status IN ('pending', 'confirmed')
  GROUP BY b.session_id
$$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.lapsed_seats() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.lapsed_seats() TO app_user;--> statement-breakpoint

-- As in 0017, with a connected shop to pay in, and what's new on a payment.
CREATE OR REPLACE FUNCTION app.payments_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  -- Whoever opens one only gets to say whose it is.
  IF TG_OP = 'INSERT' THEN
    -- Nobody could pay it, and its bookings would keep their seats for nothing.
    IF NOT EXISTS (
      SELECT 1 FROM public.shopify_connections c
      WHERE c.store_id = NEW.store_id AND c.status = 'active'
    ) THEN
      RAISE EXCEPTION 'CHECKOUT_UNAVAILABLE';
    END IF;
    NEW.status := 'open';
    NEW.amount_minor := NULL;
    SELECT s.currency INTO NEW.currency
    FROM public.stores s WHERE s.id = NEW.store_id;
    NEW.shopify_draft_order_id := NULL;
    NEW.shopify_order_id := NULL;
    NEW.invoice_url := NULL;
    NEW.shopify_variant_id := NULL;
    NEW.refund_due := false;
    NEW.created_at := now();
    NEW.expires_at := now() + interval '30 minutes';
    NEW.checked_at := NULL;
    NEW.claimed_until := NULL;
    RETURN NEW;
  END IF;

  IF NEW.status <> OLD.status THEN
    -- One that expired can still turn out to be paid, just before its draft order
    -- was deleted.
    IF NOT (
      (OLD.status IN ('open', 'expired') AND NEW.status = 'paid')
      OR (OLD.status = 'open' AND NEW.status = 'expired')
      OR (OLD.status = 'paid' AND NEW.status = 'refunded')
    ) THEN
      RAISE EXCEPTION 'CHECKOUT_NOT_ALLOWED';
    END IF;
    -- Before its time is over, only if there's nothing left to pay for.
    IF NEW.status = 'expired' AND OLD.expires_at > now() AND EXISTS (
      SELECT 1 FROM public.bookings b
      WHERE b.payment_id = OLD.id AND b.payment_status = 'unpaid'
        AND b.status IN ('pending', 'confirmed')
    ) THEN
      RAISE EXCEPTION 'CHECKOUT_NOT_ALLOWED';
    END IF;
  END IF;

  -- What was charged, and for which order, is written down once.
  IF (NEW.amount_minor IS DISTINCT FROM OLD.amount_minor
      OR NEW.shopify_order_id IS DISTINCT FROM OLD.shopify_order_id)
     AND NOT (NEW.status = 'paid' AND OLD.status <> 'paid') THEN
    RAISE EXCEPTION 'CHECKOUT_NOT_ALLOWED';
  END IF;
  -- Changing the seats replaces the draft order, but not once it's closed.
  IF (NEW.shopify_draft_order_id IS DISTINCT FROM OLD.shopify_draft_order_id
      OR NEW.shopify_variant_id IS DISTINCT FROM OLD.shopify_variant_id)
     AND (OLD.status <> 'open' OR NEW.status <> 'open') THEN
    RAISE EXCEPTION 'CHECKOUT_NOT_ALLOWED';
  END IF;
  -- Without staff, money only goes back by itself when its seats were gone.
  IF NEW.refund_due AND NOT OLD.refund_due
     AND NOT (OLD.status = 'expired' AND NEW.status = 'paid') THEN
    RAISE EXCEPTION 'CHECKOUT_NOT_ALLOWED';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint

-- As in 0017. A booking for a linked event always has a checkout. Only app_payments
-- marks one as refunded that was paid in Shopify, and that frees its seats.
CREATE OR REPLACE FUNCTION app.bookings_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  staff boolean := app.is_staff();
  -- current_user is the owner of this function in here. This is still the role
  -- that src/db/client.ts switched to.
  for_shopify boolean := current_setting('role') = 'app_payments';
  target record;
  previous record;
  payment record;
  linked boolean;
  -- Priced and paid in Shopify. A booking from before its event was linked isn't,
  -- and one from before it was unlinked still is.
  in_shopify boolean;
  moved boolean := false;
  resized boolean := false;
BEGIN
  -- Locking the event (not the session) makes a concurrent "cancel event" wait
  -- for this booking, and then include it. Locking the session here as well
  -- would deadlock with the seat count update below.
  SELECT s.starts_at, s.status AS session_status, s.event_id,
         e.status AS event_status, e.price_minor, e.shopify_variant_id
  INTO target
  FROM public.event_sessions s
  JOIN public.events e ON e.id = s.event_id
  WHERE s.id = NEW.session_id AND s.store_id = NEW.store_id
  FOR SHARE OF e;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_NOT_FOUND';
  END IF;
  linked := target.shopify_variant_id IS NOT NULL;
  in_shopify := NEW.payment_id IS NOT NULL;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.id <> OLD.id OR NEW.store_id <> OLD.store_id
       OR NEW.account_id <> OLD.account_id OR NEW.reference <> OLD.reference THEN
      RAISE EXCEPTION 'BOOKING_IMMUTABLE';
    END IF;
    moved := NEW.session_id <> OLD.session_id;
    resized := NEW.seats <> OLD.seats;
  END IF;

  IF for_shopify THEN
    IF TG_OP = 'INSERT' OR moved OR resized
       OR NEW.payment_id IS DISTINCT FROM OLD.payment_id THEN
      RAISE EXCEPTION 'BOOKING_IMMUTABLE';
    END IF;
    SELECT p.status, p.expires_at INTO payment
    FROM public.payments p WHERE p.id = OLD.payment_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'PAYMENT_NOT_ALLOWED';
    END IF;

    IF NEW.payment_status <> OLD.payment_status THEN
      -- Whoever has their money back doesn't keep their seats.
      IF NEW.payment_status = 'refunded'
         AND OLD.status IN ('pending', 'confirmed') THEN
        NEW.status := 'cancelled';
      ELSIF NEW.status <> OLD.status THEN
        RAISE EXCEPTION 'STATUS_NOT_ALLOWED';
      END IF;
      IF NOT (
        (OLD.payment_status = 'unpaid' AND NEW.payment_status = 'paid'
          AND payment.status = 'paid' AND OLD.status IN ('pending', 'confirmed'))
        -- They paid for what was cancelled or declined in the meantime.
        OR (OLD.payment_status = 'unpaid' AND NEW.payment_status = 'refund_requested'
          AND payment.status = 'paid' AND OLD.status IN ('cancelled', 'rejected'))
        OR (OLD.payment_status IN ('paid', 'refund_requested', 'refund_declined')
          AND NEW.payment_status = 'refunded'
          -- With the whole order, or on its own once all of it was given back.
          -- For 0, there's no amount to tell by, so someone has to have decided.
          AND (payment.status = 'refunded' OR (
            payment.status = 'paid' AND NEW.refunded_minor = NEW.total_minor
            AND (NEW.total_minor > 0 OR OLD.refund_key IS NOT NULL)
          )))
      ) THEN
        RAISE EXCEPTION 'PAYMENT_NOT_ALLOWED';
      END IF;
    ELSIF NEW.status <> OLD.status THEN
      -- By the time rather than the status, so it can cancel them first.
      IF NOT (
        OLD.status IN ('pending', 'confirmed') AND NEW.status = 'cancelled'
        AND OLD.payment_status = 'unpaid'
        AND payment.status IN ('open', 'expired') AND payment.expires_at <= now()
      ) THEN
        RAISE EXCEPTION 'STATUS_NOT_ALLOWED';
      END IF;
    ELSIF NEW.cancel_reason <> OLD.cancel_reason
          OR NEW.refund_reason <> OLD.refund_reason THEN
      RAISE EXCEPTION 'BOOKING_IMMUTABLE';
    END IF;

    -- What Shopify charged for it is known from the moment it's paid.
    IF NEW.total_minor <> OLD.total_minor AND NOT (
      OLD.payment_status = 'unpaid' AND NEW.payment_status <> 'unpaid'
      AND NEW.total_minor >= 0
    ) THEN
      RAISE EXCEPTION 'PAYMENT_NOT_ALLOWED';
    END IF;
    -- Money that went back doesn't return.
    IF NEW.refunded_minor <> OLD.refunded_minor AND NOT (
      NEW.refunded_minor > OLD.refunded_minor
      AND OLD.payment_status IN ('paid', 'refund_requested', 'refund_declined')
      AND payment.status IN ('paid', 'refunded')
    ) THEN
      RAISE EXCEPTION 'PAYMENT_NOT_ALLOWED';
    END IF;
    IF NEW.refund_key IS DISTINCT FROM OLD.refund_key AND NOT (
      OLD.refund_key IS NULL AND NEW.payment_status = 'refund_requested'
    ) THEN
      RAISE EXCEPTION 'PAYMENT_NOT_ALLOWED';
    END IF;

    NEW.updated_at := now();
    RETURN NEW;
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
    NEW.refund_key := NULL;
    NEW.refunded_minor := 0;
  ELSIF moved OR resized THEN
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

  IF resized AND OLD.payment_status NOT IN ('unpaid', 'not_required') THEN
    RAISE EXCEPTION 'SEATS_LOCKED';
  END IF;
  IF TG_OP = 'INSERT' OR resized THEN
    -- In Shopify, 0 means that it hasn't said yet. It isn't free. An event that was
    -- linked since then has no price here any more, so a seat costs what it did.
    NEW.total_minor := CASE WHEN in_shopify THEN 0
      WHEN TG_OP = 'UPDATE' AND linked THEN OLD.total_minor / OLD.seats * NEW.seats
      ELSE target.price_minor * NEW.seats END;
    NEW.payment_status := CASE WHEN in_shopify OR NEW.total_minor > 0
      THEN 'unpaid' ELSE 'not_required' END::public.payment_status;
  ELSE
    NEW.total_minor := OLD.total_minor;
  END IF;

  -- A customer puts their own booking in a checkout of their own when they make it,
  -- and before its draft order is made. Otherwise they could pay for less than they
  -- get. Without a checkout, a booking for a linked event could never be paid.
  IF TG_OP = 'UPDATE' THEN
    IF NEW.payment_id IS DISTINCT FROM OLD.payment_id THEN
      RAISE EXCEPTION 'BOOKING_IMMUTABLE';
    END IF;
  ELSIF NEW.payment_id IS NULL THEN
    IF linked THEN
      RAISE EXCEPTION 'CHECKOUT_NEEDED';
    END IF;
  ELSE
    IF NOT linked OR NEW.account_id IS DISTINCT FROM app.current_account_id() THEN
      RAISE EXCEPTION 'PAYMENT_NOT_ALLOWED';
    END IF;
    -- Makes whoever saves the draft order wait, and then include this booking.
    PERFORM 1 FROM public.payments p
    WHERE p.id = NEW.payment_id AND p.store_id = NEW.store_id
      AND p.account_id = NEW.account_id AND p.status = 'open'
      AND p.expires_at > now() AND p.shopify_draft_order_id IS NULL
    FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'CHECKOUT_CLOSED';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    RETURN NEW;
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
    IF OLD.payment_status = 'unpaid' AND NEW.payment_status = 'paid'
       AND in_shopify THEN
      RAISE EXCEPTION 'PAID_IN_SHOPIFY';
    END IF;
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
    -- Staff decide that by saving a key. app_payments writes down that it happened.
    IF NEW.payment_status = 'refunded' AND in_shopify THEN
      RAISE EXCEPTION 'REFUND_IN_SHOPIFY';
    END IF;
  END IF;

  -- Another key would let the same refund happen twice.
  IF NEW.refund_key IS DISTINCT FROM OLD.refund_key AND NOT (
    staff AND OLD.refund_key IS NULL AND OLD.payment_id IS NOT NULL
    AND NEW.payment_status = 'refund_requested'
  ) THEN
    RAISE EXCEPTION 'PAYMENT_NOT_ALLOWED';
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END
$$;

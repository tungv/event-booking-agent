-- app_user gets every privilege on a new table (see 0000).
-- Tokens go in and don't come out: an owner can write them, and nobody who is
-- signed in can read them. The store's id is needed to find the row to replace.
REVOKE SELECT ON shopify_tokens FROM app_user;--> statement-breakpoint
GRANT SELECT (store_id) ON shopify_tokens TO app_user;--> statement-breakpoint
-- A customer opens a payment. What becomes of it is up to Shopify.
REVOKE UPDATE, DELETE ON payments FROM app_user;--> statement-breakpoint
-- The guard below decides when.
GRANT UPDATE (payment_id, refund_key) ON bookings TO app_user;--> statement-breakpoint

-- The policies decide about rows. These leave out every column it has no use for,
-- like what a customer wrote.
GRANT SELECT (id, slug, name, timezone, currency) ON stores TO app_payments;--> statement-breakpoint
GRANT SELECT (id, store_id, slug, title, shopify_product_id, shopify_variant_id) ON events TO app_payments;--> statement-breakpoint
GRANT SELECT (id, store_id, event_id, starts_at, ends_at, status) ON event_sessions TO app_payments;--> statement-breakpoint
GRANT SELECT (
  id, store_id, session_id, account_id, reference, seats, total_minor, status, payment_status, payment_id, refund_key
) ON bookings TO app_payments;--> statement-breakpoint
GRANT UPDATE (
  total_minor, status, payment_status, cancel_reason, refund_reason, refund_key
) ON bookings TO app_payments;--> statement-breakpoint
GRANT SELECT ON payments, shopify_connections, shopify_tokens TO app_payments;--> statement-breakpoint
GRANT UPDATE (
  status, amount_minor, shopify_draft_order_id, shopify_order_id, invoice_url, checked_at, claimed_until
) ON payments TO app_payments;--> statement-breakpoint
GRANT UPDATE (status) ON shopify_connections TO app_payments;--> statement-breakpoint
GRANT UPDATE (
  access_token, access_token_expires_at, refresh_token, refresh_token_expires_at
) ON shopify_tokens TO app_payments;--> statement-breakpoint

CREATE FUNCTION app.payments_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  -- Whoever opens one only gets to say whose it is.
  IF TG_OP = 'INSERT' THEN
    NEW.status := 'open';
    NEW.amount_minor := NULL;
    SELECT s.currency INTO NEW.currency
    FROM public.stores s WHERE s.id = NEW.store_id;
    NEW.shopify_draft_order_id := NULL;
    NEW.shopify_order_id := NULL;
    NEW.invoice_url := NULL;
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
  IF NEW.shopify_draft_order_id IS DISTINCT FROM OLD.shopify_draft_order_id
     AND (OLD.status <> 'open' OR NEW.status <> 'open') THEN
    RAISE EXCEPTION 'CHECKOUT_NOT_ALLOWED';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER payments_guard BEFORE INSERT OR UPDATE ON payments
FOR EACH ROW EXECUTE FUNCTION app.payments_guard();--> statement-breakpoint

-- As in 0002, with what Shopify changes about it: an event with a variant has no
-- price here, only app_payments says that a booking for it is paid, and that's
-- all app_payments may do.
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
      IF NEW.status <> OLD.status OR NOT (
        (OLD.payment_status = 'unpaid' AND NEW.payment_status = 'paid'
          AND payment.status = 'paid' AND OLD.status IN ('pending', 'confirmed'))
        -- They paid for what was cancelled or declined in the meantime.
        OR (OLD.payment_status = 'unpaid' AND NEW.payment_status = 'refund_requested'
          AND payment.status = 'paid' AND OLD.status IN ('cancelled', 'rejected'))
        OR (OLD.payment_status IN ('paid', 'refund_requested', 'refund_declined')
          AND NEW.payment_status = 'refunded' AND payment.status = 'refunded')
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
    -- For a linked event, 0 means that Shopify hasn't said yet. It isn't free.
    NEW.total_minor := CASE WHEN linked THEN 0
      ELSE target.price_minor * NEW.seats END;
    NEW.payment_status := CASE WHEN linked OR NEW.total_minor > 0
      THEN 'unpaid' ELSE 'not_required' END::public.payment_status;
  ELSE
    NEW.total_minor := OLD.total_minor;
  END IF;

  -- A customer puts their own booking in a checkout of their own, once, and before
  -- its draft order is made. Otherwise they could pay for less than they get.
  IF (TG_OP = 'INSERT' AND NEW.payment_id IS NOT NULL)
     OR (TG_OP = 'UPDATE' AND NEW.payment_id IS DISTINCT FROM OLD.payment_id) THEN
    IF TG_OP = 'UPDATE' AND OLD.payment_id IS NOT NULL THEN
      RAISE EXCEPTION 'BOOKING_IMMUTABLE';
    END IF;
    IF NOT linked OR NEW.payment_status <> 'unpaid'
       OR NEW.status NOT IN ('pending', 'confirmed')
       OR NEW.account_id IS DISTINCT FROM app.current_account_id() THEN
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
       AND (linked OR OLD.payment_id IS NOT NULL) THEN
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
    -- The key is saved before Shopify is asked. Without one, nobody asked.
    IF NEW.payment_status = 'refunded' AND OLD.payment_id IS NOT NULL
       AND OLD.refund_key IS NULL THEN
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

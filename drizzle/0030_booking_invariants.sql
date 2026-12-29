-- A saved key commits the staff decision even if Shopify's reply is lost.
CREATE FUNCTION app.guard_refund_decision() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF OLD.refund_key IS NOT NULL AND OLD.payment_status = 'refund_requested'
     AND NEW.payment_status = 'refund_declined' THEN
    RAISE EXCEPTION 'PAYMENT_NOT_ALLOWED';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER guard_refund_decision BEFORE UPDATE ON bookings
FOR EACH ROW EXECUTE FUNCTION app.guard_refund_decision();--> statement-breakpoint

-- Keep withdrawn attempts separate from the payment for the current seats.
CREATE TABLE app.withdrawn_drafts (
  store_id uuid NOT NULL,
  payment_id uuid NOT NULL,
  draft_id text NOT NULL,
  shop_domain text NOT NULL,
  refund_keys jsonb NOT NULL,
  withdrawn_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (store_id, payment_id, draft_id),
  FOREIGN KEY (store_id, payment_id) REFERENCES public.payments(store_id,id) ON DELETE CASCADE
);--> statement-breakpoint
REVOKE ALL ON app.withdrawn_drafts FROM app_user;--> statement-breakpoint
ALTER TABLE app.withdrawn_drafts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT ON app.withdrawn_drafts TO app_payments;--> statement-breakpoint
CREATE POLICY withdrawn_read ON app.withdrawn_drafts FOR SELECT TO app_payments
USING (store_id = (SELECT app.current_store_id()) OR (SELECT app.current_store_id()) IS NULL);--> statement-breakpoint

-- Also captures withdrawals by the old deployment. Keys remain stable across
-- overlapping webhooks, retries and lost responses, independently of the new order.
CREATE FUNCTION app.archive_draft() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO app.withdrawn_drafts(store_id,payment_id,draft_id,shop_domain,refund_keys)
  SELECT OLD.store_id, OLD.id, OLD.shopify_draft_order_id, c.shop_domain,
         jsonb_object_agg(b.reference, gen_random_uuid())
  FROM public.shopify_connections c JOIN public.bookings b ON b.store_id = c.store_id
  WHERE c.store_id = OLD.store_id AND b.payment_id = OLD.id
  GROUP BY c.shop_domain
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER archive_draft AFTER UPDATE OF shopify_draft_order_id ON payments
FOR EACH ROW WHEN (OLD.shopify_draft_order_id IS NOT NULL AND
  OLD.shopify_draft_order_id IS DISTINCT FROM NEW.shopify_draft_order_id)
EXECUTE FUNCTION app.archive_draft();

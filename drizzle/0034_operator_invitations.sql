CREATE TABLE app.operator_invitations (
  email text PRIMARY KEY CHECK (email <> '' AND email = lower(btrim(email))),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '7 days'
);
--> statement-breakpoint
REVOKE ALL ON app.operator_invitations FROM PUBLIC, app_user, app_scheduler, app_payments;
--> statement-breakpoint
-- Ordinary tenant queries must not be able to present an arbitrary email.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_operator_claim') THEN
    CREATE ROLE app_operator_claim NOLOGIN;
  END IF;
END
$$;
--> statement-breakpoint
GRANT app_operator_claim TO CURRENT_USER;
--> statement-breakpoint
GRANT USAGE ON SCHEMA app TO app_operator_claim;
--> statement-breakpoint
CREATE FUNCTION app.claim_operator_invitation(verified_email text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH claimed AS (
    DELETE FROM app.operator_invitations
    WHERE email = lower(verified_email) AND expires_at > now()
      AND app.current_user_id() IS NOT NULL AND app.current_store_id() IS NULL
    RETURNING email
  )
  INSERT INTO app.platform_operators (user_id)
  SELECT app.current_user_id() FROM claimed ON CONFLICT DO NOTHING
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.claim_operator_invitation(text) FROM PUBLIC, app_user, app_scheduler, app_payments;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.claim_operator_invitation(text) TO app_operator_claim;

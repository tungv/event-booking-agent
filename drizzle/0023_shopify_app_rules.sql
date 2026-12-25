-- app_user gets every privilege on a new table (see 0000).
-- As with the tokens in 0017, an app's secret goes in and doesn't come out. The other
-- columns are for the owner's page: the policies show no row to anyone else.
REVOKE SELECT ON shopify_apps FROM app_user;--> statement-breakpoint
GRANT SELECT (store_id, shop_domain, client_id) ON shopify_apps TO app_user;--> statement-breakpoint
GRANT SELECT ON shopify_apps TO app_payments;--> statement-breakpoint
-- To see whether the shop is connected with another app than the one entered last.
GRANT SELECT (client_id) ON shopify_tokens TO app_user;

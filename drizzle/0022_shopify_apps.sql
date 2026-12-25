CREATE TABLE "shopify_apps" (
	"store_id" uuid PRIMARY KEY NOT NULL,
	"shop_domain" text NOT NULL,
	"client_id" text NOT NULL,
	"client_secret" text NOT NULL,
	CONSTRAINT "shopify_apps_domain" CHECK ("shopify_apps"."shop_domain" ~ '^[a-z0-9][a-z0-9-]*[.]myshopify[.]com$'),
	CONSTRAINT "shopify_apps_secret" CHECK (char_length("shopify_apps"."client_secret") >= 16)
);
--> statement-breakpoint
ALTER TABLE "shopify_apps" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "shopify_tokens" ADD COLUMN "client_id" text NOT NULL;--> statement-breakpoint
ALTER TABLE "shopify_tokens" ADD COLUMN "client_secret" text NOT NULL;--> statement-breakpoint
ALTER TABLE "shopify_apps" ADD CONSTRAINT "shopify_apps_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "shopify_apps_owner_all" ON "shopify_apps" AS PERMISSIVE FOR ALL TO "app_user" USING (store_id = (select app.current_store_id()) and (select app.is_owner())) WITH CHECK (store_id = (select app.current_store_id()) and (select app.is_owner()));--> statement-breakpoint
CREATE POLICY "shopify_apps_payments_read" ON "shopify_apps" AS PERMISSIVE FOR SELECT TO "app_payments" USING (store_id = (select app.current_store_id()));
CREATE TYPE "public"."checkout_status" AS ENUM('open', 'paid', 'expired', 'refunded');--> statement-breakpoint
CREATE TYPE "public"."shopify_connection_status" AS ENUM('active', 'disconnected');--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"status" "checkout_status" DEFAULT 'open' NOT NULL,
	"amount_minor" integer,
	"currency" text NOT NULL,
	"shopify_draft_order_id" text,
	"shopify_order_id" text,
	"invoice_url" text,
	"expires_at" timestamp with time zone DEFAULT now() + interval '30 minutes' NOT NULL,
	"checked_at" timestamp with time zone,
	"claimed_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_store_id_id" UNIQUE("store_id","id"),
	CONSTRAINT "payments_draft_order" UNIQUE("store_id","shopify_draft_order_id"),
	CONSTRAINT "payments_order" UNIQUE("store_id","shopify_order_id"),
	CONSTRAINT "payments_paid_in_full" CHECK (case when "payments"."status" in ('paid', 'refunded')
        then "payments"."amount_minor" is not null and "payments"."amount_minor" >= 0 and "payments"."shopify_order_id" is not null
        else "payments"."amount_minor" is null and "payments"."shopify_order_id" is null end)
);
--> statement-breakpoint
ALTER TABLE "payments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "shopify_connections" (
	"store_id" uuid PRIMARY KEY NOT NULL,
	"shop_domain" text NOT NULL,
	"scopes" text DEFAULT '' NOT NULL,
	"status" "shopify_connection_status" DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shopify_connections_domain" CHECK ("shopify_connections"."shop_domain" ~ '^[a-z0-9][a-z0-9-]*[.]myshopify[.]com$')
);
--> statement-breakpoint
ALTER TABLE "shopify_connections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "shopify_tokens" (
	"store_id" uuid PRIMARY KEY NOT NULL,
	"access_token" text NOT NULL,
	"access_token_expires_at" timestamp with time zone NOT NULL,
	"refresh_token" text NOT NULL,
	"refresh_token_expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "shopify_tokens" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "payment_id" uuid;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "refund_key" uuid;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "shopify_product_id" text;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "shopify_variant_id" text;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_account_fk" FOREIGN KEY ("store_id","account_id") REFERENCES "public"."store_accounts"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shopify_connections" ADD CONSTRAINT "shopify_connections_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shopify_tokens" ADD CONSTRAINT "shopify_tokens_store_id_shopify_connections_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."shopify_connections"("store_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payments_account" ON "payments" USING btree ("store_id","account_id");--> statement-breakpoint
CREATE INDEX "payments_due" ON "payments" USING btree ("status","expires_at");--> statement-breakpoint
CREATE INDEX "shopify_connections_shop" ON "shopify_connections" USING btree ("shop_domain");--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_payment_fk" FOREIGN KEY ("store_id","payment_id") REFERENCES "public"."payments"("store_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bookings_payment" ON "bookings" USING btree ("store_id","payment_id");--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_shopify_both" CHECK (("events"."shopify_product_id" is null) = ("events"."shopify_variant_id" is null));--> statement-breakpoint
CREATE POLICY "bookings_payments_read" ON "bookings" AS PERMISSIVE FOR SELECT TO "app_payments" USING (store_id = (select app.current_store_id()) and payment_id is not null);--> statement-breakpoint
CREATE POLICY "bookings_payments_update" ON "bookings" AS PERMISSIVE FOR UPDATE TO "app_payments" USING (store_id = (select app.current_store_id()) and payment_id is not null) WITH CHECK (store_id = (select app.current_store_id()) and payment_id is not null);--> statement-breakpoint
CREATE POLICY "event_sessions_payments_read" ON "event_sessions" AS PERMISSIVE FOR SELECT TO "app_payments" USING (store_id = (select app.current_store_id()));--> statement-breakpoint
CREATE POLICY "events_payments_read" ON "events" AS PERMISSIVE FOR SELECT TO "app_payments" USING (store_id = (select app.current_store_id()));--> statement-breakpoint
CREATE POLICY "stores_payments_read" ON "stores" AS PERMISSIVE FOR SELECT TO "app_payments" USING (true);--> statement-breakpoint
CREATE POLICY "payments_read" ON "payments" AS PERMISSIVE FOR SELECT TO "app_user" USING (store_id = (select app.current_store_id()) and (account_id = (select app.current_account_id()) or (select app.is_staff())));--> statement-breakpoint
CREATE POLICY "payments_open_own" ON "payments" AS PERMISSIVE FOR INSERT TO "app_user" WITH CHECK (store_id = (select app.current_store_id()) and account_id = (select app.current_account_id()));--> statement-breakpoint
CREATE POLICY "payments_payments_read" ON "payments" AS PERMISSIVE FOR SELECT TO "app_payments" USING (((select app.current_store_id()) is null or store_id = (select app.current_store_id())));--> statement-breakpoint
CREATE POLICY "payments_payments_update" ON "payments" AS PERMISSIVE FOR UPDATE TO "app_payments" USING (store_id = (select app.current_store_id())) WITH CHECK (store_id = (select app.current_store_id()));--> statement-breakpoint
CREATE POLICY "shopify_connections_public_read" ON "shopify_connections" AS PERMISSIVE FOR SELECT TO "app_user" USING (store_id = (select app.current_store_id()));--> statement-breakpoint
CREATE POLICY "shopify_connections_owner_all" ON "shopify_connections" AS PERMISSIVE FOR ALL TO "app_user" USING (store_id = (select app.current_store_id()) and (select app.is_owner())) WITH CHECK (store_id = (select app.current_store_id()) and (select app.is_owner()));--> statement-breakpoint
CREATE POLICY "shopify_connections_payments_read" ON "shopify_connections" AS PERMISSIVE FOR SELECT TO "app_payments" USING (((select app.current_store_id()) is null or store_id = (select app.current_store_id())));--> statement-breakpoint
CREATE POLICY "shopify_connections_payments_end" ON "shopify_connections" AS PERMISSIVE FOR UPDATE TO "app_payments" USING (store_id = (select app.current_store_id())) WITH CHECK (store_id = (select app.current_store_id()) and status = 'disconnected');--> statement-breakpoint
CREATE POLICY "shopify_tokens_owner_all" ON "shopify_tokens" AS PERMISSIVE FOR ALL TO "app_user" USING (store_id = (select app.current_store_id()) and (select app.is_owner())) WITH CHECK (store_id = (select app.current_store_id()) and (select app.is_owner()));--> statement-breakpoint
CREATE POLICY "shopify_tokens_payments_read" ON "shopify_tokens" AS PERMISSIVE FOR SELECT TO "app_payments" USING (store_id = (select app.current_store_id()));--> statement-breakpoint
CREATE POLICY "shopify_tokens_payments_refresh" ON "shopify_tokens" AS PERMISSIVE FOR UPDATE TO "app_payments" USING (store_id = (select app.current_store_id())) WITH CHECK (store_id = (select app.current_store_id()));
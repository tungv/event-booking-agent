CREATE TYPE "public"."account_role" AS ENUM('owner', 'staff', 'customer');--> statement-breakpoint
CREATE TYPE "public"."booking_status" AS ENUM('pending', 'confirmed', 'rejected', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."event_status" AS ENUM('draft', 'published', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."payment_status" AS ENUM('not_required', 'unpaid', 'paid', 'refund_requested', 'refunded', 'refund_declined');--> statement-breakpoint
CREATE TYPE "public"."session_status" AS ENUM('scheduled', 'cancelled');--> statement-breakpoint
CREATE TABLE "bookings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"reference" text DEFAULT upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)) NOT NULL,
	"seats" integer NOT NULL,
	"total_minor" integer DEFAULT 0 NOT NULL,
	"status" "booking_status" DEFAULT 'pending' NOT NULL,
	"payment_status" "payment_status" DEFAULT 'unpaid' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"cancel_reason" text DEFAULT '' NOT NULL,
	"refund_reason" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bookings_store_reference" UNIQUE("store_id","reference"),
	CONSTRAINT "bookings_seats_range" CHECK ("bookings"."seats" between 1 and 20)
);
--> statement-breakpoint
ALTER TABLE "bookings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "event_hosts" (
	"store_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"host_id" uuid NOT NULL,
	CONSTRAINT "event_hosts_event_id_host_id_pk" PRIMARY KEY("event_id","host_id")
);
--> statement-breakpoint
ALTER TABLE "event_hosts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "event_media" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"url" text NOT NULL,
	"alt" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "event_media" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "event_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"capacity" integer NOT NULL,
	"seats_taken" integer DEFAULT 0 NOT NULL,
	"status" "session_status" DEFAULT 'scheduled' NOT NULL,
	CONSTRAINT "event_sessions_store_id_id" UNIQUE("store_id","id"),
	CONSTRAINT "event_sessions_not_oversold" CHECK ("event_sessions"."seats_taken" between 0 and "event_sessions"."capacity"),
	CONSTRAINT "event_sessions_ends_after_start" CHECK ("event_sessions"."ends_at" > "event_sessions"."starts_at")
);
--> statement-breakpoint
ALTER TABLE "event_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"location" text DEFAULT '' NOT NULL,
	"price_minor" integer DEFAULT 0 NOT NULL,
	"status" "event_status" DEFAULT 'draft' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "events_store_slug" UNIQUE("store_id","slug"),
	CONSTRAINT "events_store_id_id" UNIQUE("store_id","id"),
	CONSTRAINT "events_price_not_negative" CHECK ("events"."price_minor" >= 0)
);
--> statement-breakpoint
ALTER TABLE "events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "hosts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"name" text NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"bio" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hosts_store_id_id" UNIQUE("store_id","id")
);
--> statement-breakpoint
ALTER TABLE "hosts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "store_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"role" "account_role" DEFAULT 'customer' NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_accounts_store_user" UNIQUE("store_id","user_id"),
	CONSTRAINT "store_accounts_store_id_id" UNIQUE("store_id","id")
);
--> statement-breakpoint
ALTER TABLE "store_accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "stores" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"tagline" text DEFAULT '' NOT NULL,
	"timezone" text NOT NULL,
	"currency" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stores_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
ALTER TABLE "stores" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_session_fk" FOREIGN KEY ("store_id","session_id") REFERENCES "public"."event_sessions"("store_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_account_fk" FOREIGN KEY ("store_id","account_id") REFERENCES "public"."store_accounts"("store_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_hosts" ADD CONSTRAINT "event_hosts_event_fk" FOREIGN KEY ("store_id","event_id") REFERENCES "public"."events"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_hosts" ADD CONSTRAINT "event_hosts_host_fk" FOREIGN KEY ("store_id","host_id") REFERENCES "public"."hosts"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_media" ADD CONSTRAINT "event_media_event_fk" FOREIGN KEY ("store_id","event_id") REFERENCES "public"."events"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_sessions" ADD CONSTRAINT "event_sessions_event_fk" FOREIGN KEY ("store_id","event_id") REFERENCES "public"."events"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hosts" ADD CONSTRAINT "hosts_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_accounts" ADD CONSTRAINT "store_accounts_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bookings_account" ON "bookings" USING btree ("store_id","account_id");--> statement-breakpoint
CREATE INDEX "bookings_session" ON "bookings" USING btree ("store_id","session_id");--> statement-breakpoint
CREATE INDEX "bookings_status" ON "bookings" USING btree ("store_id","status","payment_status");--> statement-breakpoint
CREATE INDEX "event_media_event" ON "event_media" USING btree ("store_id","event_id");--> statement-breakpoint
CREATE INDEX "event_sessions_event" ON "event_sessions" USING btree ("store_id","event_id","starts_at");--> statement-breakpoint
CREATE INDEX "store_accounts_user" ON "store_accounts" USING btree ("user_id");--> statement-breakpoint
CREATE POLICY "bookings_read" ON "bookings" AS PERMISSIVE FOR SELECT TO "app_user" USING (store_id = (select app.current_store_id()) and (account_id = (select app.current_account_id()) or (select app.is_staff())));--> statement-breakpoint
CREATE POLICY "bookings_create_own" ON "bookings" AS PERMISSIVE FOR INSERT TO "app_user" WITH CHECK (store_id = (select app.current_store_id()) and account_id = (select app.current_account_id()));--> statement-breakpoint
CREATE POLICY "bookings_update" ON "bookings" AS PERMISSIVE FOR UPDATE TO "app_user" USING (store_id = (select app.current_store_id()) and (account_id = (select app.current_account_id()) or (select app.is_staff()))) WITH CHECK (store_id = (select app.current_store_id()) and (account_id = (select app.current_account_id()) or (select app.is_staff())));--> statement-breakpoint
CREATE POLICY "event_hosts_public_read" ON "event_hosts" AS PERMISSIVE FOR SELECT TO "app_user" USING (store_id = (select app.current_store_id()) and exists (select 1 from events e where e.id = event_id));--> statement-breakpoint
CREATE POLICY "event_hosts_staff_all" ON "event_hosts" AS PERMISSIVE FOR ALL TO "app_user" USING (store_id = (select app.current_store_id()) and (select app.is_staff())) WITH CHECK (store_id = (select app.current_store_id()) and (select app.is_staff()));--> statement-breakpoint
CREATE POLICY "event_media_public_read" ON "event_media" AS PERMISSIVE FOR SELECT TO "app_user" USING (store_id = (select app.current_store_id()) and exists (select 1 from events e where e.id = event_id));--> statement-breakpoint
CREATE POLICY "event_media_staff_all" ON "event_media" AS PERMISSIVE FOR ALL TO "app_user" USING (store_id = (select app.current_store_id()) and (select app.is_staff())) WITH CHECK (store_id = (select app.current_store_id()) and (select app.is_staff()));--> statement-breakpoint
CREATE POLICY "event_sessions_public_read" ON "event_sessions" AS PERMISSIVE FOR SELECT TO "app_user" USING (store_id = (select app.current_store_id()) and exists (select 1 from events e where e.id = event_id));--> statement-breakpoint
CREATE POLICY "event_sessions_staff_all" ON "event_sessions" AS PERMISSIVE FOR ALL TO "app_user" USING (store_id = (select app.current_store_id()) and (select app.is_staff())) WITH CHECK (store_id = (select app.current_store_id()) and (select app.is_staff()));--> statement-breakpoint
CREATE POLICY "events_public_read" ON "events" AS PERMISSIVE FOR SELECT TO "app_user" USING (store_id = (select app.current_store_id()) and status <> 'draft');--> statement-breakpoint
CREATE POLICY "events_staff_all" ON "events" AS PERMISSIVE FOR ALL TO "app_user" USING (store_id = (select app.current_store_id()) and (select app.is_staff())) WITH CHECK (store_id = (select app.current_store_id()) and (select app.is_staff()));--> statement-breakpoint
CREATE POLICY "hosts_public_read" ON "hosts" AS PERMISSIVE FOR SELECT TO "app_user" USING (store_id = (select app.current_store_id()));--> statement-breakpoint
CREATE POLICY "hosts_staff_all" ON "hosts" AS PERMISSIVE FOR ALL TO "app_user" USING (store_id = (select app.current_store_id()) and (select app.is_staff())) WITH CHECK (store_id = (select app.current_store_id()) and (select app.is_staff()));--> statement-breakpoint
CREATE POLICY "store_accounts_read" ON "store_accounts" AS PERMISSIVE FOR SELECT TO "app_user" USING (user_id = (select app.current_user_id()) or (store_id = (select app.current_store_id()) and (select app.is_staff())));--> statement-breakpoint
CREATE POLICY "store_accounts_join" ON "store_accounts" AS PERMISSIVE FOR INSERT TO "app_user" WITH CHECK (store_id = (select app.current_store_id()) and user_id = (select app.current_user_id()) and role = 'customer');--> statement-breakpoint
CREATE POLICY "store_accounts_update" ON "store_accounts" AS PERMISSIVE FOR UPDATE TO "app_user" USING (store_id = (select app.current_store_id()) and (user_id = (select app.current_user_id()) or (select app.is_owner()))) WITH CHECK (store_id = (select app.current_store_id()) and (user_id = (select app.current_user_id()) or (select app.is_owner())));--> statement-breakpoint
CREATE POLICY "stores_public_read" ON "stores" AS PERMISSIVE FOR SELECT TO "app_user" USING (true);--> statement-breakpoint
CREATE POLICY "stores_insert_own" ON "stores" AS PERMISSIVE FOR INSERT TO "app_user" WITH CHECK (created_by = (select app.current_user_id()));--> statement-breakpoint
CREATE POLICY "stores_owner_update" ON "stores" AS PERMISSIVE FOR UPDATE TO "app_user" USING (id = (select app.current_store_id()) and (select app.is_owner())) WITH CHECK (id = (select app.current_store_id()) and (select app.is_owner()));
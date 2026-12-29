ALTER TABLE "bookings" ADD CONSTRAINT "bookings_store_id_id" UNIQUE("store_id","id");--> statement-breakpoint
CREATE TABLE "booking_activity" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "booking_activity_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"store_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"actor_id" uuid,
	"source" text NOT NULL,
	"changes" jsonb NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "booking_activity" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "booking_activity" ADD CONSTRAINT "booking_activity_booking_fk" FOREIGN KEY ("store_id","booking_id") REFERENCES "public"."bookings"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_activity" ADD CONSTRAINT "booking_activity_actor_fk" FOREIGN KEY ("store_id","actor_id") REFERENCES "public"."store_accounts"("store_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "booking_activity_history" ON "booking_activity" USING btree ("store_id","booking_id","id");--> statement-breakpoint
CREATE POLICY "booking_activity_staff_read" ON "booking_activity" AS PERMISSIVE FOR SELECT TO "app_user" USING (store_id = (select app.current_store_id()) and (select app.is_staff()));
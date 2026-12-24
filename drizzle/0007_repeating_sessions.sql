CREATE TYPE "public"."series_repeat" AS ENUM('day', 'week', 'fortnight', 'date', 'weekday');--> statement-breakpoint
CREATE TABLE "event_series" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"repeat" "series_repeat" NOT NULL,
	"weekdays" integer[] NOT NULL,
	"first_date" date NOT NULL,
	"start_time" time NOT NULL,
	"minutes" integer NOT NULL,
	"capacity" integer NOT NULL,
	"times" integer NOT NULL,
	CONSTRAINT "event_series_event_id" UNIQUE("store_id","event_id","id"),
	CONSTRAINT "event_series_times" CHECK ("event_series"."times" >= 1)
);
--> statement-breakpoint
ALTER TABLE "event_series" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "group_id" uuid;--> statement-breakpoint
ALTER TABLE "event_sessions" ADD COLUMN "series_id" uuid;--> statement-breakpoint
ALTER TABLE "event_sessions" ADD COLUMN "series_index" integer;--> statement-breakpoint
ALTER TABLE "event_sessions" ADD COLUMN "detached" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "event_series" ADD CONSTRAINT "event_series_event_fk" FOREIGN KEY ("store_id","event_id") REFERENCES "public"."events"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_sessions" ADD CONSTRAINT "event_sessions_series_fk" FOREIGN KEY ("store_id","event_id","series_id") REFERENCES "public"."event_series"("store_id","event_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_sessions" ADD CONSTRAINT "event_sessions_series_index" UNIQUE("series_id","series_index");--> statement-breakpoint
ALTER TABLE "event_sessions" ADD CONSTRAINT "event_sessions_in_series" CHECK (case when "event_sessions"."series_id" is null
        then "event_sessions"."series_index" is null and not "event_sessions"."detached"
        else "event_sessions"."series_index" is not null and "event_sessions"."series_index" >= 1 end);--> statement-breakpoint
CREATE POLICY "event_series_staff_all" ON "event_series" AS PERMISSIVE FOR ALL TO "app_user" USING (store_id = (select app.current_store_id()) and (select app.is_staff())) WITH CHECK (store_id = (select app.current_store_id()) and (select app.is_staff()));
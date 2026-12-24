ALTER TABLE "event_series" ADD COLUMN "endless" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE POLICY "event_series_scheduler_read" ON "event_series" AS PERMISSIVE FOR SELECT TO "app_scheduler" USING (endless);--> statement-breakpoint
CREATE POLICY "event_series_scheduler_count" ON "event_series" AS PERMISSIVE FOR UPDATE TO "app_scheduler" USING (endless) WITH CHECK (endless);--> statement-breakpoint
CREATE POLICY "event_sessions_scheduler_add" ON "event_sessions" AS PERMISSIVE FOR INSERT TO "app_scheduler" WITH CHECK (status = 'scheduled' and seats_taken = 0 and not detached and starts_at > now() and exists (select 1 from event_series s where s.id = series_id and s.endless));--> statement-breakpoint
CREATE POLICY "events_scheduler_read" ON "events" AS PERMISSIVE FOR SELECT TO "app_scheduler" USING (status <> 'cancelled');--> statement-breakpoint
CREATE POLICY "events_scheduler_lock" ON "events" AS PERMISSIVE FOR UPDATE TO "app_scheduler" USING (status <> 'cancelled') WITH CHECK (false);--> statement-breakpoint
CREATE POLICY "stores_scheduler_read" ON "stores" AS PERMISSIVE FOR SELECT TO "app_scheduler" USING (true);
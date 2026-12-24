GRANT UPDATE (endless) ON event_series TO app_user;--> statement-breakpoint

-- The policies decide about rows. These leave out every column it has no use for.
GRANT SELECT (id, timezone) ON stores TO app_scheduler;--> statement-breakpoint
-- One column, so that it can lock the event. A policy refuses to change it.
GRANT SELECT (id, status), UPDATE (updated_at) ON events TO app_scheduler;--> statement-breakpoint
GRANT SELECT, UPDATE (times) ON event_series TO app_scheduler;--> statement-breakpoint
GRANT INSERT ON event_sessions TO app_scheduler;

-- Whose a booking is, and which others were made with it, never changes. Staff
-- can decide about a whole group at once, so nobody may add to one afterwards.
REVOKE UPDATE ON bookings FROM app_user;--> statement-breakpoint
GRANT UPDATE (
  session_id, seats, total_minor, status, payment_status, note, cancel_reason, refund_reason
) ON bookings TO app_user;--> statement-breakpoint

-- Staff can also change how sessions repeat. The seat count stays the trigger's.
GRANT UPDATE (series_id, series_index, detached) ON event_sessions TO app_user;--> statement-breakpoint
REVOKE UPDATE ON event_series FROM app_user;--> statement-breakpoint
GRANT UPDATE (
  repeat, weekdays, first_date, start_time, minutes, capacity, times
) ON event_series TO app_user;
